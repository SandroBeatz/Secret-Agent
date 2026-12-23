import { strFromU8, unzipSync } from 'fflate'
import i18next from 'i18next'
import { describe, expect, it } from 'vitest'
import { ru } from '../i18n/ru'
import type { LocationScore } from './analytics'
import { analyticsSheets, type ExportAnswer } from './analyticsExport'
import { excelDate } from './format'
import { buildXlsx, columnName, type Sheet } from './xlsx'

// Крайние случаи выгрузки в Excel (#35, раздел 8 SPEC): книга должна открываться,
// проценты и даты — числами, время — по Бишкеку.

const unzip = (book: Uint8Array) => {
  const files = unzipSync(book)
  return { names: Object.keys(files), read: (name: string) => strFromU8(files[name]!) }
}

/** Разбирает XML так же строго, как Excel: любая ошибка — parsererror. */
const parse = (xml: string) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
  return doc
}

const cells = (doc: Document) =>
  [...doc.getElementsByTagName('c')].map((c) => ({
    ref: c.getAttribute('r'),
    s: c.getAttribute('s'),
    t: c.getAttribute('t'),
    v: c.getElementsByTagName('v')[0]?.textContent ?? null,
    text: c.getElementsByTagName('t')[0]?.textContent ?? null,
  }))

describe('xlsx: книга открывается', () => {
  const sheets: Sheet[] = [
    { name: 'Рейтинг локаций', columns: [{ header: 'A' }], rows: [[1]] },
    { name: 'Ответы', columns: [{ header: 'B' }], rows: [] },
  ]

  it('zip с нужными частями, все XML разбираются', () => {
    const book = buildXlsx(sheets)
    // Сигнатура zip: «PK\x03\x04».
    expect([...book.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04])
    const { names, read } = unzip(book)
    expect(names.sort()).toEqual(
      [
        '[Content_Types].xml',
        '_rels/.rels',
        'xl/_rels/workbook.xml.rels',
        'xl/styles.xml',
        'xl/workbook.xml',
        'xl/worksheets/sheet1.xml',
        'xl/worksheets/sheet2.xml',
      ].sort(),
    )
    for (const name of names) parse(read(name))
  })

  it('каждый лист книги связан со своим файлом', () => {
    const { read } = unzip(buildXlsx(sheets))
    const rels = parse(read('xl/_rels/workbook.xml.rels'))
    const targets = new Map(
      [...rels.getElementsByTagName('Relationship')].map((r) => [
        r.getAttribute('Id'),
        r.getAttribute('Target'),
      ]),
    )
    const book = parse(read('xl/workbook.xml'))
    const list = [...book.getElementsByTagName('sheet')].map((s) => ({
      name: s.getAttribute('name'),
      target: targets.get(s.getAttribute('r:id')),
    }))
    expect(list).toEqual([
      { name: 'Рейтинг локаций', target: 'worksheets/sheet1.xml' },
      { name: 'Ответы', target: 'worksheets/sheet2.xml' },
    ])
    expect([...targets.values()]).toContain('styles.xml')
    // В [Content_Types] есть каждый лист.
    const types = read('[Content_Types].xml')
    expect(types).toContain('/xl/worksheets/sheet1.xml')
    expect(types).toContain('/xl/worksheets/sheet2.xml')
  })

  it('стили: индексы s=1..3 существуют, форматы процента и даты', () => {
    const { read } = unzip(buildXlsx(sheets))
    const styles = parse(read('xl/styles.xml'))
    const xfs = styles.getElementsByTagName('cellXfs')[0]!.getElementsByTagName('xf')
    expect(xfs).toHaveLength(4)
    expect(xfs[1]!.getAttribute('fontId')).toBe('1')
    expect(xfs[2]!.getAttribute('numFmtId')).toBe('164')
    expect(xfs[3]!.getAttribute('numFmtId')).toBe('165')
  })

  it('книга без строк данных — только шапка', () => {
    const { read } = unzip(buildXlsx([{ name: 'x', columns: [{ header: 'Пусто' }], rows: [] }]))
    const doc = parse(read('xl/worksheets/sheet1.xml'))
    expect(doc.getElementsByTagName('row')).toHaveLength(1)
  })
})

