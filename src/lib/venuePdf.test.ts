/// <reference types="node" />
import { readFileSync } from 'node:fs'
import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
} from 'pdf-lib'
import { beforeAll, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import fontkit from '@pdf-lib/fontkit'
import {
  buildVenuePdf,
  categoryLines,
  Face,
  fitLine,
  imageKind,
  wrapText,
  type PdfAssets,
} from './venuePdf'
import { previousMonth, venuePdfName, type VenueReport } from './venueReports'

const t = i18n.t.bind(i18n)

// Настоящий JPEG 1 × 1: pdf-lib читает его размеры из заголовка.
const JPEG = Uint8Array.from(
  atob(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  ),
  (c) => c.charCodeAt(0),
)

// Настоящий PNG 1 × 1.
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

/** Картинки в файле: логотип и фото. */
async function images(bytes: Uint8Array): Promise<{ width: number; height: number }[]> {
  const doc = await PDFDocument.load(bytes)
  return doc.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter(
      (o): o is PDFRawStream =>
        o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
    )
    .map((o) => ({
      width: Number(o.dict.get(PDFName.of('Width'))?.toString()),
      height: Number(o.dict.get(PDFName.of('Height'))?.toString()),
    }))
}

/** Команды рисования первой страницы: по ним видно, нарисован ли текст размером 16 pt. */
async function firstPageOps(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes)
  const node = doc.getPage(0).node
  const contents = node.Contents()
  const streams = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : []
  return streams
    .map((ref) => doc.context.lookup(ref))
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream)
    .map((o) => new TextDecoder('latin1').decode(decodePDFRawStream(o).decode()))
    .join('\n')
}

function report(over: Partial<VenueReport> = {}): VenueReport {
  return {
    id: 'r1',
    month: '2026-02-01',
    status: 'ready',
    location: { id: 'l1', brand_name: 'Нават', address: 'Ахунбаева, 129', city_name: 'Бишкек' },
    periods: [
      { id: 'p1', starts_on: '2026-02-01', ends_on: '2026-02-15', selected: true },
      { id: 'p2', starts_on: '2026-02-16', ends_on: '2026-02-28', selected: true },
    ],
    percent: 88,
    reports: 2,
    previous: 85,
    brand: 81,
    network: 79,
    categories: [
      { id: 'c1', code: 'СО', name: 'обслуживание', percent: 90 },
      { id: 'c2', code: 'СБ', name: 'безопасность', percent: 95 },
      { id: 'c3', code: 'СУ', name: 'уборка', percent: null },
    ],
    visits: [
      {
        assignment_id: 'a1',
        starts_on: '2026-02-01',
        ends_on: '2026-02-15',
        started_at: '2026-02-07T13:00:00Z',
        ended_at: null,
        percent: 90,
      },
      {
        assignment_id: 'a2',
        starts_on: '2026-02-16',
        ends_on: '2026-02-28',
        started_at: '2026-02-20T13:00:00Z',
        ended_at: null,
        percent: 86,
      },
    ],
    strengths: [{ text: 'Приветствие по стандарту', percent: 100 }],
    weaknesses: [{ text: 'Подача меню', percent: 40 }],
    notes: [
      {
        key: 'a1:q1',
        visited_at: '2026-02-07T13:00:00Z',
        question: 'Подача меню',
        section: 'Обслуживание',
        note: 'Меню через 7 минут 🍽',
        photos: [{ id: 'ph1', storage_path: 'x', hidden: false }],
        hidden: false,
      },
    ],
    summary: 'Заведение держит высокий уровень.',
    recommendations: '1. Меню за 3 минуты.\n2. Контроль напитков.',
    reviewed: true,
    show_time: false,
    hidden_notes: [],
    hidden_photos: [],
    manager_email: 'manager@example.com',
    sent_at: null,
    ...over,
  }
}

let assets: PdfAssets

beforeAll(() => {
  assets = {
    regular: new Uint8Array(readFileSync('public/fonts/manrope-500.ttf')),
    bold: new Uint8Array(readFileSync('public/fonts/manrope-700.ttf')),
    fallbackRegular: new Uint8Array(readFileSync('public/fonts/noto-sans-500.ttf')),
    fallbackBold: new Uint8Array(readFileSync('public/fonts/noto-sans-700.ttf')),
    logo: null,
    photos: new Map([['ph1', JPEG]]),
  }
})

