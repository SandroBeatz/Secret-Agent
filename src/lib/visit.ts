import { loadAgentTask, type AgentTask } from './agentTasks'
import type { AssignmentError } from './assignments'
import type { VisitRow } from './offline'
import type { PhotoRef } from './photos'
import { bishkekDay } from './format'
import {
  loadVersionContent,
  toScoreQuestion,
  type CategoryRef,
  type FullQuestion,
  type FullSection,
} from './questionnaires'
import { scoreReport, type ScoreAnswer, type ScoreQuestion, type ScoreResult } from './scoring'
import { getSupabase } from './supabase'
import { toTimeMarks, type TimeMarks } from './timeMarks'

// Заполнение опросника агентом (#20): начало визита, разделы, ответы с автосохранением.
// Права проверяет база: писать отчёт может только агент задания, пока оно принято,
// в работе или на доработке (agent_can_edit).

export interface VisitReport {
  id: string
  waiter_name: string | null
  visit_started_at: string | null
  visit_ended_at: string | null
  guests: number | null
  /** Чек и отзыв (#23). В старом кеше полей нет. */
  review?: string | null
  receipt_amount?: number | null
  receipt_path?: string | null
  /** Отметки времени во время визита (#43). В старом кеше поля нет. */
  time_marks?: TimeMarks
}

/** Требование к визиту: агент отмечает выполнение перед отправкой (#23). */
export interface Requirement {
  id: string
  text: string
  position: number
  is_done: boolean
}

export interface Answer {
  option_id: string | null
  not_applicable: boolean
  note: string | null
}

export type AnswerMap = Record<string, Answer>

export interface Visit {
  task: AgentTask
  report: VisitReport | null
  sections: FullSection[]
  categories: CategoryRef[]
  answers: AnswerMap
  /** Фото, уже загруженные на сервер (#22). В старом кеше поля нет. */
  photos?: PhotoRef[]
  /** Требования к визиту (#23). В старом кеше поля нет. */
  requirements?: Requirement[]
  /** Последний возврат на доработку (#24): что отметил куратор. */
  returned?: VisitReturn | null
}

export interface VisitReturn {
  comment: string
  question_ids: string[]
  created_at: string
}

export type VisitError = 'not_found' | 'forbidden' | 'network' | 'server' | AssignmentError

interface DbError {
  code?: string
  message?: string
}

export function visitError(error: DbError): VisitError {
  if (error.code === '42501') return 'forbidden'
  if (!error.code && /fetch|network|load failed/i.test(error.message ?? '')) return 'network'
  return 'server'
}

type Result<T> = { data: T; error: null } | { data: null; error: VisitError }

/** Задание, отчёт, опросник, категории и ответы — всё для экранов визита. */
export async function loadVisit(taskId: string): Promise<Result<Visit>> {
  const task = await loadAgentTask(taskId)
  if (task.error) return { data: null, error: task.error }
  if (!task.data) return { data: null, error: 'not_found' }
  const db = getSupabase()
  const [report, content, categories, requirements] = await Promise.all([
    db
      .from('reports')
      .select(
        'id, waiter_name, visit_started_at, visit_ended_at, guests, review, receipt_amount, receipt_path, time_marks',
      )
      .eq('assignment_id', taskId)
      .maybeSingle(),
    loadVersionContent(task.data.questionnaire_version_id),
    db.from('categories').select('id, code, name'),
    db
      .from('assignment_requirements')
      .select('id, text, position, is_done')
      .eq('assignment_id', taskId)
      .order('position'),
  ])
  if (report.error) return { data: null, error: visitError(report.error) }
  if (content.error)
    return { data: null, error: content.error === 'network' ? 'network' : 'server' }
  if (categories.error) return { data: null, error: visitError(categories.error) }
  if (requirements.error) return { data: null, error: visitError(requirements.error) }
  let answers: AnswerMap = {}
  let photos: PhotoRef[] = []
  let returned: VisitReturn | null = null
  if (report.data) {
    const [rows, files, back] = await Promise.all([
      db
        .from('answers')
        .select('question_id, option_id, not_applicable, note')
        .eq('report_id', report.data.id),
      db
        .from('photos')
        .select('id, question_id, storage_path')
        .eq('report_id', report.data.id)
        .order('created_at'),
      db
        .from('report_returns')
        .select('comment, question_ids, created_at')
        .eq('report_id', report.data.id)
        .order('created_at', { ascending: false })
        .limit(1),
    ])
    if (rows.error) return { data: null, error: visitError(rows.error) }
    if (files.error) return { data: null, error: visitError(files.error) }
    if (back.error) return { data: null, error: visitError(back.error) }
    returned = back.data?.[0] ?? null
    photos = files.data ?? []
    answers = Object.fromEntries(
      (rows.data ?? []).map((r) => [
        r.question_id,
        { option_id: r.option_id, not_applicable: r.not_applicable, note: r.note },
      ]),
    )
  }
  return {
    data: {
      task: task.data,
      report: report.data && { ...report.data, time_marks: toTimeMarks(report.data.time_marks) },
      sections: content.data,
      categories: (categories.data ?? []) as CategoryRef[],
      answers,
      photos,
      requirements: requirements.data ?? [],
      returned,
    },
    error: null,
  }
}

