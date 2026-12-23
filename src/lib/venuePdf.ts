// PDF отчёта заведению (#38, макет VenueReportPdf). Собирается в браузере из тех же данных,
// что предпросмотр: без скрытых примечаний и фото, без имени агента — ни в тексте, ни в
// свойствах файла, ни в имени файла. Шрифт Manrope встраивается подмножеством (кириллица).
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import type { TFunction } from 'i18next'
import { formatDateTime, formatDelta, formatMonth, formatPercent, formatPeriod } from './format'
import { monthDelta, previousMonth, visibleNotes, type VenueReport } from './venueReports'

/** Что нужно кроме данных: шрифты, логотип и сжатые фото по id. */
export interface PdfAssets {
  regular: Uint8Array
  bold: Uint8Array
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
const PHOTO = { width: 160, height: 120, gap: 10 }

/** Разбить текст на строки по ширине. Слово длиннее строки режется по буквам. */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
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

/** Убрать символы, которых нет в шрифте (эмодзи и т. п.): иначе вместо них были бы пустые квадраты. */
function supported(font: PDFFont): (text: string) => string {
  const set = new Set(font.getCharacterSet())
  return (text) =>
    Array.from(text)
      .filter((ch) => ch === '\n' || set.has(ch.codePointAt(0)!))
      .join('')
}

export async function buildVenuePdf(
  t: TFunction,
  report: VenueReport,
  assets: PdfAssets,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const regular = await doc.embedFont(assets.regular, { subset: true })
  const bold = await doc.embedFont(assets.bold, { subset: true })
  const clean = supported(regular)
  const month = formatMonth(report.month)
  const place = `${report.location.brand_name} · ${report.location.address}`

  // Свойства файла: заведение и месяц. Автор — сеть, не агент.
  doc.setTitle(clean(t('venuePdf.title', { place, month })))
  doc.setAuthor(clean(t('app.brand')))
  doc.setSubject(clean(t('venuePreview.kicker', { month })))
  doc.setCreator(clean(t('app.name')))
  doc.setProducer(clean(t('app.name')))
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
    opts: { size?: number; font?: PDFFont; color?: typeof INK; x?: number; maxWidth?: number } = {},
  ) => {
    const size = opts.size ?? 11
    const font = opts.font ?? regular
    const lineHeight = size * 1.45
    for (const line of wrapText(clean(value), font, size, opts.maxWidth ?? width)) {
      room(lineHeight)
      y -= lineHeight
      page.drawText(line, {
        x: opts.x ?? MARGIN,
        y: y + (lineHeight - size) / 2 + 1,
        size,
        font,
        color: opts.color ?? INK,
      })
    }
  }

  const heading = (value: string, color = TEAL) => {
    room(40)
    y -= 10
    text(value, { size: 10, font: bold, color })
    y -= 2
  }

  // ─── Шапка ──────────────────────────────────────────────────────────────
  const kicker = clean(t('venuePreview.kicker', { month }))
  const kickerWidth = bold.widthOfTextAtSize(kicker, 9)
  if (assets.logo) {
    const logo: PDFImage = await doc.embedPng(assets.logo)
    const h = 28
    page.drawImage(logo, { x: MARGIN, y: y - h, width: (logo.width / logo.height) * h, height: h })
  }
  page.drawText(kicker, {
    x: A4.width - MARGIN - kickerWidth,
    y: y - 18,
    size: 9,
    font: bold,
    color: MUTED,
  })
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
  page.drawText(percent, {
    x: A4.width - MARGIN - percentWidth,
    y: top - 34,
    size: 34,
    font: bold,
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
    report.categories.forEach((c, index) => {
      const x = MARGIN + (index % 2) * (column + 20)
      if (index % 2 === 0) room(30)
      const rowTop = index % 2 === 0 ? y : y + 30
      const label = clean(`${c.code} · ${c.name}`)
      const value = formatPercent(c.percent)
      page.drawText(wrapText(label, bold, 9, column - 40)[0] ?? '', {
        x,
        y: rowTop - 12,
        size: 9,
        font: bold,
        color: INK,
      })
      page.drawText(value, {
        x: x + column - regular.widthOfTextAtSize(value, 9),
        y: rowTop - 12,
        size: 9,
        font: regular,
        color: MUTED,
      })
      page.drawRectangle({ x, y: rowTop - 24, width: column, height: 6, color: TRACK })
      const fill = Math.max(0, Math.min(100, c.percent ?? 0)) / 100
      if (fill > 0)
        page.drawRectangle({ x, y: rowTop - 24, width: column * fill, height: 6, color: TEAL })
      if (index % 2 === 0) y -= 30
    })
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
      page.drawText(clean(`${t('venuePreview.visit', { number: index + 1 })} · ${when}`), {
        x: MARGIN,
        y: y + 4,
        size: 10,
        font: regular,
        color: INK,
      })
      page.drawText(value, {
        x: A4.width - MARGIN - bold.widthOfTextAtSize(value, 10),
        y: y + 4,
        size: 10,
        font: bold,
        color: INK,
      })
    })
  }

  // ─── Резюме на светлой плашке ───────────────────────────────────────────
  if (report.summary?.trim()) {
    const lines = wrapText(clean(report.summary.trim()), regular, 10, width - 28)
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
    heading(t('venuePreview.photos'))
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
    const label = clean(t('venuePdf.page', { page: index + 1, total: pages.length }))
    p.drawText(label, {
      x: A4.width - MARGIN - regular.widthOfTextAtSize(label, 8),
      y: MARGIN / 2,
      size: 8,
      font: regular,
      color: MUTED,
    })
  })

  return doc.save()
}
