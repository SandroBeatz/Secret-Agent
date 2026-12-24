// Логотип бренда для отчёта заведению (SPEC, раздел 9). Файл — в приватном хранилище
// brand-logos по пути <id бренда>/<случайный id>.<png|jpg>. Кто его видит и кто меняет,
// решает база (миграция brand_logos): здесь только загрузка и подготовка файла.
import { imageKind } from './imageKind'
import { getQueryClient, queryKeys, unwrap } from './query'
import { getSupabase } from './supabase'

export const BRAND_LOGOS_BUCKET = 'brand-logos'
/** Не больше 1 МБ: столько же разрешает хранилище. */
export const LOGO_MAX_BYTES = 1024 * 1024
/** SVG переводится в PNG такой высоты: вдвое крупнее показа в PDF, чтобы был чётким. */
const SVG_HEIGHT = 224
const SVG_MAX_WIDTH = 1200

export type LogoProblem = 'type' | 'size' | 'broken'
export type LogoError = 'network' | 'server'

/** Готовый к загрузке файл: только PNG или JPEG, их умеет встраивать PDF. */
export interface LogoFile {
  blob: Blob
  ext: 'png' | 'jpg'
}

/** Что сделать с логотипом при сохранении бренда. */
export type LogoChange = { kind: 'keep' } | { kind: 'remove' } | { kind: 'replace'; file: LogoFile }

function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas'))), 'image/png'),
  )
}

/** SVG → PNG в браузере, как прежний логотип сети в PDF. */
export async function svgToPng(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const ratio =
      image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 3
    const canvas = document.createElement('canvas')
    canvas.height = SVG_HEIGHT
    canvas.width = Math.min(SVG_MAX_WIDTH, Math.max(1, Math.round(ratio * SVG_HEIGHT)))
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await canvasPng(canvas)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Выбранный админом файл → PNG или JPEG до 1 МБ, иначе причина отказа. */
export async function prepareLogo(
  file: File,
  rasterize: (svg: Blob) => Promise<Blob> = svgToPng,
): Promise<{ file: LogoFile; problem: null } | { file: null; problem: LogoProblem }> {
  const type = file.type.toLowerCase()
  const name = file.name.toLowerCase()
  let ready: LogoFile
  if (type === 'image/png' || (!type && name.endsWith('.png'))) ready = { blob: file, ext: 'png' }
  else if (type === 'image/jpeg' || (!type && /\.jpe?g$/.test(name))) {
    ready = { blob: file, ext: 'jpg' }
  } else if (type === 'image/svg+xml' || (!type && name.endsWith('.svg'))) {
    if (file.size > LOGO_MAX_BYTES) return { file: null, problem: 'size' }
    try {
      ready = { blob: await rasterize(file), ext: 'png' }
    } catch {
      return { file: null, problem: 'broken' }
    }
  } else return { file: null, problem: 'type' }
  if (ready.blob.size > LOGO_MAX_BYTES) return { file: null, problem: 'size' }
  // Тип и расширение — лишь имя файла: WebP под именем .png PDF не встроит. Сверяем по байтам.
  const head = new Uint8Array(await ready.blob.slice(0, 4).arrayBuffer())
  if (imageKind(head) !== ready.ext) return { file: null, problem: 'type' }
  return { file: ready, problem: null }
}

/** Новый путь для логотипа бренда: замена не совпадает со старым файлом. */
export function logoPath(brandId: string, ext: LogoFile['ext']): string {
  return `${brandId}/${crypto.randomUUID()}.${ext}`
}

export async function uploadLogo(path: string, file: LogoFile): Promise<LogoError | null> {
  try {
    const { error } = await getSupabase()
      .storage.from(BRAND_LOGOS_BUCKET)
      .upload(path, file.blob, {
        contentType: file.ext === 'png' ? 'image/png' : 'image/jpeg',
        upsert: false,
      })
    return error ? 'server' : null
  } catch {
    return 'network'
  }
}

/** Удалить файл. Не вышло — остаётся лишний файл, бренд от этого не страдает. */
export async function removeLogo(path: string): Promise<void> {
  try {
    await getSupabase().storage.from(BRAND_LOGOS_BUCKET).remove([path])
  } catch {
    // Лишний файл в хранилище ничего не ломает.
  }
}

export async function downloadLogo(
  path: string,
): Promise<{ data: Blob; error: null } | { data: null; error: LogoError }> {
  try {
    const { data, error } = await getSupabase().storage.from(BRAND_LOGOS_BUCKET).download(path)
    if (error || !data) return { data: null, error: 'server' }
    return { data, error: null }
  } catch {
    return { data: null, error: 'network' }
  }
}

/** Логотип бренда отчёта заведению: null — у бренда логотипа нет (или отчёт не виден). */
export interface VenueLogo {
  path: string
  blob: Blob
}

export async function loadVenueLogo(
  report: string,
): Promise<{ data: VenueLogo | null; error: null } | { data: null; error: LogoError }> {
  let path: string | null
  try {
    const { data, error } = await getSupabase().rpc('venue_report_logo', { report })
    if (error) return { data: null, error: 'server' }
    path = data
  } catch {
    return { data: null, error: 'network' }
  }
  if (!path) return { data: null, error: null }
  const file = await downloadLogo(path)
  return file.error ? file : { data: { path, blob: file.data }, error: null }
}

/** Запрос логотипа отчёта: один и тот же для предпросмотра и PDF, файл берётся из кэша. */
export function venueLogoQuery(report: string) {
  return {
    queryKey: queryKeys.venueReports.logo(report),
    queryFn: () => unwrap(loadVenueLogo(report)),
    // Логотип меняется редко; правка в справочнике сама помечает его устаревшим.
    staleTime: 5 * 60_000,
  }
}

/** Логотип для PDF: из кэша, если предпросмотр его уже скачал. */
export function fetchVenueLogo(report: string): Promise<VenueLogo | null> {
  return getQueryClient().fetchQuery(venueLogoQuery(report))
}
