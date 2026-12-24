"""Разбор бумажной анкеты «Тайный гость» из Excel (#15, #36).

Разовый перенос при настройке. Файлы содержат имена и телефоны: их не кладём в репозиторий,
результат пишется рядом с файлом или в указанную папку, не в проект.

    python3 -I scripts/excel/parse_form.py <файл.xlsx> <выход.json>

Что извлекается:
- опросник: разделы, вопросы (категория, текст, подсказки, варианты с баллами и подписями),
  штрафы и особые правила, найденные в тексте, — в список для ручной проверки;
- заполненный отчёт: шапка визита, выбранный балл (ячейка с красным шрифтом или заливкой),
  примечания из колонки K, итоги по категориям из файла;
- сверка: максимум категорий по вопросам против заявленного в «ИТОГИ» и баллы отчёта
  против итогов в файле.

Нужен openpyxl (pip install openpyxl).
"""

import json
import re
import sys

import openpyxl

CATEGORIES = {'СБ', 'СО', 'СУ', 'СВ'}
OPTION_COLUMNS = 'DEFGHIJ'
NOTE_COLUMN = 'K'
HEADER_FIELDS = {
    # Имя и телефон агента не извлекаем: архивный отчёт загружается без агента.
    'адрес объекта': 'address',
    'дата': 'date',
    'имя официанта': 'waiter_name',
    'время посещения': 'visit_time',
    'кол-во гостей': 'guests',
}
NUMBER = re.compile(r'^\s*(-?\d+)\s*(.*)$', re.S)


def clean(value):
    if value is None:
        return ''
    return re.sub(r'\s+', ' ', str(value)).strip()


def category_of(value):
    """«С0» (с нулём) и «СУ балл» в строке вопроса — опечатки исходника."""
    code = clean(value).upper().replace('0', 'О').split(' ')[0]
    return code if code in CATEGORIES else None


def marked(cell):
    """Выбранный балл: красный шрифт или цветная заливка."""
    try:
        color = cell.font.color.rgb if cell.font and cell.font.color else None
    except Exception:
        color = None
    if isinstance(color, str) and color.upper().endswith('FF0000'):
        return True
    fill = cell.fill
    # Заливка цветом темы (обычно белая) выбором не считается.
    if fill is not None and fill.fill_type == 'solid' and getattr(fill.fgColor, 'type', None) == 'rgb':
        rgb = fill.fgColor.rgb
        if isinstance(rgb, str) and rgb.upper() not in ('FFFFFFFF', '00000000'):
            return True
    return False


