import type { AssignmentStatus } from './assignments'
import { bishkekDay, formatDateTime, formatDay } from './format'
import { cacheTasks, cachedTasks, isOffline, tasksWithDrafts } from './offline'
import { getSupabase } from './supabase'

// Задания агента (#19): список, карточка, принятие и отказ. Статусы меняет
// change_assignment (src/lib/assignments.ts), права проверяет база.

export interface AgentTask {
  id: string
  status: AssignmentStatus
  period_starts_on: string
  period_ends_on: string
  /**
   * Срок агента: продление после «Разрешить сдать» или дедлайн периода. null — срок не
   * действует: отчёт на доработке или на проверке.
   */
  deadline: string | null
  brand_name: string
  address: string
  city_name: string
  check_limit: number
  questionnaire_version_id: string
  questions: number
  answered: number
  requirements: string[]
  curator_name: string | null
  return_comment: string | null
  updated_at: string
}

export type AgentTaskGroup = 'current' | 'new' | 'review' | 'overdue'

/** Где задание в списке: текущее (принято, в работе, на доработке), новое, на проверке, просрочено. */
export function groupOf(status: AssignmentStatus): AgentTaskGroup | null {
  switch (status) {
    case 'accepted':
    case 'in_progress':
    case 'returned':
      return 'current'
    case 'assigned':
      return 'new'
    case 'curator_review':
    case 'admin_review':
      return 'review'
    case 'overdue':
      return 'overdue'
    default:
      return null
  }
}

export function groupTasks(tasks: AgentTask[]) {
  const groups: Record<AgentTaskGroup, AgentTask[]> = {
    current: [],
    new: [],
    review: [],
    overdue: [],
  }
  for (const task of tasks) {
    const group = groupOf(task.status)
    if (group) groups[group].push(task)
  }
  // Сначала то, что надо сдать раньше.
  for (const list of Object.values(groups))
    list.sort(
      (a, b) =>
        // На доработке — первым: комментарий куратора ждёт ответа.
        Number(b.status === 'returned') - Number(a.status === 'returned') ||
        (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
        a.brand_name.localeCompare(b.brand_name, 'ru'),
    )
  return groups
}

/** Ближайший срок среди заданий, которые ещё надо сдать (назначено, принято, в работе). */
export function nearestDeadline(tasks: AgentTask[]): AgentTask | null {
  return (
    tasks
      .filter((t) => t.deadline && ['assigned', 'accepted', 'in_progress'].includes(t.status))
      .sort((a, b) => a.deadline!.localeCompare(b.deadline!))[0] ?? null
  )
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000

/**
 * Сколько календарных дней по Бишкеку осталось, считая сегодняшний: «1» — сдать сегодня.
 * 0 — срок прошёл. Продлённый срок кончается посреди дня, поэтому считаем по дням, а не часам.
 */
export function daysLeft(deadline: string, now: number): number {
  const end = new Date(deadline).getTime()
  if (end <= now) return 0
  return dayNumber(bishkekDay(new Date(end - 1))) - dayNumber(bishkekDay(new Date(now))) + 1
}

/**
 * Последний момент сдачи. Дедлайн периода — полночь по Бишкеку: «31 декабря» (весь день).
 * Продление на 48 часов кончается посреди дня: «16 февраля в 14:37».
 */
export function lastDay(deadline: string): string {
  const end = new Date(deadline)
  const midnight = bishkekDay(end) !== bishkekDay(new Date(end.getTime() - 1))
  return midnight ? formatDay(bishkekDay(new Date(end.getTime() - 1))) : formatDateTime(end)
}

/** Причины отказа на экране. Текст причины уходит куратору вместе с комментарием. */
export const DECLINE_REASONS = ['deadline', 'known', 'away', 'other'] as const
export type DeclineReason = (typeof DECLINE_REASONS)[number]

/** Текст для куратора: «Причина: комментарий». Для «Другое» комментарий обязателен. */
export function declineText(
  reasonLabel: string,
  reason: DeclineReason,
  comment: string,
): string | null {
  const note = comment.trim()
  if (reason === 'other') return note ? `${reasonLabel}: ${note}` : null
  return note ? `${reasonLabel}: ${note}` : reasonLabel
}

export type AgentTasksError = 'forbidden' | 'network' | 'server'

interface DbError {
  code?: string
  message?: string
}

export function agentTasksError(error: DbError): AgentTasksError {
  if (error.code === '42501') return 'forbidden'
  if (!error.code && /fetch|network|load failed/i.test(error.message ?? '')) return 'network'
  return 'server'
}

type Result<T> = { data: T; error: null } | { data: null; error: AgentTasksError }

export async function loadAgentTasks(): Promise<Result<AgentTask[]> & { offline?: boolean }> {
  const saved = isOffline() ? cachedTasks() : null
  if (saved) return { data: tasksWithDrafts(saved), error: null, offline: true }
  const { data, error } = await getSupabase().rpc('agent_tasks', {})
  if (error) {
    const failure = agentTasksError(error)
    // Без сети — список, сохранённый на телефоне в прошлый раз (#21).
    const cached = failure === 'network' ? cachedTasks() : null
    if (cached) return { data: tasksWithDrafts(cached), error: null, offline: true }
    return { data: null, error: failure }
  }
  const tasks = (data ?? []) as AgentTask[]
  cacheTasks(tasks)
  return { data: tasksWithDrafts(tasks), error: null }
}

/** Одно задание. null — его нет у этого агента (отказался, отменили, чужое). */
export async function loadAgentTask(id: string): Promise<Result<AgentTask | null>> {
  const saved = isOffline() ? cachedTasks() : null
  if (saved) return { data: tasksWithDrafts(saved).find((t) => t.id === id) ?? null, error: null }
  const { data, error } = await getSupabase().rpc('agent_tasks', { task: id })
  if (error) {
    const failure = agentTasksError(error)
    const cached = failure === 'network' ? cachedTasks() : null
    if (cached)
      return { data: tasksWithDrafts(cached).find((t) => t.id === id) ?? null, error: null }
    return { data: null, error: failure }
  }
  return { data: tasksWithDrafts((data ?? []) as AgentTask[])[0] ?? null, error: null }
}