describe('xlsx: текст', () => {
  const sheet = (value: string) =>
    parse(
      unzip(buildXlsx([{ name: 'a', columns: [{ header: 'h' }], rows: [[value]] }])).read(
        'xl/worksheets/sheet1.xml',
      ),
    )

  it('спецсимволы XML сохраняются как текст', () => {
    const value = `<script>alert('x')</script> & "кавычки" ]]> &amp;`
    expect(cells(sheet(value))[1]!.text).toBe(value)
  })

  it('недопустимые в XML управляющие символы убираются, табуляция и переводы строк остаются', () => {
    const value = 'a\u0000b\u0001c\u0008d\u000Be\u000Cf\u000Eg\u001Fh￾i￿j'
    expect(cells(sheet(value))[1]!.text).toBe('abcdefghij')
    expect(cells(sheet('строка 1\nстрока 2\tконец'))[1]!.text).toBe('строка 1\nстрока 2\tконец')
  })

  it('пробелы по краям и пустая строка сохраняются', () => {
    expect(cells(sheet('  отступ  '))[1]!.text).toBe('  отступ  ')
    expect(cells(sheet(''))[1]).toMatchObject({ ref: 'A2', t: 'inlineStr', text: '' })
  })

  it('эмодзи и кириллица не ломают книгу', () => {
    expect(cells(sheet('Отлично 👍 ёЁ'))[1]!.text).toBe('Отлично 👍 ёЁ')
  })

  it('похожее на формулу пишется текстом, а не формулой', () => {
    const doc = sheet('=HYPERLINK("http://example.test")')
    expect(doc.getElementsByTagName('f')).toHaveLength(0)
    expect(cells(doc)[1]).toMatchObject({
      t: 'inlineStr',
      text: '=HYPERLINK("http://example.test")',
    })
  })
})

describe('xlsx: числа и пустые ячейки', () => {
  const row = (r: Sheet['rows'][number], header = 'h') =>
    cells(
      parse(
        unzip(buildXlsx([{ name: 'a', columns: [{ header }], rows: [r] }])).read(
          'xl/worksheets/sheet1.xml',
        ),
      ),
    ).slice(1)

  it('пустые и нечисловые значения пропускаются, адреса соседей не сдвигаются', () => {
    expect(
      row([
        null,
        1,
        NaN,
        -5,
        Infinity,
        { percent: NaN },
        { percent: 0 },
        { date: NaN },
        { date: -Infinity },
        0,
        'x',
      ]),
    ).toEqual([
      { ref: 'B2', s: null, t: null, v: '1', text: null },
      { ref: 'D2', s: null, t: null, v: '-5', text: null },
      { ref: 'G2', s: '2', t: null, v: '0', text: null },
      { ref: 'J2', s: null, t: null, v: '0', text: null },
      { ref: 'K2', s: null, t: 'inlineStr', v: null, text: 'x' },
    ])
  })

  it('проценты и даты — числа со стилем, дробные числа без потерь', () => {
    expect(row([{ percent: 1 }, { percent: 0.125 }, { date: 46082 }, 15.68, 1e-7])).toEqual([
      { ref: 'A2', s: '2', t: null, v: '1', text: null },
      { ref: 'B2', s: '2', t: null, v: '0.125', text: null },
      { ref: 'C2', s: '3', t: null, v: '46082', text: null },
      { ref: 'D2', s: null, t: null, v: '15.68', text: null },
      { ref: 'E2', s: null, t: null, v: '1e-7', text: null },
    ])
  })

  it('числа в <v> — в виде, который Excel разбирает (xsd:double)', () => {
    for (const c of row([1e21, -0.000001, 123456789.123, -0])) expect(Number(c.v)).not.toBeNaN()
  })

  it('больше 26 колонок: AA, AZ, BA… в шапке и строках', () => {
    const columns = Array.from({ length: 60 }, (_, i) => ({ header: `К${i + 1}` }))
    const doc = parse(
      unzip(
        buildXlsx([
          { name: 'широкий', columns, rows: [Array.from({ length: 60 }, (_, i) => i + 1)] },
        ]),
      ).read('xl/worksheets/sheet1.xml'),
    )
    const all = cells(doc)
    expect(
      all.filter((c) => c.ref!.endsWith('1') && c.ref!.length > 1 && /^[A-Z]+1$/.test(c.ref!)),
    ).toHaveLength(60)
    const byRef = new Map(all.map((c) => [c.ref, c]))
    expect(byRef.get('Z1')!.text).toBe('К26')
    expect(byRef.get('AA1')!.text).toBe('К27')
    expect(byRef.get('AZ2')!.v).toBe('52')
    expect(byRef.get('BA2')!.v).toBe('53')
    expect(byRef.get('BH2')!.v).toBe('60')
    // Ширина задана для каждой из 60 колонок.
    expect(doc.getElementsByTagName('col')).toHaveLength(60)
  })

  it('имена колонок: граница последней колонки Excel', () => {
    expect(columnName(51)).toBe('AZ')
    expect(columnName(52)).toBe('BA')
    expect(columnName(16383)).toBe('XFD')
  })
})

