"""SQL для переноса опросника из разобранной анкеты (#15): черновик версии 1, не публикуется.

    python3 -I scripts/excel/to_sql.py <разбор.json> "<название опросника>" > out.sql

Категории ищутся по коду (СБ, СО, СУ, СВ) и должны уже быть в справочнике.
Из анкеты берётся только опросник; шапка визита и ответы (персональные данные) сюда не попадают.
"""

import json
import sys


def q(value):
    return 'null' if value is None else "'" + str(value).replace("'", "''") + "'"


def arr(values):
    return 'array[' + ', '.join(q(v) for v in values) + ']::text[]' if values else "'{}'::text[]"


def main(path, name):
    form = json.load(open(path, encoding='utf-8'))
    out = ['do $$', 'declare', '  qn uuid; ver uuid; sec uuid; qu uuid;', 'begin',
           f'  insert into public.questionnaires (name) values ({q(name)}) returning id into qn;',
           '  insert into public.questionnaire_versions (questionnaire_id, number) values (qn, 1) returning id into ver;']
    for s_pos, section in enumerate(form['sections']):
        out.append(f"  insert into public.sections (version_id, title, position) values (ver, {q(section['title'])}, {s_pos}) returning id into sec;")
        for q_pos, item in enumerate(section['questions']):
            out.append(
                '  insert into public.questions (version_id, section_id, category_id, text, hints, not_applicable, photo, position) '
                f"values (ver, sec, (select id from public.categories where code = {q(item['category'])}), {q(item['text'])}, "
                f"{arr(item['hints'])}, {q(item['not_applicable'])}, {q(item.get('photo', 'none'))}, {q_pos}) returning id into qu;"
            )
            options = sorted(item['options'], key=lambda o: o['points'])
            if options:
                values = ', '.join(f"(qu, {o['points']}, {q(o['label'])}, {i})" for i, o in enumerate(options))
                out.append(f'  insert into public.question_options (question_id, points, label, position) values {values};')
    out += ['end $$;']
    print('\n'.join(out))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('python3 -I scripts/excel/to_sql.py <разбор.json> "<название>"')
    main(sys.argv[1], sys.argv[2])
