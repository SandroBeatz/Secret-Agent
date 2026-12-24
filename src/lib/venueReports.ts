// Ежемесячные отчёты заведениям (#37). Расчёт — в базе (venue_month, venue_report), здесь
// только вызовы и приведение чисел. Имени агента в этих данных нет.
import type { TFunction } from 'i18next'
import { assignmentError } from './assignments'
import { getSupabase } from './supabase'

export type VenueError = 'forbidden' | 'network' | 'server'
type Result<T> = { data: T; error: null } | { data: null; error: VenueError }

export type VenueState = 'waiting' | 'draft' | 'ready' | 'sent'

export interface VenueMonth {
  month: string
  periods: number
}

export interface VenueRow {
  location_id: string
  brand_name: string
  address: string
  city_name: string
  visits: number
  planned: number
  percent: number | null
  report_id: string | null
  state: VenueState
  reviewed: boolean
  manager_email: string | null
  sent_at: string | null
}

export interface VenuePhoto {
  id: string
  /** Путь в хранилище для показа админу. База его в отчёт не отдаёт: в пути есть id агента. */
  storage_path?: string
  hidden: boolean
}

export interface VenueNote {
  /** «задание:вопрос», для отзыва — «задание:review», для фото визита — «задание:photos». */
  key: string
  visited_at: string
  question: string | null
  section: string | null
  note: string | null
  photos: VenuePhoto[]
  hidden: boolean
}

export interface VenueReport {
  id: string
  month: string
  status: 'draft' | 'ready' | 'sent'
  location: { id: string; brand_name: string; address: string; city_name: string }
  periods: { id: string; starts_on: string; ends_on: string; selected: boolean }[]
  percent: number | null
  reports: number
  previous: number | null
  brand: number | null
  network: number | null
  categories: { id: string; code: string; name: string; percent: number | null }[]
  visits: {
    assignment_id: string
    starts_on: string
    ends_on: string
    started_at: string
    ended_at: string | null
    percent: number | null
  }[]
  strengths: { text: string; percent: number | null }[]
  weaknesses: { text: string; percent: number | null }[]
  notes: VenueNote[]
  summary: string | null
  recommendations: string | null
  reviewed: boolean
  show_time: boolean
  hidden_notes: string[]
  hidden_photos: string[]
  manager_email: string | null
  sent_at: string | null
}

/** Что админ меняет в отчёте до отправки. */
export interface VenuePatch {
  period_ids?: string[]
  status?: 'draft' | 'ready'
  hidden_notes?: string[]
  hidden_photos?: string[]
  summary?: string | null
  recommendations?: string | null
  reviewed?: boolean
  show_time?: boolean
  manager_email?: string | null
}

function venueError(error: { code?: string; message?: string }): VenueError {
  const kind = assignmentError(error)
  return kind === 'forbidden' || kind === 'network' ? kind : 'server'
}

const num = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

async function call<T>(name: string, args: Record<string, unknown>): Promise<Result<T>> {
  try {
    const { data, error } = await getSupabase().rpc(name as 'venue_months', args as never)
    if (error) return { data: null, error: venueError(error) }
    return { data: data as T, error: null }
  } catch {
    return { data: null, error: 'network' }
  }
}

export async function loadVenueMonths(): Promise<Result<VenueMonth[]>> {
  const r = await call<VenueMonth[] | null>('venue_months', {})
  return r.error ? r : { data: r.data ?? [], error: null }
}

export async function loadVenueMonth(month: string): Promise<Result<VenueRow[]>> {
  const r = await call<VenueRow[] | null>('venue_month', { month })
  if (r.error) return r
  return {
    data: (r.data ?? []).map((row) => ({ ...row, percent: num(row.percent) })),
    error: null,
  }
}

/** Сформировать черновики: все готовые за месяц или один по локации. Сколько создано. */
export function generateVenueReports(month: string, location?: string) {
  return call<number>('venue_reports_generate', { month, location })
}