describe('xlsx: имена листов', () => {
  const names = (list: string[]) =>
    [
      ...parse(
        unzip(buildXlsx(list.map((name) => ({ name, columns: [], rows: [] })))).read(
          'xl/workbook.xml',
        ),
      ).getElementsByTagName('sheet'),
    ].map((s) => s.getAttribute('name')!)

  it('пустое или из одних запрещённых символов — «Лист N»', () => {
    expect(names(['', '[]:*?/\\', '   '])).toEqual(['Лист 1', 'Лист 2', 'Лист 3'])
  })

  it('спецсимволы XML в имени экранируются', () => {
    expect(names(['Бар & <кафе> "1"'])).toEqual(['Бар & <кафе> "1"'])
  })

  it('длинные одинаковые имена: до 31 знака и без повторов', () => {
    const long = 'Ж'.repeat(40)
    const result = names([long, long, long.toLowerCase()])
    for (const n of result) expect(n.length).toBeLessThanOrEqual(31)
    expect(new Set(result.map((n) => n.toLowerCase())).size).toBe(3)
    expect(result[0]).toBe('Ж'.repeat(31))
  })

  it('повтор без учёта регистра получает номер', () => {
    expect(names(['Ответы', 'ответы', 'ОТВЕТЫ'])).toEqual(['Ответы', 'ответы 2', 'ОТВЕТЫ 3'])
  })
})

describe('excelDate: время Бишкека (UTC+6)', () => {
  it.each([
    // Полночь по Бишкеку — это 18:00 UTC предыдущего дня.
    ['2026-02-28T18:00:00Z', 46082, 0],
    ['2026-02-28T17:59:00Z', 46081, (23 * 60 + 59) / 1440],
    // Конец года.
    ['2026-12-31T18:00:00Z', 46388, 0],
    // 29 февраля високосного года.
    ['2028-02-28T18:00:00Z', 46812, 0],
    ['2028-02-29T18:00:00Z', 46813, 0],
    // Строка из базы со смещением.
    ['2026-03-01T00:00:00+06:00', 46082, 0],
    ['2026-01-01T05:30:00+00:00', 46023, 11.5 / 24],
  ])('%s → день %i', (value, day, fraction) => {
    expect(excelDate(value)).toBeCloseTo(day + fraction, 8)
  })

  it('принимает Date и не зависит от пояса устройства', () => {
    const before = process.env.TZ
    try {
      const results = ['America/New_York', 'Asia/Tokyo', 'UTC'].map((tz) => {
        process.env.TZ = tz
        return [excelDate(new Date('2026-02-28T18:00:00Z')), excelDate('2026-02-28T18:00:00Z')]
      })
      for (const r of results) expect(r).toEqual([46082, 46082])
    } finally {
      process.env.TZ = before
    }
  })
})

