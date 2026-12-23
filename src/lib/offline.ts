import { useSyncExternalStore } from 'react'
import type { AgentTask } from './agentTasks'
import { changeAssignment } from './assignments'
import { getSupabase } from './supabase'
import {
  saveAnswer,
  type Answer,
  type AnswerMap,
  type Visit,
  type VisitError,
  type VisitReport,
} from './visit'

// Работа агента без интернета (#21).
//
// На телефоне хранятся: список заданий, по каждому заданию в работе — опросник с отчётом
// и ответами, и черновик — то, что ещё не ушло на сервер. Черновик лежит в localStorage:
// он переживает закрытие приложения и его обновление. Отправка идёт по очереди, по
// заданию за раз, сама — когда появилась сеть, после каждого изменения и раз в полминуты.
//
// Если черновик меняли на двух устройствах, по каждому вопросу побеждает ответ,
// отправленный последним. Ответы, которых в черновике нет, берутся с сервера.

/** Данные начала визита, готовые к записи в отчёт. */
export interface VisitRow {
  waiter_name: string | null
  visit_started_at: string | null
  visit_ended_at: string | null
  guests: number | null
}

export interface Draft {
  /** Начало визита: перевести задание «в работу» (если было «принято») и записать отчёт. */
  visit?: { row: VisitRow; start: boolean; request: string; at: number }
  /** Ответы по вопросам, которые ещё не на сервере. */
  answers: Record<string, { answer: Answer; at: number }>
  /** Сервер отказал (задание сдано, отменено, нет прав): сами больше не повторяем. */
  rejected?: VisitError
}

export type SyncState = 'idle' | 'local' | 'sending' | 'saved' | 'rejected'

// ─── Хранилище ────────────────────────────────────────────────────────────────

const PREFIX = 'offline:'
let user: string | null = null

/** Чьи данные читать и писать. Ставит вход: у каждого агента свой черновик. */
export function setOfflineUser(id: string | null) {
  user = id
  notify()
}

function key(...parts: string[]) {
  return `${PREFIX}${user}:${parts.join(':')}`
}

function read<T>(name: string): T | null {
  if (!user) return null
  try {
    const raw = localStorage.getItem(name)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function write(name: string, value: unknown) {
  if (!user) return
  try {
    if (value === null) localStorage.removeItem(name)
    else localStorage.setItem(name, JSON.stringify(value))
  } catch {
    // Место кончилось или хранилище закрыто: работаем как без офлайна.
  }
}

export function cachedTasks(): AgentTask[] | null {
  return read<AgentTask[]>(key('tasks'))
}

export function cacheTasks(tasks: AgentTask[]) {
  write(key('tasks'), tasks)
}

/** Опросник, отчёт и ответы задания, какими их последний раз отдал сервер. */
export function cachedVisit(taskId: string): Visit | null {
  return read<Visit>(key('visit', taskId))
}

export function cacheVisit(visit: Visit) {
  write(key('visit', visit.task.id), visit)
}

export function draftOf(taskId: string): Draft {
  return read<Draft>(key('draft', taskId)) ?? { answers: {} }
}

function saveDraft(taskId: string, draft: Draft) {
  const empty = !draft.visit && Object.keys(draft.answers).length === 0
  write(key('draft', taskId), empty ? null : draft)
  notify()
}

/** Задания, у которых что-то не ушло на сервер. */
export function pendingTasks(): string[] {
  if (!user) return []
  const prefix = key('draft', '')
  const result: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i)
    if (name?.startsWith(prefix)) result.push(name.slice(prefix.length))
  }
  return result
}

/** Сколько изменений не ушло: ответы и начала визитов. */
export function pendingCount(): number {
  return pendingTasks().reduce((sum, id) => {
    const draft = draftOf(id)
    return sum + Object.keys(draft.answers).length + (draft.visit ? 1 : 0)
  }, 0)
}

/** Забыть всё офлайн-хранилище этого агента (после выхода). */
export function clearOffline() {
  if (!user) return
  const prefix = `${PREFIX}${user}:`
  const names: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i)
    if (name?.startsWith(prefix)) names.push(name)
  }
  names.forEach((name) => localStorage.removeItem(name))
  notify()
}

// ─── Черновик поверх сервера ──────────────────────────────────────────────────

