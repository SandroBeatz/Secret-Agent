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
    return known.includes(error.hint ?? '') ? (error.hint as AssignmentError) : 'invalid_transition'
  }
  if (error.code === '42501') return 'forbidden'
  if (error.code === 'P0002') return 'not_found'
  if (!error.code && /fetch|network/i.test(error.message ?? '')) return 'network'
  return 'server'
}

const RETRIES = 2

/**
 * Меняет статус задания. Один id запроса на все повторы: если связь оборвалась после того,
 * как база всё сделала, повтор не применит действие второй раз.
 */
export async function changeAssignment(
  assignment: string,
  action: AssignmentAction,
  options: { comment?: string; agent?: string } = {},
): Promise<{ status: AssignmentStatus; error: null } | { status: null; error: AssignmentError }> {
  const request = crypto.randomUUID()
  let error: AssignmentError = 'network'
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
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
