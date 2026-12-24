// PDF отчёта заведению (#38, макет VenueReportPdf). Собирается в браузере из тех же данных,
// что предпросмотр: без скрытых примечаний и фото, без имени агента — ни в тексте, ни в
// свойствах файла, ни в имени файла. Шрифт Manrope встраивается подмножеством; символы,
// которых в нём нет (кыргызские ң и Ң), берутся из Noto Sans.
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type Color, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import type { TFunction } from 'i18next'
import { formatDelta, formatPercent, formatsFor } from './format'
import { monthDelta, previousMonth, visibleNotes, type VenueReport } from './venueReports'

/** Что нужно кроме данных: шрифты, логотип бренда (PNG или JPEG) и сжатые фото по id. */
export interface PdfAssets {
  regular: Uint8Array
  bold: Uint8Array
  /** Запасной шрифт для символов, которых нет в основном. */
  fallbackRegular: Uint8Array | null
  fallbackBold: Uint8Array | null
  /** null — у бренда нет логотипа: в шапке его название текстом. */
  logo: Uint8Array | null
  photos: Map<string, Uint8Array>
}

const A4 = { width: 595.28, height: 841.89 }
const MARGIN = 48
const INK = rgb(0.078, 0.078, 0.078)
const MUTED = rgb(0.369, 0.353, 0.322)
const TEAL = rgb(0.106, 0.243, 0.239)
const LOW = rgb(0.541, 0.165, 0.039)
const LINE = rgb(0.91, 0.898, 0.871)
const TRACK = rgb(0.949, 0.941, 0.922)
const SOFT = rgb(0.969, 0.965, 0.953)
// Три фото в ряд на ширину строки (A4 без полей — 499 pt).
const PHOTO = { width: 159, height: 120, gap: 10 }

/** PNG или JPEG по первым байтам: PDF встраивает их разными вызовами. */
export function imageKind(bytes: Uint8Array): 'png' | 'jpg' | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png'
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  return null
}

/** Разбить текст на строки по ширине. Слово длиннее строки режется по буквам. */
type Measure = Pick<PDFFont, 'widthOfTextAtSize'>

export function wrapText(text: string, font: Measure, size: number, width: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next
        continue
      }
      if (line) lines.push(line)
      let rest = word
      while (font.widthOfTextAtSize(rest, size) > width) {
        let cut = rest.length - 1
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--
        lines.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      line = rest
    }
    lines.push(line)
  }
  return lines
}

/**
 * Шрифт с запасным: каждый символ рисуется тем шрифтом, в котором он есть. Символ, которого
 * нет ни в одном (эмодзи), выбрасывается: иначе на его месте был бы пустой квадрат.
 */
export class Face {
  private readonly own: Set<number>
  private readonly spare: Set<number>

  constructor(
    private readonly primary: PDFFont,
    private readonly fallback: PDFFont | null,
  ) {
    this.own = new Set(primary.getCharacterSet())
    this.spare = new Set(fallback?.getCharacterSet() ?? [])
  }

  /** Куски текста одним шрифтом. */
  runs(text: string): { font: PDFFont; text: string }[] {
    const out: { font: PDFFont; text: string }[] = []
    for (const ch of Array.from(text)) {
      const code = ch.codePointAt(0)!
      const font = this.own.has(code)
        ? this.primary
        : this.fallback && this.spare.has(code)
          ? this.fallback
          : null
      if (!font) continue
      const last = out[out.length - 1]
      if (last && last.font === font) last.text += ch
      else out.push({ font, text: ch })
    }
    return out
  }

  /** Текст без символов, которых нет ни в одном шрифте. */
  clean(text: string): string {
    return text
      .split('\n')
      .map((line) =>
        this.runs(line)
          .map((r) => r.text)
          .join(''),
      )
      .join('\n')
  }

  widthOfTextAtSize(text: string, size: number): number {
    return this.runs(text).reduce((sum, r) => sum + r.font.widthOfTextAtSize(r.text, size), 0)
  }

  draw(page: PDFPage, text: string, opts: { x: number; y: number; size: number; color: Color }) {
    let x = opts.x
    for (const r of this.runs(text)) {
      page.drawText(r.text, { ...opts, x, font: r.font })
      x += r.font.widthOfTextAtSize(r.text, opts.size)
    }
  }
}

