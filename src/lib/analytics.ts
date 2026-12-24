import { assignmentError } from './assignments'
import { getSupabase } from './supabase'

// Показатели аналитики (#31). Считает база (функции analytics_*), правила — в docs/SPEC.md,
// раздел 8. Админ видит всю сеть, куратор — свой город. Проценты приходят без округления.

/** Меньше стольких отчётов показатель помечается «мало данных». */
export const MIN_REPORTS = 3
/** Ниже этого процента локация «проседает» по вопросу или категории (так же считает база). */
export const LOW_PERCENT = 50

export interface AnalyticsFilter {
  period: string
  city?: string | null
  brand?: string | null
}

export interface AnalyticsPeriod {
  id: string
  starts_on: string
  ends_on: string
  /** Принятых отчётов в периоде (в границе доступа). */
  reports: number
}

export interface Average {
  id: string
  name: string
  percent: number | null
  reports: number
  previous: number | null
}

export interface CategoryAverage {
  id: string
  code: string
  name: string
  percent: number | null
  reports: number
  previous: number | null
  /** В скольких локациях есть данные по категории и в скольких она ниже LOW_PERCENT. */
  locations: number
  low: number
}

export interface Overview {
  period: string
  previousPeriod: string | null
  score: {
    percent: number | null
    points: number | null
    maximum: number | null
    reports: number
    previous: number | null
    previousReports: number
  }
  visits: {
    total: number
    planned: number
    inWork: number
    submitted: number
    curatorReview: number
    adminReview: number
    approved: number
    returned: number
    declined: number
    overdue: number
  }
  payouts: { pending: number; amount: number }
  cities: Average[]
  brands: Average[]
  categories: CategoryAverage[]
}

export interface LocationScore {
  location_id: string
  brand_name: string
  address: string
  city_name: string
  percent: number | null
  points: number | null
  maximum: number | null
  reports: number
  previous: number | null
  /** id категории → процент (null — у категории нет максимума). */
  categories: Record<string, number | null>
  place: number
}

export interface QuestionScore {
  lineage_id: string
  question_text: string
  category_id: string
  category_code: string
  section_title: string
  percent: number | null
  previous: number | null
  answers: number
  locations: number
  low_locations: number
}

export interface TrendPoint {
  period_id: string
  starts_on: string
  ends_on: string
  percent: number | null
  reports: number
}

export type AnalyticsError = 'forbidden' | 'network' | 'server'
type Result<T> = { data: T; error: null } | { data: null; error: AnalyticsError }

function analyticsError(error: { code?: string; message?: string }): AnalyticsError {
  const kind = assignmentError(error)
  return kind === 'forbidden' || kind === 'network' ? kind : 'server'
}

// PostgREST отдаёт numeric строкой, если число не помещается в double: приводим сами.
const num = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

