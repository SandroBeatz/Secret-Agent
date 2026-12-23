import { bishkekDay } from './format'
import { getSupabase } from './supabase'

// План периода (#17). Черновик видит только админ: строки plan_items поверх значений
// по умолчанию. Задания кураторы получают при отправке (send_plan, см. миграцию period_plan).

export interface PlanPeriod {
  id: string
  starts_on: string
  ends_on: string
  deadline: string
  plan_sent_at: string | null
}

export type AssignmentStatus =
  | 'planned'
  | 'assigned'
  | 'accepted'
  | 'in_progress'
  | 'curator_review'
  | 'admin_review'
  | 'approved'
  | 'declined'
  | 'returned'
  | 'overdue'
  | 'cancelled'

/** Строка плана с сервера: локация, черновик, отправленное задание, прошлый визит. */
export interface PlanRow {
  location_id: string
  city_id: string
  city_name: string
  brand_name: string
  address: string
  location_active: boolean
  location_curator_id: string | null
  has_questionnaire: boolean
  check_limit: number
  template: string[]
  item_included: boolean | null
  item_curator_id: string | null
  item_requirements: string[] | null
  item_changed: boolean | null
  assignment_id: string | null
  assignment_status: AssignmentStatus | null
  assignment_curator_id: string | null
  assignment_requirements: string[] | null
  /** Задание этого периода отменено, а нового нет. */
  cancelled: boolean
  last_visit_at: string | null
  last_score_points: number | null
  last_score_max: number | null
}

export interface PlanCurator {
  id: string
  full_name: string
  city_id: string
}

/** Что выбрано для локации. curatorId и requirements: null — по умолчанию. */
export interface PlanChoice {
  included: boolean
  curatorId: string | null
  requirements: string[] | null
}

export type PlanError =
  | 'no_curator'
  | 'curator_inactive'
  | 'no_questionnaire'
  | 'assignment_started'
  | 'deadline_early'
  | 'invalid'
  | 'forbidden'
  | 'not_found'
  | 'network'
  | 'server'

interface DbError {
  code?: string
  hint?: string | null
  message?: string
}

export function planError(error: DbError): PlanError {
  if (error.code === '23514') {
    const known = [
      'no_curator',
      'curator_inactive',
      'no_questionnaire',
      'assignment_started',
      'deadline_early',
    ]
    return known.includes(error.hint ?? '') ? (error.hint as PlanError) : 'invalid'
  }
  if (error.code === '23502' || error.code === '22P02') return 'invalid'
  if (error.code === '42501') return 'forbidden'
  if (error.code === 'P0002') return 'not_found'
  if (!error.code && /fetch|network|load failed/i.test(error.message ?? '')) return 'network'
  return 'server'
}

type Result<T> = { data: T; error: null } | { data: null; error: PlanError }

/** Текущий и следующий периоды: база создаёт их, если ещё нет. */
export async function loadPeriods(): Promise<Result<PlanPeriod[]>> {
  const { data, error } = await getSupabase().rpc('plan_periods')
  if (error) return { data: null, error: planError(error) }
  const list = (data ?? []) as PlanPeriod[]
  return { data: [...list].sort((a, b) => a.starts_on.localeCompare(b.starts_on)), error: null }
}

export async function loadPlan(
  period: string,
): Promise<Result<{ rows: PlanRow[]; curators: PlanCurator[] }>> {
  const db = getSupabase()
  const [rows, curators] = await Promise.all([
    db.rpc('plan_rows', { period }),
    db
      .from('profiles')
      .select('id, full_name, city_id')
      .eq('role', 'curator')
      .eq('status', 'active')
      .order('full_name'),
  ])
  const failed = rows.error ?? curators.error
  if (failed) return { data: null, error: planError(failed) }
  return {
    data: {
      rows: (rows.data ?? []) as PlanRow[],
      curators: (curators.data ?? []) as PlanCurator[],
    },
    error: null,
  }
}

const sameList = (a: string[] | null, b: string[] | null) =>
  a === b || (a !== null && b !== null && a.length === b.length && a.every((x, i) => x === b[i]))

export function sameChoice(a: PlanChoice, b: PlanChoice): boolean {
  return (
    a.included === b.included &&
    a.curatorId === b.curatorId &&
    sameList(a.requirements, b.requirements)
  )
}

/** Что получил куратор при прошлой отправке. requirements: null — требования задания как есть. */
export function sentChoice(row: PlanRow): PlanChoice {
  return {
    included: true,
    curatorId:
      row.assignment_curator_id === row.location_curator_id ? null : row.assignment_curator_id,
    requirements: null,
  }
}

/**
 * Что сейчас выбрано для строки без правок на экране. Отправленное задание — то, что
 * получил куратор, если строку не меняли после отправки. Отменённое задание само в план
 * не возвращается.
 */
export function savedChoice(row: PlanRow): PlanChoice {
  const changed = row.item_included !== null && row.item_changed === true
  const item: PlanChoice | null =
    row.item_included === null
      ? null
      : {
          included: row.item_included,
          curatorId: row.item_curator_id,
          requirements: row.item_requirements,
        }
  if (row.assignment_id && !changed) return sentChoice(row)
  if (row.cancelled && !changed) return { included: false, curatorId: null, requirements: null }
  return item ?? { included: row.location_active, curatorId: null, requirements: null }
}

