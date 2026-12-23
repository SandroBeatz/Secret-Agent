import type { AssignmentStatus } from './assignments'
import { getSupabase } from './supabase'

// Доска периода (#18): задания куратора по колонкам, выбор агента, требования к визиту.
// Статусы меняет change_assignment (src/lib/assignments.ts), права проверяет база.

export interface BoardPeriod {
  id: string
  starts_on: string
  ends_on: string
  deadline: string
  /** Сколько в периоде просроченных заданий куратора. */
  overdue: number
}

export interface BoardTask {
  id: string
  status: AssignmentStatus
  location_id: string
  brand_name: string
  address: string
  city_name: string
  curator_id: string
  agent_id: string | null
  agent_name: string | null
  reason: string | null
  return_comment: string | null
  late_until: string | null
  check_limit: number
  requirements: string[]
  questions: number
  answered: number
  score_points: number | null
  score_max: number | null
  receipt_amount: number | null
  photos: number | null
  updated_at: string
}

export interface BoardAgent {
  id: string
  full_name: string
  phone: string | null
  /** Сколько у агента заданий сейчас (назначено, принято, в работе, на доработке). */
  active_tasks: number
  /** Когда агент был в этой локации раньше; null — не был. */
  last_visit_at: string | null
}

export type BoardColumn = 'planned' | 'assigned' | 'working' | 'review' | 'checked' | 'overdue'

export const COLUMNS: readonly BoardColumn[] = [
  'planned',
  'assigned',
  'working',
  'review',
  'checked',
  'overdue',
]

/** Колонка доски по статусу. Отказ — среди назначенных: его переназначают. */
export function columnOf(status: AssignmentStatus): BoardColumn | null {
  switch (status) {
    case 'planned':
      return 'planned'
    case 'assigned':
    case 'accepted':
    case 'declined':
      return 'assigned'
    case 'in_progress':
    case 'returned':
      return 'working'
    case 'curator_review':
      return 'review'
    case 'admin_review':
    case 'approved':
      return 'checked'
    case 'overdue':
      return 'overdue'
    case 'cancelled':
      return null
  }
}

export function byColumn(tasks: BoardTask[]) {
  const columns = new Map<BoardColumn, BoardTask[]>(COLUMNS.map((c) => [c, []]))
  for (const task of tasks) {
    const column = columnOf(task.status)
    if (column) columns.get(column)!.push(task)
  }
  return columns
}

/** Что куратор может сделать с заданием на доске. */
export function actionsOf(task: BoardTask) {
  const s = task.status
  return {
    /** Назначить агента или сменить его. */
    assign: ['planned', 'assigned', 'accepted', 'declined', 'overdue'].includes(s),
    unassign: ['assigned', 'accepted', 'declined'].includes(s),
    /** Дать прежнему агенту сдать после дедлайна. */
    reopen: s === 'overdue',
    cancel: ['planned', 'assigned', 'accepted', 'in_progress', 'declined', 'overdue'].includes(s),
    /** Требования к визиту правятся, пока агент не взялся за задание. */
    requirements: s === 'planned' || s === 'assigned',
  }
}

/** Агент «свободен», если сейчас у него нет заданий. */
export const isFree = (agent: BoardAgent) => agent.active_tasks === 0

export type AgentFilter = 'all' | 'free' | 'new'

/** Список для выбора: поиск по имени и телефону, фильтр; сначала те, кто здесь не был. */
export function pickAgents(agents: BoardAgent[], query: string, filter: AgentFilter) {
  const q = query.trim().toLowerCase()
  const digits = q.replace(/\D/g, '')
  return agents
    .filter(
      (a) =>
        !q ||
        a.full_name.toLowerCase().includes(q) ||
        (digits.length > 0 && (a.phone ?? '').replace(/\D/g, '').includes(digits)),
    )
    .filter((a) => (filter === 'free' ? isFree(a) : filter === 'new' ? !a.last_visit_at : true))
    .sort(
      (a, b) =>
        Number(a.last_visit_at !== null) - Number(b.last_visit_at !== null) ||
        a.active_tasks - b.active_tasks ||
        a.full_name.localeCompare(b.full_name, 'ru'),
    )
}

/** Сколько полных дней до дедлайна; отрицательное — дедлайн прошёл. */
export function daysLeft(deadline: string, now: number): number {
  return Math.ceil((new Date(deadline).getTime() - now) / 86_400_000)
}

export function scorePercent(task: BoardTask): number | null {
  if (task.score_points === null || !task.score_max) return null
  return Math.round((task.score_points / task.score_max) * 100)
}

export type BoardError = 'forbidden' | 'not_found' | 'invalid' | 'network' | 'server'

interface DbError {
  code?: string
  message?: string
}

export function boardError(error: DbError): BoardError {
  if (error.code === '42501') return 'forbidden'
  if (error.code === 'P0002') return 'not_found'
  if (error.code === '23514' || error.code === '23502' || error.code === '22P02') return 'invalid'
  if (!error.code && /fetch|network|load failed/i.test(error.message ?? '')) return 'network'
  return 'server'
}

type Result<T> = { data: T; error: null } | { data: null; error: BoardError }

export async function loadBoardPeriods(): Promise<Result<BoardPeriod[]>> {
  const { data, error } = await getSupabase().rpc('board_periods')
  if (error) return { data: null, error: boardError(error) }
  return { data: (data ?? []) as BoardPeriod[], error: null }
}

export async function loadBoard(period: string): Promise<Result<BoardTask[]>> {
  const { data, error } = await getSupabase().rpc('board_tasks', { period })
  if (error) return { data: null, error: boardError(error) }
  return { data: (data ?? []) as BoardTask[], error: null }
}

export async function loadAgents(assignment: string): Promise<Result<BoardAgent[]>> {
  const { data, error } = await getSupabase().rpc('board_agents', { assignment })
  if (error) return { data: null, error: boardError(error) }
  return { data: (data ?? []) as BoardAgent[], error: null }
}

/** Заменить требования к визиту задания целиком (одним действием в базе). */
export async function saveRequirements(
  assignment: string,
  requirements: string[],
): Promise<BoardError | null> {
  const { error } = await getSupabase().rpc('set_requirements', { assignment, requirements })
  return error ? boardError(error) : null
}