/** Визит, каким его видит агент: данные сервера (или кеша) и поверх — неотправленное. */
export function withDraft(visit: Visit): Visit {
  const draft = draftOf(visit.task.id)
  const answers: AnswerMap = { ...visit.answers }
  for (const [id, entry] of Object.entries(draft.answers)) answers[id] = entry.answer
  let { report, task } = visit
  if (draft.visit) {
    report = { id: report?.id ?? '', ...draft.visit.row }
    if (draft.visit.start && task.status === 'accepted')
      task = { ...task, status: 'in_progress' as const }
  }
  return { ...visit, task, report, answers }
}

/** Задания с учётом неотправленного: начатый без сети визит уже «в работе». */
export function tasksWithDrafts(tasks: AgentTask[]): AgentTask[] {
  return tasks.map((task) =>
    task.status === 'accepted' && draftOf(task.id).visit?.start
      ? { ...task, status: 'in_progress' as const }
      : task,
  )
}

let lastStamp = 0

/** Метка изменения: растёт строго, даже если два изменения пришлись на одну миллисекунду. */
function stamp() {
  lastStamp = Math.max(Date.now(), lastStamp + 1)
  return lastStamp
}

/** Записать начало визита в черновик и отправить, когда получится. */
export function queueVisit(visit: Visit, row: VisitRow) {
  const draft = draftOf(visit.task.id)
  draft.visit = {
    row,
    // Переход «в работу» нужен, только пока задание принято и его ещё не начинали.
    start: draft.visit?.start ?? visit.task.status === 'accepted',
    request: draft.visit?.request ?? crypto.randomUUID(),
    at: stamp(),
  }
  delete draft.rejected
  saveDraft(visit.task.id, draft)
  void sync(visit.task.id)
}

/** Записать ответ в черновик и отправить, когда получится. */
export function queueAnswer(taskId: string, questionId: string, answer: Answer) {
  const draft = draftOf(taskId)
  draft.answers[questionId] = { answer, at: stamp() }
  delete draft.rejected
  saveDraft(taskId, draft)
  void sync(taskId)
}

// ─── Отправка ─────────────────────────────────────────────────────────────────

const running = new Map<string, Promise<void>>()
const saved = new Set<string>()

/** Телефон сам сообщает, что сети нет (авиарежим, нет покрытия). */
export function isOffline() {
  return typeof navigator !== 'undefined' && !navigator.onLine
}

function isNetwork(error: { code?: string; message?: string }) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  return !error.code && /fetch|network|load failed/i.test(error.message ?? '')
}

function rejection(error: { code?: string; message?: string }): VisitError {
  return error.code === '42501' ? 'forbidden' : 'server'
}

/** Отправить черновик задания. Повторный вызов во время отправки дождётся её и запустит новую. */
export function sync(taskId: string): Promise<void> {
  const previous = running.get(taskId) ?? Promise.resolve()
  const next = previous.then(() => send(taskId)).catch(() => undefined)
  running.set(taskId, next)
  notify()
  void next.finally(() => {
    if (running.get(taskId) === next) running.delete(taskId)
    notify()
  })
  return next
}

async function send(taskId: string) {
  let draft = draftOf(taskId)
  if (draft.rejected || (!draft.visit && Object.keys(draft.answers).length === 0)) return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  const db = getSupabase()
  let reportId = cachedVisit(taskId)?.report?.id || null

  if (draft.visit) {
    const pending = draft.visit
    if (pending.start) {
      const started = await changeAssignment(taskId, 'start', { request: pending.request })
      if (started.error === 'network') return
      // Задание уже «в работе» (начали на другом устройстве) — это не ошибка.
      if (started.error && started.error !== 'invalid_transition')
        return reject(taskId, started.error === 'forbidden' ? 'forbidden' : started.error)
    }
    const { data, error } = await db
      .from('reports')
      .upsert({ assignment_id: taskId, ...pending.row }, { onConflict: 'assignment_id' })
      .select('id')
      .single()
    if (error) return isNetwork(error) ? undefined : reject(taskId, rejection(error))
    reportId = data.id
    rememberReport(taskId, data.id, pending.row)
    draft = draftOf(taskId)
    // Пока шла запись, начало визита могли поправить: тогда отправим ещё раз.
    if (draft.visit?.at === pending.at) delete draft.visit
    else if (draft.visit) draft.visit.start = false
    saveDraft(taskId, draft)
  }

  if (!reportId) {
    const { data, error } = await db
      .from('reports')
      .select('id')
      .eq('assignment_id', taskId)
      .maybeSingle()
    if (error) return isNetwork(error) ? undefined : reject(taskId, rejection(error))
    // Отчёта нет: ответы ждут начала визита.
    if (!data) return
    reportId = data.id
  }

  for (const [questionId, entry] of Object.entries(draftOf(taskId).answers)) {
    const error = await saveAnswer(reportId, questionId, entry.answer)
    if (error === 'network') return
    if (error) return reject(taskId, error)
    draft = draftOf(taskId)
    if (draft.answers[questionId]?.at === entry.at) {
      delete draft.answers[questionId]
      rememberAnswer(taskId, questionId, entry.answer)
    }
    saveDraft(taskId, draft)
  }
  saved.add(taskId)
}

