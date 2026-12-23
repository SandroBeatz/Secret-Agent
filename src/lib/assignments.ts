import { getSupabase } from './supabase'

/** Действие со статусом задания (#16). Кто и из каких статусов может — см. миграцию assignment_lifecycle. */
export type AssignmentAction =
  | 'assign'
  | 'unassign'
  | 'accept'
  | 'decline'
  | 'start'
  | 'submit'
  | 'curator_approve'
  | 'curator_return'
  | 'admin_approve'
  | 'admin_return'
  | 'reopen'
  | 'cancel'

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

/** Почему не вышло. Тексты — в ru.ts, `assignment.errors`. */
export type AssignmentError =
  | 'invalid_transition'
  | 'comment_required'
  | 'deadline_passed'
  | 'agent_required'
  | 'conflict'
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

export function assignmentError(error: DbError): AssignmentError {
  if (error.code === '23514') {
    const known = ['invalid_transition', 'comment_required', 'deadline_passed', 'agent_required']
    // Другие проверки базы (агент отключён, агент чужого куратора) — общая «неверные данные».
    return known.includes(error.hint ?? '') ? (error.hint as AssignmentError) : 'invalid'
  }
  // На эту локацию в периоде уже есть другое задание.
  if (error.code === '23505') return 'conflict'
  if (error.code === '42501') return 'forbidden'
  if (error.code === 'P0002') return 'not_found'
  // Обрыв связи: Chrome «Failed to fetch», Firefox «NetworkError», Safari и iOS «Load failed».
  if (!error.code && /fetch|network|load failed/i.test(error.message ?? '')) return 'network'
  return 'server'
}

const RETRIES = 2
/** Пауза перед повтором: 1 с, потом 2 с — связь успевает вернуться. */
const PAUSE_MS = 1000

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Меняет статус задания. Один id запроса на все повторы: если связь оборвалась после того,
 * как база всё сделала, повтор не применит действие второй раз.
 *
 * `request` — id намерения. Экран создаёт его один раз (`crypto.randomUUID()`) и передаёт снова,
 * если человек нажал «Повторить» после ошибки сети: так второе нажатие не станет вторым действием.
 */
export async function changeAssignment(
  assignment: string,
  action: AssignmentAction,
  options: { comment?: string; agent?: string; request?: string } = {},
): Promise<{ status: AssignmentStatus; error: null } | { status: null; error: AssignmentError }> {
  const request = options.request ?? crypto.randomUUID()
  let error: AssignmentError = 'network'
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt > 0) await wait(PAUSE_MS * attempt)
    const { data, error: dbError } = await getSupabase().rpc('change_assignment', {
      assignment,
      action,
      comment: options.comment,
      agent: options.agent,
      request,
    })
    if (!dbError) return { status: data as AssignmentStatus, error: null }
    error = assignmentError(dbError)
    if (error !== 'network') break
  }
  return { status: null, error }
}
