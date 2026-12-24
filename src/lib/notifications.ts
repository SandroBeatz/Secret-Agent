import { useSyncExternalStore } from 'react'
import { assignmentError } from './assignments'
export { notificationHref } from './pushRules'
import { bishkekDay } from './format'
import { getSupabase } from './supabase'

// Колокольчик (#27). Уведомления пишет база: триггеры на смену статусов и расписание.
// Здесь — список, счётчик непрочитанных, текст и ссылка для каждого события.

export type NotificationKind =
  | 'plan_sent'
  | 'report_submitted'
  | 'agent_declined'
  | 'task_overdue'
  | 'admin_decision'
  | 'invite_expired'
  | 'task_assigned'
  | 'deadline_soon'
  | 'report_returned'
  | 'report_approved'
  | 'payout_sent'
  | 'curator_approved'
  | 'payout_received'
  | 'venue_month_ready'
  | 'venue_email_failed'

export const NOTIFICATION_KINDS: readonly NotificationKind[] = [
  'plan_sent',
  'report_submitted',
  'agent_declined',
  'task_overdue',
  'admin_decision',
  'invite_expired',
  'task_assigned',
  'deadline_soon',
  'report_returned',
  'report_approved',
  'payout_sent',
  'curator_approved',
  'payout_received',
  'venue_month_ready',
  'venue_email_failed',
]

/** Данные события. Какие поля есть, зависит от типа. */
export interface NotificationPayload {
  assignmentId?: string
  payoutId?: string
  periodId?: string
  agentId?: string
  brandName?: string
  address?: string
  agentName?: string | null
  deadline?: string
  startsOn?: string
  endsOn?: string
  resubmitted?: boolean
  decision?: 'approved' | 'returned'
  reason?: string | null
  comment?: string | null
  scorePoints?: number | null
  scoreMax?: number | null
  amount?: number
  days?: number
  /** Первое число месяца: «2026-02-01». */
  month?: string
  reportId?: string
}

export interface AppNotification {
  id: string
  type: string
  payload: NotificationPayload
  read_at: string | null
  created_at: string
}

export type NotificationsError = 'network' | 'server'
type Result<T> = { data: T; error: null } | { data: null; error: NotificationsError }

function notificationsError(error: { code?: string; message?: string }): NotificationsError {
  return assignmentError(error) === 'network' ? 'network' : 'server'
}

export function isKnownKind(type: string): type is NotificationKind {
  return NOTIFICATION_KINDS.includes(type as NotificationKind)
}

/** Последние 100: старее в колокольчике не нужны. */
export async function loadNotifications(): Promise<Result<AppNotification[]>> {
  const { data, error } = await getSupabase()
    .from('notifications')
    .select('id, type, payload, read_at, created_at')
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) return { data: null, error: notificationsError(error) }
  return { data: (data ?? []) as AppNotification[], error: null }
}

/** Отметить прочитанными. Без списка — все свои непрочитанные. */
export async function markRead(ids?: string[]): Promise<NotificationsError | null> {
  let query = getSupabase()
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .is('read_at', null)
  if (ids) query = query.in('id', ids)
  const { error } = await query
  if (error) return notificationsError(error)
  void refreshUnread()
  return null
}

/** «Нават, Ахунбаева 129». */
export function placeOf(p: NotificationPayload): string {
  return [p.brandName, p.address].filter(Boolean).join(', ')
}

// ─── Счётчик непрочитанных ───────────────────────────────────────────────────

let unread = 0
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null
let users = 0

function setUnread(next: number) {
  if (next === unread) return
  unread = next
  listeners.forEach((l) => l())
}

export async function refreshUnread(): Promise<void> {
  try {
    const { count, error } = await getSupabase()
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null)
    if (!error) setUnread(count ?? 0)
  } catch {
    // Нет Supabase или сети: счётчик остаётся прежним, следующий опрос попробует снова.
  }
}

/** Раз в минуту и при возвращении на вкладку. */
const POLL_MS = 60_000

function onVisible() {
  if (document.visibilityState === 'visible') void refreshUnread()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (users++ === 0) {
    void refreshUnread()
    timer = setInterval(() => void refreshUnread(), POLL_MS)
    document.addEventListener('visibilitychange', onVisible)
  }
  return () => {
    listeners.delete(listener)
    if (--users === 0) {
      if (timer) clearInterval(timer)
      timer = null
      document.removeEventListener('visibilitychange', onVisible)
    }
  }
}

/** Сколько непрочитанных. Опрос сервера идёт, пока счётчик кто-то показывает. */
export function useUnread(): number {
  return useSyncExternalStore(subscribe, () => unread)
}

export function resetUnreadForTests() {
  unread = 0
}

// ─── Текст ───────────────────────────────────────────────────────────────────

/** Ключ текста в ru.ts (`notifications.kind.*`) и данные для подстановки. */
export function contentKey(n: AppNotification): { key: string; count?: number } {
  const p = n.payload
  switch (n.type) {
    case 'report_submitted':
      return { key: p.resubmitted ? 'report_resubmitted' : 'report_submitted' }
    case 'admin_decision':
      return { key: p.decision === 'returned' ? 'admin_returned' : 'admin_approved' }
    case 'report_returned':
      return { key: p.comment ? 'report_returned' : 'report_returned_plain' }
    case 'deadline_soon':
      return { key: 'deadline_soon', count: p.days ?? 1 }
    default:
      return { key: isKnownKind(n.type) ? n.type : 'unknown' }
  }
}

/** Сегодня или вчера по календарю Бишкека — для «сегодня, 21:02». */
export function recentDay(value: string, now = new Date()): 'today' | 'yesterday' | null {
  const day = bishkekDay(value)
  if (day === bishkekDay(now)) return 'today'
  if (day === bishkekDay(new Date(now.getTime() - 86_400_000))) return 'yesterday'
  return null
}
