import { strFromU8, unzipSync } from 'fflate'
import i18next from 'i18next'
import { describe, expect, it } from 'vitest'
import { ru } from '../i18n/ru'
import type { LocationScore } from './analytics'
import { analyticsSheets, type ExportAnswer } from './analyticsExport'
import { excelDate } from './format'
import { buildXlsx, columnName } from './xlsx'

const read = (book: Uint8Array) => {
  const files = unzipSync(book)
  return (name: string) => strFromU8(files[name]!)
}

describe('xlsx', () => {
  it('имена колонок как в Excel', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
  })

  it('книга: листы, шапка жирная и закреплена, форматы чисел', () => {
    const file = read(
      buildXlsx([
        {
          name: 'Рейтинг',
          columns: [{ header: 'Локация', width: 30 }, { header: 'Итог' }, { header: 'Визит' }],
          rows: [['Нават · Ахунбаева', { percent: 0.784 }, { date: 46060.5 }]],
        },
        { name: 'Ответы', columns: [{ header: 'Балл' }], rows: [[3], [null]] },
      ]),
    )
    expect(file('[Content_Types].xml')).toContain('/xl/worksheets/sheet2.xml')
    expect(file('xl/workbook.xml')).toContain('<sheet name="Рейтинг" sheetId="1" r:id="rId1"/>')
    expect(file('xl/styles.xml')).toContain('formatCode="0.0%"')
    expect(file('xl/styles.xml')).toContain('formatCode="dd.mm.yyyy hh:mm"')
    const sheet = file('xl/worksheets/sheet1.xml')
    expect(sheet).toContain('state="frozen"')
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Локация</t>')
    expect(sheet).toContain('<c r="B2" s="2"><v>0.784</v></c>')
    expect(sheet).toContain('<c r="C2" s="3"><v>46060.5</v></c>')
    expect(sheet).toContain('width="30"')
    expect(file('xl/worksheets/sheet2.xml')).toContain('<c r="A2"><v>3</v></c>')
  })

  it('текст экранируется, управляющие символы убираются, NaN не пишется', () => {
    const sheet = read(
      buildXlsx([
        { name: 'a', columns: [{ header: 'x' }], rows: [['<b>"Кафе" & бар\u0007'], [NaN]] },
      ]),
    )('xl/worksheets/sheet1.xml')
    expect(sheet).toContain('&lt;b&gt;&quot;Кафе&quot; &amp; бар</t>')
    expect(sheet).not.toContain('NaN')
  })

  it('имена листов: без запрещённых символов, до 31 знака, без повторов', () => {
    const book = read(
      buildXlsx([
        { name: 'Рейтинг: [1/2]', columns: [], rows: [] },
        { name: 'Очень длинное название листа для выгрузки', columns: [], rows: [] },
        { name: 'рейтинг  [1 2]', columns: [], rows: [] },
      ]),
    )('xl/workbook.xml')
    const names = [...book.matchAll(/name="([^"]+)"/g)].map((m) => m[1]!)
    expect(names[0]).toBe('Рейтинг   1 2')
    expect(names[1]!.length).toBeLessThanOrEqual(31)
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(3)
  })
})

describe('excelDate', () => {
  it('время Бишкека: 07.02.2026 13:00 UTC — это 19:00', () => {
    const serial = excelDate('2026-02-07T13:00:00Z')
    // 07.02.2026 = 46060; 19:00 = 19/24.
    expect(serial).toBeCloseTo(46060 + 19 / 24, 6)
  })
})

describe('листы выгрузки аналитики', () => {
  const t = i18next.createInstance()
  void t.init({ lng: 'ru', resources: { ru: { translation: ru } } })

  const location: LocationScore = {
    location_id: 'l1',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    city_name: 'Бишкек',
    percent: 78.4,
    points: 15.68,
    maximum: 20,
    reports: 2,
    previous: 74.1,
    categories: { so: 80, sb: null },
    place: 1,
  }
  const answer: ExportAnswer = {
    visited_at: '2026-02-07T13:00:00Z',
    city_name: 'Бишкек',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    section_title: 'Обслуживание',
    category_code: 'СО',
    question_text: 'Подача меню',
    points: 3,
    maximum: 5,
    percent: '60',
    note: 'Через 7 минут',
  }

  it('рейтинг: проценты долями, категории по порядку, изменение в пунктах', () => {
    const [rating] = analyticsSheets(
      t.t,
      [location],
      [
        { id: 'so', code: 'СО' },
        { id: 'sb', code: 'СБ' },
      ],
      [],
    )
    expect(rating!.columns.map((c) => c.header)).toEqual([
      'Место',
      'Город',
      'Бренд',
      'Адрес',
      'Итог',
      'СО',
      'СБ',
      'Прошлый период',
      'Изменение, п.',
      'Баллы',
      'Максимум',
      'Отчётов',
    ])
    expect(rating!.rows[0]).toEqual([
      1,
      'Бишкек',
      'Нават',
      'Ахунбаева, 129',
      { percent: 0.784 },
      { percent: 0.8 },
      null,
      { percent: 0.741 },
      4,
      15.7,
      20,
      2,
    ])
  })

  it('ответы: дата визита, процент из строки базы, примечание', () => {
    const [, replies] = analyticsSheets(
      t.t,
      [],
      [],
      [answer, { ...answer, percent: null, visited_at: null }],
    )
    expect(replies!.rows[0]).toEqual([
      { date: excelDate(answer.visited_at!) },
      'Бишкек',
      'Нават',
      'Ахунбаева, 129',
      'Обслуживание',
      'СО',
      'Подача меню',
      3,
      5,
      { percent: 0.6 },
      'Через 7 минут',
    ])
    expect(replies!.rows[1]![0]).toBeNull()
    expect(replies!.rows[1]![9]).toBeNull()
  })
})