describe('листы выгрузки: крайние значения', () => {
  const t = i18next.createInstance()
  void t.init({ lng: 'ru', resources: { ru: { translation: ru } } })

  const location: LocationScore = {
    location_id: 'l1',
    brand_name: 'Нават',
    address: 'ул. Тестовая, 1',
    city_name: 'Бишкек',
    percent: null,
    points: null,
    maximum: null,
    reports: 1,
    previous: null,
    categories: {},
    // Место есть всегда: база ставит локации без балла в конец рейтинга.
    place: 5,
  }
  const answer: ExportAnswer = {
    visited_at: '2026-02-28T18:00:00+00:00',
    city_name: 'Бишкек',
    brand_name: 'Нават',
    address: 'ул. Тестовая, 1',
    section_title: 'Обслуживание',
    category_code: null,
    question_text: 'Меню подали позже 10 минут',
    points: -5,
    maximum: 0,
    percent: null,
    note: null,
  }

  it('локация без балла: пустые проценты, изменение и баллы; нет категории — пусто', () => {
    const [rating] = analyticsSheets(t.t, [location], [{ id: 'so', code: 'СО' }], [])
    expect(rating!.rows[0]).toEqual([
      5,
      'Бишкек',
      'Нават',
      'ул. Тестовая, 1',
      null,
      null,
      null,
      null,
      null,
      null,
      1,
    ])
  })

  it('изменение — по округлённым процентам, есть только при обоих значениях', () => {
    const rows = analyticsSheets(
      t.t,
      [
        { ...location, percent: 78.4, previous: 74.6, place: 1 },
        { ...location, percent: 50, previous: null, place: 2 },
        { ...location, percent: 60.5, previous: 61.4, place: 3 },
      ],
      [],
      [],
    )[0]!.rows
    const change = rows[0]!.length - 4
    expect(rows.map((r) => r[change])).toEqual([3, null, 0])
  })

  it('процент из базы строкой: «0», «100.000», «33.3333»; null — пусто', () => {
    const [, replies] = analyticsSheets(
      t.t,
      [],
      [],
      [
        { ...answer, percent: '0' },
        { ...answer, percent: '100.0000000000000000' },
        { ...answer, percent: '33.3333333333333333' },
        { ...answer, percent: 50 },
        answer,
      ],
    )
    const pct = replies!.rows.map((r) => r[9])
    expect(pct[0]).toEqual({ percent: 0 })
    expect(pct[1]).toEqual({ percent: 1 })
    expect((pct[2] as { percent: number }).percent).toBeCloseTo(0.333333, 6)
    expect(pct[3]).toEqual({ percent: 0.5 })
    expect(pct[4]).toBeNull()
  })

  it('штраф и пустые поля ответа: отрицательный балл, максимум 0, без системы и примечания', () => {
    const [, replies] = analyticsSheets(t.t, [], [], [answer])
    const r = replies!.rows[0]!
    expect(r[0]).toEqual({ date: 46082 })
    expect(r[5]).toBeNull()
    expect(r[7]).toBe(-5)
    expect(r[8]).toBe(0)
    expect(r[10]).toBeNull()
    expect(r).toHaveLength(replies!.columns.length)
  })

  it('листы: «Рейтинг локаций» и «Ответы»; в ответах 11 столбцов', () => {
    const [rating, replies] = analyticsSheets(t.t, [], [], [])
    expect([rating!.name, replies!.name]).toEqual(['Рейтинг локаций', 'Ответы'])
    expect(replies!.columns).toHaveLength(11)
  })

  it('книга из листов выгрузки открывается: дата и процент со стилями', () => {
    const sheets = analyticsSheets(
      t.t,
      [{ ...location, percent: 78.4, previous: 74.1, place: 1, points: 15.68, maximum: 20 }],
      [],
      [{ ...answer, percent: '60', category_code: 'СО', note: 'A & B <c>' }],
    )
    const { read } = unzip(buildXlsx(sheets))
    const replies = cells(parse(read('xl/worksheets/sheet2.xml')))
    const byRef = new Map(replies.map((c) => [c.ref, c]))
    expect(byRef.get('A2')).toMatchObject({ s: '3', v: '46082' })
    expect(byRef.get('J2')).toMatchObject({ s: '2', v: '0.6' })
    expect(byRef.get('K2')!.text).toBe('A & B <c>')
    parse(read('xl/worksheets/sheet1.xml'))
  })
})