function reject(taskId: string, reason: VisitError) {
  const draft = draftOf(taskId)
  draft.rejected = reason
  saveDraft(taskId, draft)
}

/** Отправленное переносим в кеш: после обновления без сети оно не пропадёт. */
function rememberReport(taskId: string, id: string, row: VisitRow) {
  const visit = cachedVisit(taskId)
  if (!visit) return
  const report: VisitReport = { id, ...row }
  const task =
    visit.task.status === 'accepted'
      ? { ...visit.task, status: 'in_progress' as const }
      : visit.task
  cacheVisit({ ...visit, task, report })
}

function rememberAnswer(taskId: string, questionId: string, answer: Answer) {
  const visit = cachedVisit(taskId)
  if (!visit) return
  cacheVisit({ ...visit, answers: { ...visit.answers, [questionId]: answer } })
}

/** Отправить всё, что накопилось. */
export async function syncAll() {
  await Promise.all(pendingTasks().map((id) => sync(id)))
}

/** Снова пробовать отправить задание, от которого сервер отказался. */
export function retryRejected(taskId: string) {
  const draft = draftOf(taskId)
  delete draft.rejected
  saveDraft(taskId, draft)
  void sync(taskId)
}

let started = false

/** Отправка сама: при появлении сети, при возврате в приложение и раз в полминуты. */
export function startSync() {
  if (started || typeof window === 'undefined') return
  started = true
  window.addEventListener('online', () => void syncAll())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncAll()
  })
  setInterval(() => {
    if (pendingTasks().length > 0) void syncAll()
  }, 30_000)
  void syncAll()
}

// ─── Состояние для экранов ────────────────────────────────────────────────────

const listeners = new Set<() => void>()
let version = 0

function notify() {
  version += 1
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const online = () => notify()
  window.addEventListener('online', online)
  window.addEventListener('offline', online)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('online', online)
    window.removeEventListener('offline', online)
  }
}

/** Состояние отправки задания: на телефоне, отправляется, сохранено, отклонено. */
export function syncState(taskId: string): SyncState {
  const draft = draftOf(taskId)
  if (draft.rejected) return 'rejected'
  const pending = !!draft.visit || Object.keys(draft.answers).length > 0
  if (running.has(taskId) && pending && navigator.onLine) return 'sending'
  if (pending) return 'local'
  return saved.has(taskId) ? 'saved' : 'idle'
}

/** Перерисовать экран, когда меняется черновик, отправка или сеть. */
export function useOffline(): { online: boolean; version: number } {
  const current = useSyncExternalStore(subscribe, () => version)
  return { online: typeof navigator === 'undefined' || navigator.onLine, version: current }
}

/**
 * Положить на телефон опросники заданий, которые агент будет заполнять: принятые,
 * в работе и на доработке. Тогда их можно открыть в зале без сети, даже если до этого
 * агент их не открывал.
 */
export async function prefetchVisits(
  tasks: AgentTask[],
  load: (taskId: string) => Promise<{ data: Visit | null }>,
) {
  for (const task of tasks) {
    if (!['accepted', 'in_progress', 'returned'].includes(task.status)) continue
    // Не вышло — не беда: опросник закешируется, когда агент его откроет.
    const { data } = await load(task.id).catch(() => ({ data: null }))
    if (data) cacheVisit(data)
  }
}

/** Только для тестов. */
export function resetOfflineForTests() {
  running.clear()
  saved.clear()
  user = null
  listeners.clear()
}
