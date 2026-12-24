import {
  assignmentError,
  changeAssignment,
  type AssignmentError,
  type AssignmentStatus,
} from './assignments'
import type { PhotoRef } from './photos'
import {
  loadVersionContent,
  type CategoryRef,
  type FullQuestion,
  type FullSection,
} from './questionnaires'
import { getSupabase } from './supabase'
import { toTimeMarks, type TimeMarks } from './timeMarks'
import type { Answer, AnswerMap, Requirement } from './visit'

// Проверка отчёта куратором и доработка агентом (#24). Права проверяет база:
// review_queue и return_report — security definer с проверкой куратора задания.

export interface QueueItem {
  id: string
  status: AssignmentStatus
  brand_name: string
  address: string
  city_name: string
  agent_name: string | null
  curator_name: string | null
  period_starts_on: string
  period_ends_on: string
  submitted_at: string | null
  score_points: number | null
  score_max: number | null
  receipt_amount: number | null
  check_limit: number
  /** Сколько раз отчёт возвращали на доработку. */
  returns: number
  return_comment: string | null
  updated_at: string
  /** Когда куратор одобрил: последний переход к админу. */
  curator_approved_at?: string | null
  /** Админ вернул отчёт куратору (#25), куратор ещё не решил. */
  admin_returned?: boolean
}

export type ReviewRole = 'curator' | 'admin'

export type QueueGroup = 'waiting' | 'admin' | 'returned'

export function queueGroup(status: AssignmentStatus): QueueGroup {
  if (status === 'admin_review') return 'admin'
  if (status === 'returned') return 'returned'
  return 'waiting'
}

export type AdminGroup = 'waiting' | 'approved' | 'returned'

/** Вкладка админа (#25): ждут его, приняты, возвращены куратору. Остальное — у кураторов. */
export function adminGroup(item: Pick<QueueItem, 'status' | 'admin_returned'>): AdminGroup | null {
  if (item.status === 'admin_review') return 'waiting'
  if (item.status === 'approved') return 'approved'
  if (item.status === 'curator_review' && item.admin_returned) return 'returned'
  return null
}

/** Чек выше лимита: куратор проверяет внимательнее. */
export const overLimit = (item: Pick<QueueItem, 'receipt_amount' | 'check_limit'>) =>
  (item.receipt_amount ?? 0) > item.check_limit

/** Балл в процентах, округлённый; null — балла нет. */
export function percentOf(item: { score_points: number | null; score_max: number | null }) {
  if (item.score_points === null || !item.score_max) return null
  // Штрафы могут увести сумму ниже нуля: процент не меньше 0 и не больше 100 (раздел 4).
  return Math.min(100, Math.max(0, Math.round((item.score_points / item.score_max) * 100)))
}

/** Сдан снова после возврата. */
export const resubmitted = (
  item: Pick<QueueItem, 'status' | 'returns'> & { admin_returned?: boolean },
) => item.status === 'curator_review' && item.returns > 0 && !item.admin_returned

export interface ReviewReport {
  id: string
  questionnaire_version_id: string
  waiter_name: string | null
  visit_started_at: string | null
  visit_ended_at: string | null
  guests: number | null
  review: string | null
  receipt_amount: number | null
  receipt_path: string | null
  score_points: number | null
  score_max: number | null
  score_details: {
    byCategory?: Record<string, { points: number; max: number; percent: number | null }>
  } | null
  submitted_at: string | null
  /** Отметки времени визита (#43). */
  time_marks?: TimeMarks
}

export interface ReportReturn {
  id: string
  comment: string
  question_ids: string[]
  answers: Record<string, Answer>
  photo_ids: string[]
  returned_by: string | null
  created_at: string
}

export interface HistoryEntry {
  created_at: string
  actor_name: string | null
  from_value: string | null
  to_value: string | null
  comment: string | null
}

export interface Review {
  task: QueueItem
  report: ReviewReport
  sections: FullSection[]
  categories: CategoryRef[]
  answers: AnswerMap
  photos: PhotoRef[]
  requirements: Requirement[]
  /** Последний возврат на доработку или null. */
  lastReturn: ReportReturn | null
  history: HistoryEntry[]
}

export type ReviewError = 'not_found' | 'forbidden' | 'network' | 'server'

type Result<T> = { data: T; error: null } | { data: null; error: ReviewError }

function reviewError(error: { code?: string; message?: string }): ReviewError {
  const kind = assignmentError(error)
  return kind === 'forbidden' || kind === 'not_found' || kind === 'network' ? kind : 'server'
}

export async function loadQueue(): Promise<Result<QueueItem[]>> {
  const { data, error } = await getSupabase().rpc('review_queue', {})
  if (error) return { data: null, error: reviewError(error) }
  return { data: (data ?? []) as QueueItem[], error: null }
}