def parse(path):
    ws = openpyxl.load_workbook(path, data_only=True).active  # итоги — формулы: берём значения
    header = {}
    sections = []
    review = []  # что проверить руками
    totals = {}  # итоги из файла: {код: {'max': заявленный, 'points': набрано}}
    total_points = None
    last_question = None

    for row in range(1, ws.max_row + 1):
        b = clean(ws[f'B{row}'].value)
        c = clean(ws[f'C{row}'].value)
        h = clean(ws[f'H{row}'].value).lower().rstrip(':')
        if h in HEADER_FIELDS and ws[f'J{row}'].value is not None:
            header[HEADER_FIELDS[h]] = clean(ws[f'J{row}'].value)

        summary = re.match(r'^Сумма баллов по\s+(\S+)\s+(\d+)', b)
        if summary:
            code = category_of(summary.group(1))
            points = next(
                (ws[f'{col}{row}'].value for col in 'IJKH' if isinstance(ws[f'{col}{row}'].value, (int, float))),
                None,
            )
            totals[code] = {'max': int(summary.group(2)), 'points': points}
            continue
        if b.startswith('Итого'):
            total_points = next(
                (ws[f'{col}{row}'].value for col in 'IJKH' if isinstance(ws[f'{col}{row}'].value, (int, float))),
                None,
            )
            continue
        if 'балл' in b.lower() and not c:
            continue  # подытоги раздела: считаются заново

        code = category_of(b) if b else None
        if code and c:
            options, hints, selected = [], [], []
            for col in OPTION_COLUMNS:
                cell = ws[f'{col}{row}']
                value = cell.value
                if value is None or clean(value) == '':
                    continue
                if isinstance(value, (int, float)):
                    options.append({'points': int(value), 'label': '', 'column': col})
                    if marked(cell):
                        selected.append(int(value))
                    continue
                text = clean(value)
                number = NUMBER.match(text)
                if number and len(text) < 40:
                    label = number.group(2).strip(' ()')
                    options.append({'points': int(number.group(1)), 'label': label, 'column': col})
                    if marked(cell):
                        selected.append(int(number.group(1)))
                elif options and text.startswith('(') and len(text) < 120 and not options[-1]['label']:
                    options[-1]['label'] = text.strip(' ()')
                    if marked(cell):
                        selected.append(options[-1]['points'])
                else:
                    hints.append(text)
            note = clean(ws[f'{NOTE_COLUMN}{row}'].value)
            if note.lower() in ('примечание', 'примечание:'):
                note = ''
            question = {
                'row': row,
                'category': code,
                'text': c,
                'hints': hints,
                'options': options,
                'not_applicable': 'forbidden',
                'photo': 'none',
                'flags': [],
                'answer': {'points': selected, 'note': note or None},
            }
            flag_rules(question)
            if not sections:
                sections.append({'title': 'Без раздела', 'questions': []})
            sections[-1]['questions'].append(question)
            last_question = question
            continue

        if b and not c and not code and 'АУДИТ' not in b.upper() and 'NAVAT' not in b.upper() and b != 'ИТОГИ':
            title = b.capitalize()
            # Раздел, повторённый на новой странице, — тот же раздел.
            if row > 8 and not b.lower().startswith('тайный гость') and len(b) < 60 and (
                not sections or sections[-1]['title'] != title
            ):
                sections.append({'title': title, 'questions': []})
                last_question = None
            continue

        # Строка подписей под вариантами (время подачи, «нет/да»).
        if not b and last_question is not None:
            for col in OPTION_COLUMNS:
                text = clean(ws[f'{col}{row}'].value)
                if not text:
                    continue
                match = [o for o in last_question['options'] if o['column'] == col]
                if match and not match[0]['label'] and len(text) < 40:
                    match[0]['label'] = text.strip(' ()')
                    if marked(ws[f'{col}{row}']):
                        last_question['answer']['points'].append(match[0]['points'])
                else:
                    last_question['hints'].append(text)
                    flag_rules(last_question)

    for s in sections:
        for q in s['questions']:
            for o in q['options']:
                o.pop('column', None)
            q['answer']['points'] = sorted(set(q['answer']['points']))
            if len(q['answer']['points']) != 1:
                review.append(
                    f"Строка {q['row']}: выбрано вариантов — {len(q['answer']['points'])}, нужно ровно один"
                )
            for f in q['flags']:
                review.append(f"Строка {q['row']}: {f}")

    # Сверка максимумов и баллов по категориям.
    computed = {}
    for s in sections:
        for q in s['questions']:
            top = max([o['points'] for o in q['options']] + [0])
            got = q['answer']['points'][0] if len(q['answer']['points']) == 1 else 0
            item = computed.setdefault(q['category'], {'max': 0, 'points': 0})
            item['max'] += top
            item['points'] += got
    checks = []
    for code in sorted(set(computed) | set(totals)):
        declared = totals.get(code, {})
        mine = computed.get(code, {'max': 0, 'points': 0})
        checks.append({
            'category': code,
            'declared_max': declared.get('max'),
            'questions_max': mine['max'],
            'file_points': declared.get('points'),
            'answers_points': mine['points'],
        })
    return {
        'header': header,
        'sections': sections,
        'totals': {'checks': checks, 'file_total': total_points,
                   'questions_max': sum(c['questions_max'] for c in checks),
                   'answers_total': sum(c['answers_points'] for c in checks)},
        'review': review,
    }


PENALTY = re.compile(r'минус\s*(\d+)\s*бал', re.I)


def flag_rules(question):
    """Правила, записанные текстом: штрафы, «если нет — ставим максимум», «не учитываем»."""
    text = ' '.join([question['text']] + question['hints']).lower()
    flags = set(question['flags'])
    penalty = PENALTY.search(text)
    if penalty:
        points = -int(penalty.group(1))
        if not any(o['points'] == points for o in question['options']):
            question['options'].append({'points': points, 'label': 'Штраф', 'column': None})
        flags.add(f'штраф {points} из текста подсказки: проверить подпись варианта')
    if re.search(r'если\s+(нет|нету)[^.]*став\w*\s+\d+', text):
        question['not_applicable'] = 'max'
        flags.add('«если нет — ставим максимум» → «Неприменимо» = ставить максимум')
    elif re.search(r'не учитыва|если есть|при наличии|в случае|при безналичн|необязательн|не было', text):
        flags.add('условие «если есть / не учитываем»: решить, «Неприменимо» исключать или условный вопрос')
    if re.search(r'фото', text):
        question['photo'] = 'low_score'
        flags.add('упомянуто фото → фото при низком балле: проверить требование')
    question['flags'] = sorted(flags)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('python3 -I scripts/excel/parse_form.py <файл.xlsx> <выход.json>')
    result = parse(sys.argv[1])
    with open(sys.argv[2], 'w', encoding='utf-8') as out:
        json.dump(result, out, ensure_ascii=False, indent=2)
    print(f"Разделов: {len(result['sections'])}, вопросов: "
          f"{sum(len(s['questions']) for s in result['sections'])}, к проверке: {len(result['review'])}")