// Встраивание шрифтов и десятков фото на медленной машине CI занимает больше 5 секунд.
describe('PDF отчёта заведению', { timeout: 30_000 }, () => {
  it('свойства файла: заведение и месяц, без агента и без pdf-lib', async () => {
    const bytes = await buildVenuePdf(t, report(), assets)
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    expect(doc.getTitle()).toBe('Отчёт «Тайный гость» · Нават · Ахунбаева, 129 · февраль 2026')
    expect(doc.getAuthor()).toBe('Нават')
    expect(doc.getProducer()).not.toMatch(/pdf-lib/i)
    expect(doc.getCreator()).not.toMatch(/pdf-lib/i)
    expect(doc.getPageCount()).toBe(1)
  })

  it('эмодзи и символы без глифа не ломают сборку', async () => {
    await expect(buildVenuePdf(t, report(), assets)).resolves.toBeInstanceOf(Uint8Array)
  })

  it('длинные тексты и много фото переносятся на новые страницы, файл небольшой', async () => {
    const long = 'Очень длинное примечание агента без единой точки '.repeat(40)
    const photos = Array.from({ length: 30 }, (_, i) => ({
      id: `ph${i}`,
      storage_path: 'x',
      hidden: false,
    }))
    const notes = Array.from({ length: 12 }, (_, i) => ({
      key: `a1:q${i}`,
      visited_at: '2026-02-07T13:00:00Z',
      question: `Вопрос ${i}`,
      section: 'Раздел',
      note: long,
      photos: i === 0 ? photos : [],
      hidden: false,
    }))
    const bytes = await buildVenuePdf(t, report({ notes, summary: long, recommendations: long }), {
      ...assets,
      photos: new Map(photos.map((p) => [p.id, JPEG])),
    })
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBeGreaterThan(3)
    // Без фото крупнее килобайта: шрифт встроен подмножеством.
    expect(bytes.length).toBeLessThan(200_000)
  })

  it('фото визита без вопроса и примечания встраиваются', async () => {
    const visitPhotos = report({
      notes: [
        {
          key: 'a1:photos',
          visited_at: '2026-02-07T13:00:00Z',
          question: null,
          section: null,
          note: null,
          photos: [{ id: 'ph1', storage_path: 'x', hidden: false }],
          hidden: false,
        },
      ],
    })
    const withPhoto = await buildVenuePdf(t, visitPhotos, assets)
    const without = await buildVenuePdf(t, report({ notes: [] }), assets)
    expect(withPhoto.length).toBeGreaterThan(without.length + JPEG.length / 2)
  })

  it('скрытые фото не встраиваются', async () => {
    const hidden = report({
      notes: [{ ...report().notes[0]!, photos: [{ id: 'ph1', storage_path: 'x', hidden: true }] }],
    })
    const withPhoto = await buildVenuePdf(t, report(), assets)
    const without = await buildVenuePdf(t, hidden, assets)
    expect(without.length).toBeLessThan(withPhoto.length)
  })

  it('кыргызские ң и Ң берутся из запасного шрифта, а не пропадают', async () => {
    const doc = await PDFDocument.create()
    doc.registerFontkit(fontkit)
    const main = await doc.embedFont(assets.regular, { subset: true })
    const spare = await doc.embedFont(assets.fallbackRegular!, { subset: true })
    const face = new Face(main, spare)
    expect(face.clean('Чыңгыз Ңү 🍽')).toBe('Чыңгыз Ңү ')
    const runs = face.runs('Чыңгыз')
    expect(runs.map((r) => r.text)).toEqual(['Чы', 'ң', 'гыз'])
    expect(runs[1]!.font).toBe(spare)
    // Без запасного шрифта символ выбрасывается, а не ломает сборку.
    expect(new Face(main, null).clean('Чыңгыз')).toBe('Чыгыз')
    const bytes = await buildVenuePdf(
      t,
      report({
        location: { id: 'l', brand_name: 'Нават', address: 'Чыңгыз Айтматова, 1', city_name: '' },
      }),
      assets,
    )
    expect(bytes.length).toBeGreaterThan(0)
  })

  it('длинное название категории обрезается с многоточием', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    expect(fitLine(font, 'short', 9, 100)).toBe('short')
    const cut = fitLine(font, 'очень длинное название категории'.replace(/[а-я]/g, 'a'), 9, 60)
    expect(cut.endsWith('…')).toBe(true)
    expect(font.widthOfTextAtSize(cut, 9)).toBeLessThanOrEqual(60)
  })

  it('длинное название категории переносится, не больше двух строк', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    expect(categoryLines(font, 'SO · service', 9, 200)).toEqual(['SO · service'])
    const two = categoryLines(font, 'SV · food and drinks quality (to clarify)', 9, 120)
    expect(two).toHaveLength(2)
    const many = categoryLines(font, 'word '.repeat(40), 9, 60)
    expect(many).toHaveLength(2)
    expect(many[1]?.endsWith('…')).toBe(true)
    for (const line of two) expect(font.widthOfTextAtSize(line, 9)).toBeLessThanOrEqual(120)
    for (const line of many) expect(font.widthOfTextAtSize(line, 9)).toBeLessThanOrEqual(60)
  })

  it('длинные названия категорий не ломают сборку и помещаются на страницу', async () => {
    const name = 'Качество блюд и напитков (расшифровку уточнить)'
    const bytes = await buildVenuePdf(
      t,
      report({
        categories: Array.from({ length: 6 }, (_, i) => ({
          id: `c${i}`,
          code: 'СВ',
          name: i % 2 ? name : name.repeat(3),
          percent: 95,
        })),
      }),
      assets,
    )
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0)
  })

  it('слово шире колонки не получает пробел посреди второй строки', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const lines = categoryLines(font, 'ab'.repeat(60), 9, 60)
    expect(lines).toHaveLength(2)
    expect(lines[1]).not.toContain(' ')
    expect(lines[1]?.endsWith('…')).toBe(true)
  })

  it('имя файла: заведение и месяц, без запрещённых символов', () => {
    expect(venuePdfName(t, report())).toBe('Отчёт Нават Ахунбаева, 129 2026-02.pdf')
    const odd = report({
      location: { id: 'l', brand_name: 'A/B', address: 'ул. "Мира": 1?', city_name: '' },
    })
    expect(venuePdfName(t, odd)).toBe('Отчёт A B ул. Мира 1 2026-02.pdf')
  })

  it('прошлый месяц через границу года', () => {
    expect(previousMonth('2026-01-01')).toBe('2025-12-01')
    expect(previousMonth('2026-10-01')).toBe('2026-09-01')
  })

  it('перенос строк: по словам, длинное слово режется, абзацы сохраняются', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const lines = wrapText('aaa bbb ccc\nddd ' + 'x'.repeat(200), font, 10, 40)
    expect(lines[0]).toBe('aaa bbb')
    expect(lines).toContain('ddd')
    for (const line of lines) expect(font.widthOfTextAtSize(line, 10)).toBeLessThanOrEqual(40)
  })

  it('логотип бренда: PNG и JPEG встраиваются, без логотипа — ни одной картинки', async () => {
    const plain = report({ notes: [] })
    expect(await images(await buildVenuePdf(t, plain, assets))).toEqual([])
    // У PNG с прозрачностью — картинка и её маска.
    expect(await images(await buildVenuePdf(t, plain, { ...assets, logo: PNG }))).not.toEqual([])
    expect(await images(await buildVenuePdf(t, plain, { ...assets, logo: JPEG }))).toHaveLength(1)
  })

  it('файл логотипа не PNG и не JPEG — вместо него название бренда, PDF собирается', async () => {
    const bytes = await buildVenuePdf(t, report({ notes: [] }), {
      ...assets,
      logo: new Uint8Array([0x3c, 0x73, 0x76, 0x67]),
    })
    expect(await images(bytes)).toEqual([])
  })

  it('без логотипа длинное название бренда не ломает шапку', async () => {
    const long = report({
      notes: [],
      location: {
        id: 'l',
        brand_name: 'Очень длинное название '.repeat(10),
        address: 'x',
        city_name: '',
      },
    })
    await expect(buildVenuePdf(t, long, assets)).resolves.toBeInstanceOf(Uint8Array)
  })

  it('шапка: без логотипа — название бренда текстом, с логотипом — не текстом (SPEC, раздел 9)', async () => {
    // Название бренда в шапке — единственный текст размером 16 pt.
    const heading = /\b16 Tf\b/
    const plain = report({ notes: [] })
    expect(await firstPageOps(await buildVenuePdf(t, plain, assets))).toMatch(heading)
    expect(await firstPageOps(await buildVenuePdf(t, plain, { ...assets, logo: PNG }))).not.toMatch(
      heading,
    )
    expect(
      await firstPageOps(await buildVenuePdf(t, plain, { ...assets, logo: JPEG })),
    ).not.toMatch(heading)
    // Файл не PNG и не JPEG — тоже название, а не пустая шапка.
    expect(
      await firstPageOps(
        await buildVenuePdf(t, plain, { ...assets, logo: new Uint8Array([0x3c, 0x73]) }),
      ),
    ).toMatch(heading)
  })

  it('тип картинки — по первым байтам', () => {
    expect(imageKind(PNG)).toBe('png')
    expect(imageKind(JPEG)).toBe('jpg')
    expect(imageKind(new Uint8Array([0x3c, 0x73, 0x76, 0x67]))).toBeNull()
    expect(imageKind(new Uint8Array())).toBeNull()
  })
})