export interface VisitForm {
  waiterName: string
  /** «13:05» по Бишкеку. */
  startedAt: string
  endedAt: string
  guests: number | null
}

export type VisitFormProblem = 'time_order'

/** Время «13:05» сегодняшнего (или указанного) дня по Бишкеку. */
export function bishkekTime(day: string, time: string): string | null {
  if (!/^\d{2}:\d{2}$/.test(time)) return null
  return new Date(`${day}T${time}:00+06:00`).toISOString()
}

/** «13:05» из момента, по Бишкеку. */
export function timeOf(value: string | null): string {
  if (!value) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bishkek',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value))
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** Длительность визита в минутах. Уход раньше прихода — визит через полночь. */
export function visitMinutes(startedAt: string, endedAt: string): number {
  const length = minutes(endedAt) - minutes(startedAt)
  return length >= 0 ? length : length + 24 * 60
}

/** Визит длиннее — скорее опечатка, чем ночь в заведении. */
export const MAX_VISIT_MINUTES = 8 * 60

export function checkVisitForm(form: VisitForm): VisitFormProblem | null {
  if (
    form.startedAt &&
    form.endedAt &&
    visitMinutes(form.startedAt, form.endedAt) > MAX_VISIT_MINUTES
  )
    return 'time_order'
  return null
}

/** Насколько время прихода может опережать часы: заполнили заранее или часы отстают. */
const AHEAD_MINUTES = 3 * 60

/**
 * День визита по Бишкеку. У начатого отчёта — день прихода. У нового — сегодня, а если
 * приход больше чем на 3 часа позже текущего времени (вечерний визит вносят после
 * полуночи) — вчера.
 */
export function visitDay(startedAt: string, existing: string | null, now: Date): string {
  if (existing) return bishkekDay(existing)
  const today = bishkekDay(now)
  if (!startedAt || minutes(startedAt) - minutes(timeOf(now.toISOString())) <= AHEAD_MINUTES)
    return today
  const yesterday = new Date(`${today}T12:00:00+06:00`)
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  return bishkekDay(yesterday)
}

/** Приход и уход как моменты: уход раньше прихода переносится на следующий день. */
export function visitTimes(day: string, startedAt: string, endedAt: string) {
  const started = startedAt ? bishkekTime(day, startedAt) : null
  let ended = endedAt ? bishkekTime(day, endedAt) : null
  if (started && ended && endedAt < startedAt)
    ended = new Date(new Date(ended).getTime() + 24 * 60 * 60 * 1000).toISOString()
  return { started, ended }
}

/** Начало визита в виде строки отчёта. День считается сейчас, а отправка может быть позже. */
export function visitRow(
  report: VisitReport | null,
  form: VisitForm,
  now: Date = new Date(),
): VisitRow {
  const day = visitDay(form.startedAt, report?.visit_started_at ?? null, now)
  const times = visitTimes(day, form.startedAt, form.endedAt)
  return {
    waiter_name: form.waiterName.trim() || null,
    visit_started_at: times.started,
    visit_ended_at: times.ended,
    guests: form.guests,
  }
}

/** Сохранить ответ на вопрос. Пустой ответ (без варианта, «Неприменимо» и примечания) удаляется. */
export async function saveAnswer(
  reportId: string,
  questionId: string,
  answer: Answer,
): Promise<VisitError | null> {
  const db = getSupabase()
  const note = answer.note?.trim() ? answer.note : null
  if (!answer.option_id && !answer.not_applicable && !note) {
    const { error } = await db
      .from('answers')
      .delete()
      .eq('report_id', reportId)
      .eq('question_id', questionId)
    return error ? visitError(error) : null
  }
  const { error } = await db.from('answers').upsert(
    {
      report_id: reportId,
      question_id: questionId,
      option_id: answer.option_id,
      not_applicable: answer.not_applicable,
      note,
    },
    { onConflict: 'report_id,question_id' },
  )
  return error ? visitError(error) : null
}

// ─── Расчёты для экранов ──────────────────────────────────────────────────────

export function scoreQuestions(sections: readonly FullSection[]): ScoreQuestion[] {
  return sections.flatMap((s) => s.questions.map(toScoreQuestion))
}

export function scoreAnswers(answers: AnswerMap): Record<string, ScoreAnswer> {
  const result: Record<string, ScoreAnswer> = {}
  for (const [id, a] of Object.entries(answers)) {
    if (a.option_id) result[id] = { optionId: a.option_id }
    else if (a.not_applicable) result[id] = { notApplicable: true }
  }
  return result
}

export function score(sections: readonly FullSection[], answers: AnswerMap): ScoreResult {
  return scoreReport(scoreQuestions(sections), scoreAnswers(answers))
}

/** Вопросу нужно примечание: выбран вариант ниже порога, а примечания нет. */
export function needsNote(question: FullQuestion, answer: Answer | undefined): boolean {
  if (question.note_required_below === null || !answer?.option_id) return false
  const option = question.question_options.find((o) => o.id === answer.option_id)
  return !!option && option.points < question.note_required_below && !answer.note?.trim()
}

/** Низкий балл: выбран вариант ниже максимального для вопроса. «Неприменимо» и пусто — нет. */
export function lowScore(question: FullQuestion, answer: Answer | undefined): boolean {
  if (!answer?.option_id || answer.not_applicable) return false
  const option = question.question_options.find((o) => o.id === answer.option_id)
  if (!option) return false
  return option.points < Math.max(0, ...question.question_options.map((o) => o.points))
}

/** Вопросу нужно фото: «Всегда» или «При низком балле», когда балл уже низкий. */
export function photoDue(question: FullQuestion, answer: Answer | undefined): boolean {
  return (
    question.photo === 'required' || (question.photo === 'low_score' && lowScore(question, answer))
  )
}

/**
 * Видимые вопросы, которым нужно фото: напоминание на шаге «Чек и отзыв».
 * Фото к вопросу не привязывается и отправку не задерживает.
 */
export function photoReminders(
  sections: readonly FullSection[],
  answers: AnswerMap,
): FullQuestion[] {
  const hidden = new Set(score(sections, answers).hidden)
  return sections
    .flatMap((s) => s.questions)
    .filter((q) => !hidden.has(q.id) && photoDue(q, answers[q.id]))
}

export interface SectionProgress {
  /** Видимые вопросы раздела. */
  total: number
  answered: number
  /** Видимые вопросы без ответа и без нужного примечания. */
  unanswered: string[]
  notes: string[]
}

/** Прогресс по разделам и в целом: считаются только видимые вопросы. */
export function progress(sections: readonly FullSection[], answers: AnswerMap) {
  const result = score(sections, answers)
  const hidden = new Set(result.hidden)
  const unanswered = new Set(result.unanswered)
  const bySection = new Map<string, SectionProgress>()
  for (const section of sections) {
    const shown = section.questions.filter((q) => !hidden.has(q.id))
    bySection.set(section.id, {
      total: shown.length,
      answered: shown.filter((q) => !unanswered.has(q.id)).length,
      unanswered: shown.filter((q) => unanswered.has(q.id)).map((q) => q.id),
      notes: shown.filter((q) => needsNote(q, answers[q.id])).map((q) => q.id),
    })
  }
  const all = [...bySection.values()]
  return {
    result,
    bySection,
    total: all.reduce((sum, s) => sum + s.total, 0),
    answered: all.reduce((sum, s) => sum + s.answered, 0),
  }
}

/** Раздел, с которого продолжить: последний открытый, если в нём есть что заполнить, иначе первый незаполненный. */
export function continueSection(
  sections: readonly FullSection[],
  bySection: ReadonlyMap<string, SectionProgress>,
  last: string | null,
): FullSection | null {
  const open = (s: FullSection) => {
    const p = bySection.get(s.id)
    return !!p && (p.unanswered.length > 0 || p.notes.length > 0)
  }
  const remembered = sections.find((s) => s.id === last)
  if (remembered && open(remembered)) return remembered
  return sections.find(open) ?? null
}

const LAST_KEY = 'visit-last-section:'

/** Где агент остановился: раздел запоминается на телефоне, чтобы вернуться на то же место. */
export function rememberSection(taskId: string, sectionId: string) {
  try {
    localStorage.setItem(LAST_KEY + taskId, sectionId)
  } catch {
    // Хранилище недоступно (приватный режим): просто не запоминаем.
  }
}

export function lastSection(taskId: string): string | null {
  try {
    return localStorage.getItem(LAST_KEY + taskId)
  } catch {
    return null
  }
}
