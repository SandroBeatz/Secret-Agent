import { FunctionsHttpError } from '@supabase/supabase-js'
import type { AssignmentStatus } from './assignments'
import { missingParts, type Missing } from './reportCheck'
import { getSupabase } from './supabase'
import { score, type Visit } from './visit'

// Отправка отчёта (#23). Полноту экран проверяет тем же модулем, что и сервер
// (src/lib/reportCheck.ts); балл и смену статуса делает функция submit-report.

export type SubmitError =
  | 'incomplete'
  | 'deadline_passed'
  | 'invalid_transition'
  | 'forbidden'
  | 'not_found'
  | 'unauthorized'
  | 'network'
  | 'server'

type Result =
  | { status: AssignmentStatus; error: null }
  | { status: null; error: SubmitError; missing?: Missing }

const KNOWN: SubmitError[] = [
  'incomplete',
  'deadline_passed',
  'invalid_transition',
  'forbidden',
  'not_found',
  'unauthorized',
]

/** Отправить отчёт куратору. request — один на попытку: повтор после обрыва безопасен. */
export async function submitReport(taskId: string, request: string): Promise<Result> {
  const { data, error } = await getSupabase().functions.invoke<{ status: AssignmentStatus }>(
    'submit-report',
    { body: { assignment: taskId, request } },
  )
  if (!error && data) return { status: data.status, error: null }
  if (error instanceof FunctionsHttpError) {
    const answer = (await (error.context as Response).json().catch(() => null)) as {
      error?: string
      missing?: Missing
    } | null
    const code = KNOWN.find((k) => k === answer?.error) ?? 'server'
    return { status: null, error: code, missing: answer?.missing }
  }
  return { status: null, error: error ? 'network' : 'server' }
}

/** Чего не хватает визиту для отправки: так же, как проверит сервер. */
export function visitMissing(
  visit: Visit,
  withPhotos: ReadonlySet<string>,
  receiptPending: boolean,
): Missing {
  const result = score(visit.sections, visit.answers)
  const report = visit.report
  return missingParts({
    questions: visit.sections.flatMap((s) =>
      s.questions.map((q) => ({
        id: q.id,
        photo: q.photo,
        note_required_below: q.note_required_below,
        options: q.question_options,
      })),
    ),
    answers: visit.answers,
    hidden: result.hidden,
    unanswered: result.unanswered,
    withPhotos,
    receiptPending,
    report: {
      waiter_name: report?.waiter_name ?? null,
      visit_started_at: report?.visit_started_at ?? null,
      visit_ended_at: report?.visit_ended_at ?? null,
      guests: report?.guests ?? null,
      review: report?.review ?? null,
      receipt_amount: report?.receipt_amount ?? null,
      receipt_path: report?.receipt_path ?? null,
    },
  })
}
