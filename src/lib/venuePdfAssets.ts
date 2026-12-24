// Шрифты, логотип и фото для PDF отчёта заведению (#38). Только браузер: canvas и fetch.
import { tRu } from '../i18n'
import { getSupabase } from './supabase'
import { buildVenuePdf, type PdfAssets } from './venuePdf'
import { loadManagerPhoto } from './manager'
import { visibleNotes, withPaths, type VenueReport } from './venueReports'

/** Фото в PDF: не больше 900 px, JPEG 0,7. Отчёт с десятком фото помещается в письмо. */
const PHOTO_MAX = 900
const PHOTO_QUALITY = 0.7

async function bytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

function canvasBytes(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? void blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)))
          : reject(new Error('canvas')),
      type,
      quality,
    ),
  )
}

/** Логотип SVG → PNG вдвое крупнее показа, чтобы был чётким при печати. */
async function logoPng(): Promise<Uint8Array | null> {
  try {
    const image = new Image()
    image.src = '/navat-logo.svg'
    await image.decode()
    const height = 112
    const canvas = document.createElement('canvas')
    canvas.height = height
    canvas.width = Math.round((image.naturalWidth / image.naturalHeight) * height) || 320
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await canvasBytes(canvas, 'image/png')
  } catch {
    return null
  }
}

async function smallJpeg(blob: Blob): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  const scale = Math.min(1, PHOTO_MAX / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvasBytes(canvas, 'image/jpeg', PHOTO_QUALITY)
}

/** Фото из хранилища. Не скачалось одно фото — PDF всё равно собирается, без него. */
async function photoBytes(
  report: VenueReport,
  managerReport?: string,
): Promise<{ photos: Map<string, Uint8Array>; missed: number }> {
  const wanted = visibleNotes(report.notes).flatMap((n) => n.photos)
  const photos = new Map<string, Uint8Array>()
  let missed = 0
  await Promise.all(
    wanted.map(async (p) => {
      try {
        let data: Blob | null
        if (managerReport) data = await loadManagerPhoto(managerReport, p.id)
        else {
          if (!p.storage_path) throw new Error('path')
          const r = await getSupabase().storage.from('reports').download(p.storage_path)
          if (r.error) throw r.error
          data = r.data
        }
        if (!data) throw new Error('download')
        photos.set(p.id, await smallJpeg(data))
      } catch {
        missed++
      }
    }),
  )
  return { photos, missed }
}

export type PdfResult = { blob: Blob; missed: number } | { error: 'network' | 'server' }

export async function makeVenuePdf(
  report: VenueReport,
  /** Отчёт открыт управляющим: фото — из функции manager-photo, путей у него нет. */
  managerReport?: string,
): Promise<PdfResult> {
  let assets: PdfAssets
  let missed: number
  try {
    const [regular, bold, fallbackRegular, fallbackBold, logo, shots] = await Promise.all([
      bytes('/fonts/manrope-500.ttf'),
      bytes('/fonts/manrope-700.ttf'),
      bytes('/fonts/noto-sans-500.ttf'),
      bytes('/fonts/noto-sans-700.ttf'),
      logoPng(),
      // Пути фото запрашиваем заново: при открытии отчёта их могло не быть (сбой сети).
      managerReport
        ? photoBytes(report, managerReport)
        : withPaths(report).then((r) => photoBytes(r)),
    ])
    assets = { regular, bold, fallbackRegular, fallbackBold, logo, photos: shots.photos }
    missed = shots.missed
  } catch {
    return { error: 'network' }
  }
  try {
    // Отчёт заведению всегда по-русски, на каком бы языке ни был интерфейс админа (#44).
    const pdf = await buildVenuePdf(tRu, report, assets)
    return { blob: new Blob([pdf as BlobPart], { type: 'application/pdf' }), missed }
  } catch {
    return { error: 'server' }
  }
}
