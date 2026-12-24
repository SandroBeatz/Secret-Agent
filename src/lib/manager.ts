// Управляющий заведения (#41): отправленные отчёты своих заведений и их тренд.
// Права проверяет база (manager_reports, manager_report): чужое и неотправленное не отдаются.
import { getSupabase } from './supabase'
import { normalize, type VenueReport } from './venueReports'

export type ManagerError = 'not_found' | 'network' | 'server'
type Result<T> = { data: T; error: null } | { data: null; error: ManagerError }

export interface ManagerReportRow {
  id: string
  location_id: string
  brand_name: string
  address: string
  month: string
  percent: number | null
  sent_at: string
}

/** Заведение со своими отчётами: старые слева, как на графике. */
export interface ManagerVenue {
  location_id: string
  brand_name: string
  address: string
  reports: ManagerReportRow[]
}

async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  try {
    const { data, error } = await getSupabase().rpc(name as 'manager_reports', args as never)
    if (error) return { data: null, error: error.code === 'P0002' ? 'not_found' : 'server' }
    return { data: data as T, error: null }
  } catch {
    return { data: null, error: 'network' }
  }
}

export async function loadManagerReports(): Promise<Result<ManagerVenue[]>> {
  const r = await call<ManagerReportRow[]>('manager_reports')
  if (r.error) return r
  return { data: groupByVenue(r.data), error: null }
}

export function groupByVenue(rows: ManagerReportRow[]): ManagerVenue[] {
  const venues = new Map<string, ManagerVenue>()
  for (const row of rows) {
    const percent = row.percent === null ? null : Number(row.percent)
    const venue = venues.get(row.location_id) ?? {
      location_id: row.location_id,
      brand_name: row.brand_name,
      address: row.address,
      reports: [],
    }
    venue.reports.push({ ...row, percent })
    venues.set(row.location_id, venue)
  }
  return [...venues.values()].map((v) => ({
    ...v,
    reports: [...v.reports].sort((a, b) => a.month.localeCompare(b.month)),
  }))
}

export async function loadManagerReport(id: string): Promise<Result<VenueReport>> {
  const r = await call<VenueReport>('manager_report', { report: id })
  return r.error ? r : { data: normalize(r.data), error: null }
}

/**
 * Фото отчёта для управляющего: путь в хранилище содержит id агента, поэтому файл отдаёт
 * функция manager-photo, проверив, что фото есть в его отправленном отчёте.
 */
export async function loadManagerPhoto(report: string, photo: string): Promise<Blob | null> {
  try {
    const { data, error } = await getSupabase().functions.invoke('manager-photo', {
      body: { report, photo },
    })
    return error || !(data instanceof Blob) ? null : data
  } catch {
    return null
  }
}