/** Всё для экрана проверки: задание, отчёт, опросник, ответы, фото, возврат, история. */
export async function loadReview(taskId: string): Promise<Result<Review>> {
  const db = getSupabase()
  const [queue, report] = await Promise.all([
    db.rpc('review_queue', { task: taskId }),
    db
      .from('reports')
      .select(
        'id, questionnaire_version_id, waiter_name, visit_started_at, visit_ended_at, guests, review, receipt_amount, receipt_path, score_points, score_max, score_details, submitted_at, time_marks',
      )
      .eq('assignment_id', taskId)
      .maybeSingle(),
  ])
  if (queue.error) return { data: null, error: reviewError(queue.error) }
  if (report.error) return { data: null, error: reviewError(report.error) }
  const task = ((queue.data ?? []) as QueueItem[])[0]
  if (!task || !report.data) return { data: null, error: 'not_found' }
  const row = {
    ...report.data,
    time_marks: toTimeMarks(report.data.time_marks),
  } as ReviewReport
  const [content, categories, answers, photos, requirements, returns, history] = await Promise.all([
    loadVersionContent(row.questionnaire_version_id),
    db.from('categories').select('id, code, name'),
    db
      .from('answers')
      .select('question_id, option_id, not_applicable, note')
      .eq('report_id', row.id),
    db
      .from('photos')
      .select('id, question_id, storage_path')
      .eq('report_id', row.id)
      .order('created_at'),
    db
      .from('assignment_requirements')
      .select('id, text, position, is_done')
      .eq('assignment_id', taskId)
      .order('position'),
    db
      .from('report_returns')
      .select('id, comment, question_ids, answers, photo_ids, returned_by, created_at')
      .eq('report_id', row.id)
      .order('created_at', { ascending: false })
      .limit(1),
    db.rpc('assignment_history', { task: taskId }),
  ])
  if (content.error)
    return { data: null, error: content.error === 'network' ? 'network' : 'server' }
  for (const result of [categories, answers, photos, requirements, returns, history])
    if (result.error) return { data: null, error: reviewError(result.error) }
  return {
    data: {
      task,
      report: row,
      sections: content.data,
      categories: (categories.data ?? []) as CategoryRef[],
      answers: Object.fromEntries(
        (answers.data ?? []).map((a) => [
          a.question_id,
          { option_id: a.option_id, not_applicable: a.not_applicable, note: a.note },
        ]),
      ),
      photos: (photos.data ?? []) as PhotoRef[],
      requirements: (requirements.data ?? []) as Requirement[],
      lastReturn: ((returns.data ?? [])[0] as ReportReturn | undefined) ?? null,
      history: (history.data ?? []) as HistoryEntry[],
    },
    error: null,
  }
}

/** Последний возврат отчёта агента (экран «Нужно поправить»). */
export async function loadLastReturn(taskId: string): Promise<Result<ReportReturn | null>> {
  const db = getSupabase()
  const report = await db.from('reports').select('id').eq('assignment_id', taskId).maybeSingle()
  if (report.error) return { data: null, error: reviewError(report.error) }
  if (!report.data) return { data: null, error: null }
  const { data, error } = await db
    .from('report_returns')
    .select('id, comment, question_ids, answers, photo_ids, returned_by, created_at')
    .eq('report_id', report.data.id)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) return { data: null, error: reviewError(error) }
  return { data: ((data ?? [])[0] as ReportReturn | undefined) ?? null, error: null }
}

export const approveReport = (taskId: string, request: string, role: ReviewRole = 'curator') =>
  changeAssignment(taskId, role === 'admin' ? 'admin_approve' : 'curator_approve', { request })

/** Админ возвращает отчёт куратору с комментарием (#25). */
export const returnToCurator = (taskId: string, comment: string, request: string) =>
  changeAssignment(taskId, 'admin_return', { comment, request })

export async function returnReport(
  taskId: string,
  comment: string,
  questions: string[],
  request: string,
): Promise<{ status: AssignmentStatus; error: null } | { status: null; error: AssignmentError }> {
  const { data, error } = await getSupabase().rpc('return_report', {
    assignment: taskId,
    comment,
    questions,
    request,
  })
  if (error) return { status: null, error: assignmentError(error) }
  return { status: data as AssignmentStatus, error: null }
}

// ─── Ответы на экране проверки ────────────────────────────────────────────────

/** Набранный балл и максимум ответа; null — нет ответа или «Неприменимо». */
export function answerPoints(question: FullQuestion, answer: Answer | undefined) {
  if (!answer?.option_id) return null
  const option = question.question_options.find((o) => o.id === answer.option_id)
  if (!option) return null
  const max = Math.max(0, ...question.question_options.map((o) => o.points))
  return { option, points: option.points, max }
}

/** Низкий ответ: не полный балл (или штраф). Его куратор смотрит в первую очередь. */
export function isLow(question: FullQuestion, answer: Answer | undefined): boolean {
  const result = answerPoints(question, answer)
  return !!result && result.points < result.max
}

const sameAnswer = (a: Answer | undefined, b: Answer | undefined) =>
  (a?.option_id ?? null) === (b?.option_id ?? null) &&
  !!a?.not_applicable === !!b?.not_applicable &&
  (a?.note?.trim() || null) === (b?.note?.trim() || null)

/** Вопросы, изменённые после возврата: другой ответ, примечание или фото. */
export function changedSince(
  back: ReportReturn | null,
  answers: AnswerMap,
  photos: readonly PhotoRef[],
): Set<string> {
  const changed = new Set<string>()
  if (!back) return changed
  const ids = new Set([...Object.keys(answers), ...Object.keys(back.answers)])
  for (const id of ids) if (!sameAnswer(answers[id], back.answers[id])) changed.add(id)
  // Новые фото. Удалённое фото снимок не связывает с вопросом, его здесь не видно.
  const before = new Set(back.photo_ids)
  for (const photo of photos)
    if (!before.has(photo.id) && photo.question_id) changed.add(photo.question_id)
  return changed
}