export function normalize(d: VenueReport): VenueReport {
  return {
    ...d,
    percent: num(d.percent),
    previous: num(d.previous),
    brand: num(d.brand),
    network: num(d.network),
    reports: Number(d.reports),
    categories: d.categories.map((c) => ({ ...c, percent: num(c.percent) })),
    visits: d.visits.map((v) => ({ ...v, percent: num(v.percent) })),
    strengths: d.strengths.map((s) => ({ ...s, percent: num(s.percent) })),
    weaknesses: d.weaknesses.map((s) => ({ ...s, percent: num(s.percent) })),
    hidden_notes: d.hidden_notes ?? [],
    hidden_photos: d.hidden_photos ?? [],
    notes: d.notes.map((n) => ({
      ...n,
      hidden: Boolean(n.hidden),
      photos: n.photos.map((p) => ({ ...p, hidden: Boolean(p.hidden) })),
    })),
  }
}

/** Пути фото для показа на экране: только у админа, в данные отчёта не попадают. */
export async function withPaths(report: VenueReport): Promise<VenueReport> {
  const ids = report.notes.flatMap((n) => n.photos.map((p) => p.id))
  if (ids.length === 0) return report
  try {
    const { data, error } = await getSupabase()
      .from('photos')
      .select('id, storage_path')
      .in('id', ids)
    if (error) return report
    const paths = new Map((data ?? []).map((p) => [p.id, p.storage_path]))
    return {
      ...report,
      notes: report.notes.map((n) => ({
        ...n,
        photos: n.photos.map((p) => ({ ...p, storage_path: paths.get(p.id) })),
      })),
    }
  } catch {
    // Без путей фото просто не покажутся: отчёт всё равно открывается.
    return report
  }
}

export async function loadVenueReport(id: string): Promise<Result<VenueReport>> {
  const r = await call<VenueReport>('venue_report', { report: id })
  return r.error ? r : { data: await withPaths(normalize(r.data)), error: null }
}

export async function saveVenueReport(id: string, patch: VenuePatch): Promise<VenueError | null> {
  try {
    const { error } = await getSupabase()
      .from('venue_reports')
      .update(patch as never)
      .eq('id', id)
    return error ? venueError(error) : null
  } catch {
    return 'network'
  }
}

/** Отметить отправленным: данные замораживаются. Письмо управляющему — в #40. */
export async function markVenueReportSent(id: string): Promise<Result<VenueReport>> {
  const r = await call<VenueReport>('venue_report_mark_sent', { report: id })
  return r.error ? r : { data: await withPaths(normalize(r.data)), error: null }
}

/** Изменение к прошлому месяцу по округлённым процентам, как на дашборде. */
export function monthDelta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null
  return Math.round(current) - Math.round(previous)
}

/** Запись с фото визита: без вопроса и без примечания (у отзыва примечание есть всегда). */
export function isVisitPhotos(note: Pick<VenueNote, 'question' | 'note'>): boolean {
  return note.question === null && note.note === null
}

/** Что попадёт в отчёт: без скрытых примечаний и фото. */
export function visibleNotes(notes: VenueNote[]): VenueNote[] {
  return notes
    .filter((n) => !n.hidden)
    .map((n) => ({ ...n, photos: n.photos.filter((p) => !p.hidden) }))
}

/** Предыдущий месяц по строке «2026-02-01», без Date: пояс устройства не влияет. */
export function previousMonth(month: string): string {
  const [year, mon] = month.slice(0, 7).split('-').map(Number) as [number, number]
  return mon === 1 ? `${year - 1}-12-01` : `${year}-${String(mon - 1).padStart(2, '0')}-01`
}

/** Имя файла: заведение и месяц. Имени агента нет. Запрещённые в именах файлов символы убраны. */
export function venuePdfName(t: TFunction, report: VenueReport): string {
  const name = t('venuePdf.fileName', {
    brand: report.location.brand_name,
    address: report.location.address,
    month: report.month.slice(0, 7),
  })
  return `${name
    .replace(/[\\/:*?"<>|\n\r\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()}.pdf`
}