/**
 * Куратор и требования с учётом значений по умолчанию. requirements: null — «не менял»:
 * у отправленного задания это его требования (с добавками куратора), у нового — шаблон.
 */
export function effective(row: PlanRow, choice: PlanChoice) {
  const requirements =
    choice.requirements ?? (row.assignment_id ? (row.assignment_requirements ?? []) : row.template)
  return {
    included: choice.included,
    curatorId: choice.curatorId ?? row.location_curator_id,
    requirements,
    fromTemplate: sameList(requirements, row.template),
  }
}

/** Что из строки уже нельзя менять: агент назначен (куратор, исключение) или взялся (требования). */
export function locks(row: PlanRow) {
  const status = row.assignment_status
  return {
    inclusion: status !== null && status !== 'planned',
    curator: status !== null && status !== 'planned',
    requirements: status !== null && status !== 'planned' && status !== 'assigned',
  }
}

export type PlanProblem =
  'no_curator' | 'curator_inactive' | 'no_questionnaire' | 'assignment_started'

/**
 * Почему локацию не отправить. curators — активные кураторы: без списка их не проверяем.
 * assignment_started — в черновике правка, которую агент уже опередил: её можно отменить.
 */
export function problemsOf(
  row: PlanRow,
  choice: PlanChoice,
  curators?: PlanCurator[],
): PlanProblem[] {
  const locked = locks(row)
  const value = effective(row, choice)
  const outdated =
    row.assignment_id !== null &&
    ((locked.inclusion && !choice.included) ||
      (locked.curator && choice.included && value.curatorId !== row.assignment_curator_id) ||
      (locked.requirements &&
        choice.requirements !== null &&
        !sameList(choice.requirements, row.assignment_requirements)))
  if (outdated) return ['assignment_started']
  if (!choice.included) return []
  const problems: PlanProblem[] = []
  if (!value.curatorId) problems.push('no_curator')
  else if (
    curators &&
    value.curatorId !== row.assignment_curator_id &&
    !curators.some((c) => c.id === value.curatorId && c.city_id === row.city_id)
  ) {
    problems.push('curator_inactive')
  }
  if (!row.has_questionnaire && !row.assignment_id) problems.push('no_questionnaire')
  return problems
}

/** Итоги плана: сколько локаций, максимум компенсаций, кто сколько получит. */
export function summarize(
  rows: PlanRow[],
  choices: Map<string, PlanChoice>,
  curators: PlanCurator[],
) {
  const names = new Map(curators.map((c) => [c.id, c]))
  const byCurator = new Map<string, number>()
  let included = 0
  let compensation = 0
  for (const row of rows) {
    const choice = choices.get(row.location_id) ?? savedChoice(row)
    if (!choice.included) continue
    included += 1
    compensation += row.check_limit
    const curator = effective(row, choice).curatorId
    if (curator) byCurator.set(curator, (byCurator.get(curator) ?? 0) + 1)
  }
  const cityOf = new Map(rows.map((r) => [r.city_id, r.city_name]))
  return {
    included,
    total: rows.length,
    compensation,
    curators: [...byCurator]
      .map(([id, count]) => ({
        id,
        name: names.get(id)?.full_name ?? '',
        city: cityOf.get(names.get(id)?.city_id ?? '') ?? '',
        count,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru')),
  }
}

/** Строки по городам в порядке с сервера. */
export function byCity(rows: PlanRow[]) {
  const groups = new Map<string, { id: string; name: string; rows: PlanRow[] }>()
  for (const row of rows) {
    const group = groups.get(row.city_id) ?? { id: row.city_id, name: row.city_name, rows: [] }
    group.rows.push(row)
    groups.set(row.city_id, group)
  }
  return [...groups.values()]
}

/** Балл прошлого визита в процентах. */
export function lastScore(row: PlanRow): number | null {
  if (row.last_score_points === null || !row.last_score_max) return null
  return Math.round((row.last_score_points / row.last_score_max) * 100)
}

/** Сохранить черновик: только строки, которые отличаются от сохранённого. */
export async function savePlan(
  period: string,
  rows: PlanRow[],
  choices: Map<string, PlanChoice>,
): Promise<PlanError | null> {
  const changed = rows.filter((row) => {
    const choice = choices.get(row.location_id)
    return choice && !sameChoice(choice, savedChoice(row))
  })
  if (changed.length === 0) return null
  const { error } = await getSupabase()
    .from('plan_items')
    .upsert(
      changed.map((row) => {
        const choice = choices.get(row.location_id)!
        return {
          period_id: period,
          location_id: row.location_id,
          included: choice.included,
          curator_id: choice.curatorId,
          requirements: choice.requirements,
        }
      }),
    )
  return error ? planError(error) : null
}

export async function sendPlan(period: string): Promise<Result<number>> {
  const { data, error } = await getSupabase().rpc('send_plan', { period })
  if (error) return { data: null, error: planError(error) }
  return { data: data ?? 0, error: null }
}

export async function setDeadline(period: string, day: string): Promise<Result<PlanPeriod>> {
  const { data, error } = await getSupabase().rpc('set_period_deadline', { period, day })
  if (error) return { data: null, error: planError(error) }
  return { data: data as PlanPeriod, error: null }
}

/** Последний день сдачи (по Бишкеку) из дедлайна: дедлайн — начало следующего дня. */
export function deadlineDay(deadline: string): string {
  return bishkekDay(new Date(new Date(deadline).getTime() - 1))
}
