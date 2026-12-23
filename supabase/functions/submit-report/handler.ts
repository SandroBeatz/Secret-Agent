// Обработчик функции submit-report (#23). Клиент базы передаётся снаружи: так его можно
// подменить в тестах (handler.test.ts).
//
// POST { assignment, request }: агент отправляет отчёт куратору. Сервер заново проверяет
// полноту (тот же модуль src/lib/reportCheck.ts, что и экран), считает балл модулем
// src/lib/scoring.ts и вызывает submit_report: смена статуса и балл в одной транзакции.
//
// Ответ: { status } или { error: '<код>', missing? }. Тексты для людей — в src/i18n/ru.ts.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { scoreReport, type ScoreAnswer, type ScoreQuestion } from '../../../src/lib/scoring.ts'
import {
  isComplete,
  missingParts,
  type CheckAnswer,
  type CheckQuestion,
  type CheckReport,
} from '../../../src/lib/reportCheck.ts'

/** Клиент с ключом service_role. В тестах — подделка с теми же методами. */
export type Admin = Pick<SupabaseClient, 'rpc' | 'from' | 'auth'>

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  reply(status, { error, ...extra })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface QuestionRow {
  id: string
  section_id: string
  category_id: string
  not_applicable: ScoreQuestion['notApplicable']
  show_if_question_id: string | null
  show_if_option_ids: string[] | null
  photo: CheckQuestion['photo']
  note_required_below: number | null
  question_options: { id: string; points: number }[]
}

type ReportRow = CheckReport & { id: string; questionnaire_version_id: string }

/** Ошибка базы → ответ. Коды переходов приходят в hint от change_assignment. */
function dbFailure(error: { code?: string; hint?: string }) {
  if (error.code === '42501') return fail(403, 'forbidden')
  if (error.code === 'P0002') return fail(404, 'not_found')
  if (error.hint === 'deadline_passed' || error.hint === 'invalid_transition')
    return fail(409, error.hint)
  return fail(500, 'server')
}

export function createHandler(admin: Admin) {
  async function caller(request: Request): Promise<string | null> {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return null
    const { data } = await admin.auth.getUser(token)
    return data.user?.id ?? null
  }

  async function submit(me: string, assignment: string, requestId: string) {
    const task = await admin
      .from('assignments')
      .select('id, agent_id, status')
      .eq('id', assignment)
      .maybeSingle()
    if (task.error) return dbFailure(task.error)
    if (!task.data) return fail(404, 'not_found')
    if (task.data.agent_id !== me) return fail(403, 'forbidden')

    const report = await admin
      .from('reports')
      .select(
        'id, questionnaire_version_id, waiter_name, visit_started_at, visit_ended_at, guests, review, receipt_amount, receipt_path',
      )
      .eq('assignment_id', assignment)
      .maybeSingle()
    if (report.error) return dbFailure(report.error)
    if (!report.data) return fail(409, 'invalid_transition')
    const row = report.data as ReportRow

    const [questions, answers, photos] = await Promise.all([
      admin
        .from('questions')
        .select(
          'id, section_id, category_id, not_applicable, show_if_question_id, show_if_option_ids, photo, note_required_below, question_options (id, points)',
        )
        .eq('version_id', row.questionnaire_version_id),
      admin
        .from('answers')
        .select('question_id, option_id, not_applicable, note')
        .eq('report_id', row.id),
      admin.from('photos').select('question_id').eq('report_id', row.id),
    ])
    for (const result of [questions, answers, photos])
      if (result.error) return dbFailure(result.error)

    const list = (questions.data ?? []) as QuestionRow[]
    const answerMap: Record<string, CheckAnswer> = {}
    const scoreAnswers: Record<string, ScoreAnswer> = {}
    for (const a of (answers.data ?? []) as (CheckAnswer & { question_id: string })[]) {
      answerMap[a.question_id] = a
      if (a.option_id) scoreAnswers[a.question_id] = { optionId: a.option_id }
      else if (a.not_applicable) scoreAnswers[a.question_id] = { notApplicable: true }
    }
    const result = scoreReport(
      list.map((q) => ({
        id: q.id,
        sectionId: q.section_id,
        categoryId: q.category_id,
        notApplicable: q.not_applicable,
        options: q.question_options,
        showIf: q.show_if_option_ids
          ? { questionId: q.show_if_question_id ?? '', optionIds: q.show_if_option_ids }
          : undefined,
      })),
      scoreAnswers,
    )
    const withPhotos = new Set(
      ((photos.data ?? []) as { question_id: string | null }[])
        .map((p) => p.question_id)
        .filter((id): id is string => !!id),
    )
    const missing = missingParts({
      questions: list.map((q) => ({
        id: q.id,
        photo: q.photo,
        note_required_below: q.note_required_below,
        options: q.question_options,
      })),
      answers: answerMap,
      hidden: result.hidden,
      unanswered: result.unanswered,
      withPhotos,
      report: row,
    })
    if (!isComplete(missing)) return fail(422, 'incomplete', { missing })

    const submitted = await admin.rpc('submit_report', {
      assignment,
      actor: me,
      request: requestId,
      points: result.total.points,
      maximum: result.total.max,
      details: { byCategory: result.byCategory, bySection: result.bySection },
    })
    if (submitted.error) return dbFailure(submitted.error)
    return reply(200, { status: submitted.data })
  }

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
    if (request.method !== 'POST') return fail(405, 'method_not_allowed')
    let body: Record<string, unknown>
    try {
      body = await request.json()
    } catch {
      return fail(400, 'bad_request')
    }
    const assignment = typeof body.assignment === 'string' ? body.assignment : ''
    const requestId = typeof body.request === 'string' ? body.request : ''
    if (!UUID.test(assignment) || !UUID.test(requestId)) return fail(400, 'bad_request')
    try {
      const me = await caller(request)
      if (!me) return fail(401, 'unauthorized')
      return await submit(me, assignment, requestId)
    } catch (error) {
      console.error(error)
      return fail(500, 'server')
    }
  }
}
