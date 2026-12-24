// Правила пушей и ссылок уведомлений (#27, #28). Модуль без зависимостей: его подключает и
// приложение, и серверная функция send-push (Deno).

export type PushRole = 'admin' | 'curator' | 'agent'

/**
 * Чьи правила пушей и ссылок у роли из профиля. Админ города (#42) работает в разделах админа.
 * У управляющего уведомлений нет: null.
 */
export function pushRole(role: string): PushRole | null {
  if (role === 'city_admin') return 'admin'
  return role === 'admin' || role === 'curator' || role === 'agent' ? role : null
}

/** События, на которые можно отключить пуш. Отказ и просрочка агента — один переключатель. */
export const PUSH_EVENTS = {
  admin: ['curator_approved', 'payout_received'],
  curator: ['report_submitted', 'agent_declined', 'plan_sent', 'admin_decision'],
  agent: ['task_assigned', 'deadline_soon', 'report_returned', 'payout_sent'],
} as const satisfies Record<PushRole, readonly string[]>

export type PushEvent = (typeof PUSH_EVENTS)[PushRole][number]

export interface NotifyPrefs {
  /** Главный переключатель пушей. Нет ключа — включено. */
  push?: boolean
  events?: Partial<Record<PushEvent, boolean>>
}

/** Каким переключателем управляется пуш события. null — пуша нет, только колокольчик. */
export function toggleOf(role: PushRole, type: string): PushEvent | null {
  const key = type === 'task_overdue' ? 'agent_declined' : type
  return (PUSH_EVENTS[role] as readonly string[]).includes(key) ? (key as PushEvent) : null
}

export function pushOn(prefs: NotifyPrefs): boolean {
  return prefs.push !== false
}

export function eventOn(prefs: NotifyPrefs, kind: PushEvent): boolean {
  return prefs.events?.[kind] !== false
}

/** Отправлять ли пуш: главный переключатель и переключатель события включены. */
export function shouldPush(role: PushRole, prefs: NotifyPrefs | null, type: string): boolean {
  const toggle = toggleOf(role, type)
  const p = prefs ?? {}
  return toggle !== null && pushOn(p) && eventOn(p, toggle)
}

/** Куда ведёт нажатие: отчёт, задание, выплата или раздел. */
export function notificationHref(
  role: PushRole,
  n: {
    type: string
    payload: { assignmentId?: string; decision?: string; month?: string; reportId?: string }
  },
): string {
  const task = n.payload.assignmentId
  switch (n.type) {
    case 'admin_decision':
      // Принятый отчёт куратору в очереди проверки уже не виден: ведём на доску.
      if (n.payload.decision === 'approved') return `/${role}`
      return task ? `/${role}/review/${task}` : `/${role}/review`
    case 'report_submitted':
    case 'curator_approved':
      return task ? `/${role}/review/${task}` : `/${role}/review`
    case 'task_assigned':
    case 'deadline_soon':
    case 'report_returned':
      return task ? `/agent/tasks/${task}` : '/agent'
    case 'report_approved':
    case 'payout_sent':
      return '/agent/history'
    case 'payout_received':
      return '/admin/payouts?status=received'
    case 'venue_month_ready':
      return n.payload.month
        ? `/admin/venue-reports?month=${n.payload.month}`
        : '/admin/venue-reports'
    case 'venue_email_failed':
      return n.payload.reportId
        ? `/admin/venue-reports/${n.payload.reportId}`
        : '/admin/venue-reports'
    case 'invite_expired':
      return '/curator/agents'
    default:
      return `/${role}`
  }
}
