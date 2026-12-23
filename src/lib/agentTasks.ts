import type { AssignmentStatus } from './assignments'
import { bishkekDay, formatDay } from './format'
import { getSupabase } from './supabase'

// Задания агента (#19): список, карточка, принятие и отказ. Статусы меняет
// change_assignment (src/lib/assignments.ts), права проверяет база.

export interface AgentTask {
  id: string
  status: AssignmentStatus
  period_starts_on: string
  period_ends_on: string
  /** Срок агента: продление после «Разрешить сдать» или дедлайн периода. */
  deadline: string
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
        a.deadline.localeCompare(b.deadline) || a.brand_name.localeCompare(b.brand_name, 'ru'),
    )
  return groups
}

/**
 * Сколько дней осталось до срока, считая сегодняшний: срок — начало следующего дня
 * по Бишкеку, поэтому «1» — сдать нужно сегодня. 0 и меньше — срок прошёл.
 */
export function daysLeft(deadline: string, now: number): number {
  return Math.ceil((new Date(deadline).getTime() - now) / 86_400_000)
}

/** Последний день сдачи («15 февраля»): срок — начало следующего дня по Бишкеку. */
export const lastDay = (deadline: string) =>
  formatDay(bishkekDay(new Date(new Date(deadline).getTime() - 1)))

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
  if (reason === 'other') return note || null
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

export async function loadAgentTasks(): Promise<Result<AgentTask[]>> {
  const { data, error } = await getSupabase().rpc('agent_tasks', {})
  if (error) return { data: null, error: agentTasksError(error) }
  return { data: (data ?? []) as AgentTask[], error: null }
}

/** Одно задание. null — его нет у этого агента (отказался, отменили, чужое). */
export async function loadAgentTask(id: string): Promise<Result<AgentTask | null>> {
  const { data, error } = await getSupabase().rpc('agent_tasks', { task: id })
  if (error) return { data: null, error: agentTasksError(error) }
  return { data: ((data ?? []) as AgentTask[])[0] ?? null, error: null }
}