/** Одна строка по ширине: не влезает — обрезаем с многоточием. */
export function fitLine(font: Measure, text: string, size: number, width: number): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text
  let cut = text.length
  while (cut > 0 && font.widthOfTextAtSize(`${text.slice(0, cut).trimEnd()}…`, size) > width) cut--
  return `${text.slice(0, cut).trimEnd()}…`
}

/**
 * Название категории в карточке: переносится по словам, не больше двух строк (дальше —
 * многоточие). Ширина считается без процента, поэтому процент всегда целиком справа.
 */
export function categoryLines(font: Measure, text: string, size: number, width: number): string[] {
  const lines = wrapText(text, font, size, width)
  if (lines.length <= 2) return lines
  const first = lines[0] ?? ''
  // Остаток берём из исходного текста: слово, разрезанное по буквам, не получит пробел внутри.
  const source = text.trim()
  const rest = source.startsWith(first)
    ? source.slice(first.length).trimStart()
    : lines.slice(1).join(' ')
  return [first, fitLine(font, rest, size, width)]
}

export async function buildVenuePdf(
  t: TFunction,
  report: VenueReport,
  assets: PdfAssets,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const embed = (bytes: Uint8Array | null) =>
    bytes ? doc.embedFont(bytes, { subset: true }) : Promise.resolve(null)
  const [mainRegular, mainBold, spareRegular, spareBold] = await Promise.all([
    embed(assets.regular),
    embed(assets.bold),
    embed(assets.fallbackRegular),
    embed(assets.fallbackBold),
  ])
  const regular = new Face(mainRegular!, spareRegular)
  const bold = new Face(mainBold!, spareBold)
  // Отчёт заведению не переводится: даты по-русски при любом языке интерфейса (#44).
  const { formatDateTime, formatMonth, formatPeriod } = formatsFor('ru')
  const month = formatMonth(report.month)
  const place = `${report.location.brand_name} · ${report.location.address}`

  // Свойства файла: заведение и месяц. Автор — сеть, не агент.
  doc.setTitle(t('venuePdf.title', { place, month }))
  doc.setAuthor(t('app.brand'))
  doc.setSubject(t('venuePreview.kicker', { month }))
  doc.setCreator(t('app.name'))
  doc.setProducer(t('app.name'))
  doc.setKeywords([])

  const width = A4.width - MARGIN * 2
  let page: PDFPage = doc.addPage([A4.width, A4.height])
  let y = A4.height - MARGIN

  /** Места не хватает — новая страница. */
  const room = (height: number) => {
    if (y - height >= MARGIN) return
    page = doc.addPage([A4.width, A4.height])
    y = A4.height - MARGIN
  }

  const text = (
    value: string,
    opts: { size?: number; font?: Face; color?: Color; x?: number; maxWidth?: number } = {},
  ) => {
    const size = opts.size ?? 11
    const font = opts.font ?? regular
    const lineHeight = size * 1.45
    for (const line of wrapText(font.clean(value), font, size, opts.maxWidth ?? width)) {
      room(lineHeight)
      y -= lineHeight
      font.draw(page, line, {
        x: opts.x ?? MARGIN,
        y: y + (lineHeight - size) / 2 + 1,
        size,
        color: opts.color ?? INK,
      })
    }
  }

  /** Заголовок раздела. below — сколько места нужно сразу под ним, чтобы он не остался один внизу. */
  const heading = (value: string, color = TEAL, below = 0) => {
    room(40 + below)
    y -= 10
    text(value, { size: 10, font: bold, color })
    y -= 2
  }

  // ─── Шапка ──────────────────────────────────────────────────────────────
  const kicker = bold.clean(t('venuePreview.kicker', { month }))
  const kickerWidth = bold.widthOfTextAtSize(kicker, 9)
  // Логотип бренда отчёта, а если его нет — название бренда текстом (не логотип сети).
  const headRoom = width - kickerWidth - 24
  const kind = assets.logo ? imageKind(assets.logo) : null
  if (assets.logo && kind) {
    const logo: PDFImage =
      kind === 'png' ? await doc.embedPng(assets.logo) : await doc.embedJpg(assets.logo)
    // Не выше 28 pt и не шире места до подписи справа.
    const scale = Math.min(28 / logo.height, headRoom / logo.width)
    const w = logo.width * scale
    const h = logo.height * scale
    page.drawImage(logo, { x: MARGIN, y: y - 14 - h / 2, width: w, height: h })
  } else {
    const name = fitLine(bold, bold.clean(report.location.brand_name), 16, headRoom)
    bold.draw(page, name, { x: MARGIN, y: y - 20, size: 16, color: INK })
  }
  bold.draw(page, kicker, { x: A4.width - MARGIN - kickerWidth, y: y - 18, size: 9, color: MUTED })
  y -= 40
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: A4.width - MARGIN, y },
    thickness: 1,
    color: LINE,
  })
  y -= 12

  // ─── Заведение и балл ───────────────────────────────────────────────────
  const percent = formatPercent(report.percent)
  const percentWidth = bold.widthOfTextAtSize(percent, 34)
  const top = y
  text(place, { size: 18, font: bold, maxWidth: width - percentWidth - 24 })
  const periods = report.periods.filter((p) => p.selected)
  text(
    t('venuePreview.visits', { count: report.reports }) +
      (periods.length > 0
        ? ` · ${periods.map((p) => formatPeriod(p.starts_on, p.ends_on)).join(t('venuePreview.and'))}`
        : ''),
    { size: 9, color: MUTED, maxWidth: width - percentWidth - 24 },
  )
  bold.draw(page, percent, {
    x: A4.width - MARGIN - percentWidth,
    y: top - 34,
    size: 34,
    color: TEAL,
  })
  y = Math.min(y, top - 40)
  const change = monthDelta(report.percent, report.previous)
  const comparisons = [
    change !== null &&
      t('venuePreview.toPrevious', {
        delta: formatDelta(change),
        month: formatMonth(previousMonth(report.month)),
      }),
    report.brand !== null &&
      t('venuePreview.brand', {
        brand: report.location.brand_name,
        percent: formatPercent(report.brand),
      }),
  ].filter(Boolean) as string[]
  if (comparisons.length > 0) text(comparisons.join(' · '), { size: 9, color: MUTED })

  // ─── Категории: две колонки полос ───────────────────────────────────────
  if (report.categories.length > 0) {
    y -= 10
    const column = (width - 20) / 2
    const lineGap = 11
    const labelLines = (label: string, value: string) =>
      categoryLines(bold, label, 9, column - regular.widthOfTextAtSize(value, 9) - 8)
    for (let i = 0; i < report.categories.length; i += 2) {
      const pair = report.categories.slice(i, i + 2).map((c) => {
        const value = formatPercent(c.percent)
        return { c, value, lines: labelLines(bold.clean(`${c.code} · ${c.name}`), value) }
      })
      const extra = (Math.max(...pair.map((p) => p.lines.length)) - 1) * lineGap
      room(30 + extra)
      pair.forEach(({ c, value, lines }, col) => {
        const x = MARGIN + col * (column + 20)
        lines.forEach((line, n) =>
          bold.draw(page, line, { x, y: y - 12 - n * lineGap, size: 9, color: INK }),
        )
        regular.draw(page, value, {
          x: x + column - regular.widthOfTextAtSize(value, 9),
          y: y - 12,
          size: 9,
          color: MUTED,
        })
        const barY = y - 24 - extra
        page.drawRectangle({ x, y: barY, width: column, height: 6, color: TRACK })
        const fill = Math.max(0, Math.min(100, c.percent ?? 0)) / 100
        if (fill > 0)
          page.drawRectangle({ x, y: barY, width: column * fill, height: 6, color: TEAL })
      })
      y -= 30 + extra
    }
  }

  // ─── Визиты ─────────────────────────────────────────────────────────────
  if (report.visits.length > 1) {
    heading(t('venuePreview.visitsTitle'))
    report.visits.forEach((v, index) => {
      const when = report.show_time
        ? formatDateTime(v.started_at)
        : formatPeriod(v.starts_on, v.ends_on)
      const value = formatPercent(v.percent)
      room(18)
      y -= 16
      regular.draw(page, `${t('venuePreview.visit', { number: index + 1 })} · ${when}`, {
        x: MARGIN,
        y: y + 4,
        size: 10,
        color: INK,
      })
      bold.draw(page, value, {
        x: A4.width - MARGIN - bold.widthOfTextAtSize(value, 10),
        y: y + 4,
        size: 10,
        color: INK,
      })
    })
  }

  // ─── Резюме на светлой плашке ───────────────────────────────────────────
  if (report.summary?.trim()) {
    const lines = wrapText(regular.clean(report.summary.trim()), regular, 10, width - 28)
    const height = 30 + lines.length * 14.5
    if (height < A4.height - MARGIN * 2) room(height + 10)
    y -= 10
    if (height < A4.height - MARGIN * 2) {
      page.drawRectangle({ x: MARGIN, y: y - height, width, height, color: SOFT })
    }
    y -= 6
    text(t('venuePreview.summary'), { size: 10, font: bold, color: TEAL, x: MARGIN + 14 })
    text(report.summary.trim(), { size: 10, x: MARGIN + 14, maxWidth: width - 28 })
    y -= 10
  }

  // ─── Сильные стороны и что просело ──────────────────────────────────────
  if (report.strengths.length > 0) {
    heading(t('venuePreview.strengths'))
    text(report.strengths.map((s) => s.text).join(' · '), { size: 10 })
  }
  if (report.weaknesses.length > 0) {
    heading(t('venuePreview.weaknesses'), LOW)
    text(report.weaknesses.map((s) => `${s.text} ${formatPercent(s.percent)}`).join(' · '), {
      size: 10,
    })
  }

  // ─── Примечания ─────────────────────────────────────────────────────────
  const notes = visibleNotes(report.notes)
  const written = notes.filter((n) => n.note)
  if (written.length > 0) {
    heading(t('venuePreview.notes'))
    for (const n of written) {
      const prefix = n.question ?? t('venuePreview.review')
      const time = report.show_time ? ` · ${formatDateTime(n.visited_at)}` : ''
      text(`${prefix}: ${n.note}${time}`, { size: 10 })
      y -= 3
    }
  }

  // ─── Фото: по три в ряд ─────────────────────────────────────────────────
  const photos = notes.flatMap((n) => n.photos).filter((p) => assets.photos.has(p.id))
  if (photos.length > 0) {
    heading(t('venuePreview.photos'), TEAL, PHOTO.height + PHOTO.gap)
    const perRow = Math.max(1, Math.floor((width + PHOTO.gap) / (PHOTO.width + PHOTO.gap)))
    for (let i = 0; i < photos.length; i += perRow) {
      room(PHOTO.height + PHOTO.gap)
      y -= PHOTO.height
      for (const [col, photo] of photos.slice(i, i + perRow).entries()) {
        const image = await doc.embedJpg(assets.photos.get(photo.id)!)
        // Вписываем в рамку с сохранением пропорций.
        const scale = Math.min(PHOTO.width / image.width, PHOTO.height / image.height)
        const w = image.width * scale
        const h = image.height * scale
        const x = MARGIN + col * (PHOTO.width + PHOTO.gap)
        page.drawRectangle({ x, y, width: PHOTO.width, height: PHOTO.height, color: TRACK })
        page.drawImage(image, {
          x: x + (PHOTO.width - w) / 2,
          y: y + (PHOTO.height - h) / 2,
          width: w,
          height: h,
        })
      }
      y -= PHOTO.gap
    }
  }

  // ─── Рекомендации ───────────────────────────────────────────────────────
  if (report.recommendations?.trim()) {
    heading(t('venuePreview.recommendations'))
    text(report.recommendations.trim(), { size: 10 })
  }

  // Номера страниц внизу.
  const pages = doc.getPages()
  pages.forEach((p, index) => {
    const label = t('venuePdf.page', { page: index + 1, total: pages.length })
    regular.draw(p, label, {
      x: A4.width - MARGIN - regular.widthOfTextAtSize(label, 8),
      y: MARGIN / 2,
      size: 8,
      color: MUTED,
    })
  })

  return doc.save()
}