function filterArgs(f: AnalyticsFilter) {
  return { period: f.period, city: f.city ?? undefined, brand: f.brand ?? undefined }
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<Result<T>> {
  try {
    const { data, error } = await getSupabase().rpc(name as 'analytics_periods', args as never)
    if (error) return { data: null, error: analyticsError(error) }
    return { data: data as T, error: null }
  } catch {
    return { data: null, error: 'network' }
  }
}

export function loadAnalyticsPeriods() {
  return call<AnalyticsPeriod[]>('analytics_periods', {}).then((r) =>
    r.error ? r : { data: r.data ?? [], error: null },
  )
}

export async function loadOverview(f: AnalyticsFilter): Promise<Result<Overview>> {
  const r = await call<Overview>('analytics_overview', filterArgs(f))
  if (r.error) return r
  const o = r.data
  const average = (a: Average): Average => ({
    ...a,
    percent: num(a.percent),
    previous: num(a.previous),
  })
  return {
    data: {
      ...o,
      score: {
        ...o.score,
        percent: num(o.score.percent),
        points: num(o.score.points),
        maximum: num(o.score.maximum),
        previous: num(o.score.previous),
      },
      cities: o.cities.map(average),
      brands: o.brands.map(average),
      categories: o.categories.map((c) => ({
        ...c,
        percent: num(c.percent),
        previous: num(c.previous),
      })),
    },
    error: null,
  }
}

export async function loadLocationScores(f: AnalyticsFilter): Promise<Result<LocationScore[]>> {
  const r = await call<LocationScore[]>('analytics_locations', filterArgs(f))
  if (r.error) return r
  return {
    data: (r.data ?? []).map((l) => ({
      ...l,
      percent: num(l.percent),
      points: num(l.points),
      maximum: num(l.maximum),
      previous: num(l.previous),
      categories: Object.fromEntries(
        Object.entries(l.categories ?? {}).map(([k, v]) => [k, num(v)]),
      ),
    })),
    error: null,
  }
}

export async function loadQuestionScores(
  f: AnalyticsFilter & { location?: string | null },
): Promise<Result<QuestionScore[]>> {
  const r = await call<QuestionScore[]>('analytics_questions', {
    ...filterArgs(f),
    location: f.location ?? undefined,
  })
  if (r.error) return r
  return {
    data: (r.data ?? []).map((q) => ({ ...q, percent: num(q.percent), previous: num(q.previous) })),
    error: null,
  }
}

export async function loadTrend(
  f: AnalyticsFilter & { location?: string | null; size?: number },
): Promise<Result<TrendPoint[]>> {
  const r = await call<TrendPoint[]>('analytics_trend', {
    ...filterArgs(f),
    location: f.location ?? undefined,
    size: f.size ?? undefined,
  })
  if (r.error) return r
  return { data: (r.data ?? []).map((p) => ({ ...p, percent: num(p.percent) })), error: null }
}

/** Цвет метки процента: ниже порога — красный, лучший — бирюзовый. */
export function percentTone(value: number | null, best: boolean): 'danger' | 'teal' | 'neutral' {
  if (value !== null && value < LOW_PERCENT) return 'danger'
  return best ? 'teal' : 'neutral'
}

/** Изменение к прошлому периоду в процентных пунктах, как на экране. null — сравнивать не с чем. */
export function delta(current: number | null, previous: number | null): number | null {
  // Считаем по показанным (округлённым) процентам: «78%» и «78%» — это «0%», а не «+1%».
  return current === null || previous === null ? null : Math.round(current) - Math.round(previous)
}

/** Показатель по малому числу отчётов: экран помечает его «мало данных». */
export function fewData(reports: number): boolean {
  return reports < MIN_REPORTS
}

/** Процент для показа: целое, без знака процента. null — прочерк. */
export function roundPercent(value: number | null): number | null {
  return value === null || Number.isNaN(value) ? null : Math.round(value)
}

export interface FilterOption {
  id: string
  name: string
}

/** Города и бренды для фильтров. Читает справочники напрямую: их видит любой сотрудник. */
export async function loadFilterOptions(): Promise<
  Result<{ cities: FilterOption[]; brands: FilterOption[] }>
> {
  try {
    const db = getSupabase()
    const [cities, brands] = await Promise.all([
      db.from('cities').select('id, name').order('name'),
      db.from('brands').select('id, name').order('name'),
    ])
    const failed = cities.error ?? brands.error
    if (failed) return { data: null, error: analyticsError(failed) }
    return { data: { cities: cities.data ?? [], brands: brands.data ?? [] }, error: null }
  } catch {
    return { data: null, error: 'network' }
  }
}

/** Период, который открыть первым: последний с принятыми отчётами, иначе текущий. */
export function defaultAnalyticsPeriod(periods: readonly AnalyticsPeriod[]) {
  return periods.find((p) => p.reports > 0) ?? periods[0]
}

// ─── Карточка локации (#33) ──────────────────────────────────────────────────

export interface CardPhoto {
  id: string
  question_id: string | null
  storage_path: string
}

export interface CardNote {
  assignment_id: string
  visited_at: string | null
  waiter_name: string | null
  /** null — общий отзыв агента о визите или, без примечания, фото визита. */
  question_id: string | null
  question: string | null
  section: string | null
  /** null — фото без примечания. */
  note: string | null
  photos: CardPhoto[]
}

export interface CardReport {
  assignment_id: string
  period_id: string
  starts_on: string
  ends_on: string
  visited_at: string | null
  percent: number | null
  waiter_name: string | null
}

export interface LocationDetails {
  location: { brand_name: string; address: string; city_name: string; questionnaire: string | null }
  sections: { title: string; percent: number | null; reports: number }[]
  reports: CardReport[]
  notes: CardNote[]
  waiters: { name: string; visits: number; percent: number | null }[]
}

export interface CategoryName {
  id: string
  code: string
  name: string
}

export interface LocationCard {
  /** null — у локации нет принятых отчётов за 6 периодов до выбранного (около трёх месяцев). */
  details: LocationDetails | null
  /** Строка рейтинга сети за период: место, итог, категории. null — в периоде нет отчёта. */
  score: LocationScore | null
  /** Сколько локаций в рейтинге периода. */
  ranked: number
  categories: CategoryName[]
  questions: QuestionScore[]
  trend: TrendPoint[]
}

/** Всё для карточки локации за период: подробности, место в сети, вопросы, тренд. */
export async function loadLocationCard(
  location: string,
  period: string,
): Promise<Result<LocationCard>> {
  const [details, scores, questions, trend, categories] = await Promise.all([
    call<LocationDetails | null>('analytics_location', { location, period }),
    loadLocationScores({ period }),
    loadQuestionScores({ period, location }),
    loadTrend({ period, location }),
    loadCategoryNames(),
  ])
  for (const r of [details, scores, questions, trend, categories]) if (r.error) return r
  const d = details.data
  return {
    data: {
      details: d && {
        ...d,
        sections: d.sections.map((s) => ({ ...s, percent: num(s.percent) })),
        reports: d.reports.map((r) => ({ ...r, percent: num(r.percent) })),
        waiters: d.waiters.map((w) => ({ ...w, percent: num(w.percent) })),
      },
      score: scores.data!.find((s) => s.location_id === location) ?? null,
      // Место есть только у локаций с баллом: отчёт с максимумом 0 места не даёт.
      ranked: scores.data!.filter((s) => s.percent !== null).length,
      categories: categories.data!,
      questions: questions.data!,
      trend: trend.data!,
    },
    error: null,
  }
}

async function loadCategoryNames(): Promise<Result<CategoryName[]>> {
  try {
    const { data, error } = await getSupabase()
      .from('categories')
      .select('id, code, name')
      .order('code')
    if (error) return { data: null, error: analyticsError(error) }
    return { data: data ?? [], error: null }
  } catch {
    return { data: null, error: 'network' }
  }
}
