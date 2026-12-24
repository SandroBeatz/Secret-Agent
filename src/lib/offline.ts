import { useSyncExternalStore } from 'react'
import type { AgentTask } from './agentTasks'
import { changeAssignment } from './assignments'
import { getSupabase } from './supabase'
import type { TimeMarks } from './timeMarks'
import {
  allLocalPhotos,
  clearLocalPhotos,
  compressPhoto,
  deleteLocalPhoto,
  MAX_PHOTOS,
  photoPath,
  putLocalPhoto,
  type LocalPhoto,
  type PhotoProblem,
  type PhotoRef,
} from './photos'
import { type Answer, type AnswerMap, type Visit, type VisitError, type VisitReport } from './visit'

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
  /** Чек и отзыв (#23): только изменённые поля. */
  details?: { row: ReportDetails; at: number }
  /** Отметки «выполнено» по требованиям к визиту (#23). */
  requirements?: Record<string, { done: boolean; at: number }>
  /** Фото, уже загруженные на сервер, которые агент удалил (#22). */
  deletedPhotos?: PhotoRef[]
  /** Сервер отказал (задание сдано, отменено, нет прав): сами больше не повторяем. */
  rejected?: VisitError
}

/** Поля отчёта, которые агент заполняет на последнем шаге. */
export interface ReportDetails {
  review?: string | null
  receipt_amount?: number | null
  /** Отметки времени (#43): отправляются целым объектом, последняя правка побеждает. */
  time_marks?: TimeMarks
}

/** Ключ фото чека в очереди фото: у чека нет вопроса. */
export const RECEIPT = 'receipt'

export type SyncState = 'idle' | 'local' | 'sending' | 'saved' | 'rejected'

// ─── Хранилище ────────────────────────────────────────────────────────────────

const PREFIX = 'offline:'
let user: string | null = null

/** Чьи данные читать и писать. Ставит вход: у каждого агента свой черновик. */
export function setOfflineUser(id: string | null) {
  const changed = user !== id
  user = id
  if (changed) {
    local.clear()
    if (id) void loadLocal()
  }
  notify()
}

// ─── Фото на телефоне (#22) ───────────────────────────────────────────────────

/** Фото, ещё не ушедшие на сервер, по заданиям. Сами файлы — в IndexedDB. */
const local = new Map<string, LocalPhoto[]>()
/** Сколько фото задания отправлено в текущей отправке и сколько всего. */
const uploads = new Map<string, { done: number; total: number }>()

/** Стирание фото после выхода: новый вход ждёт его, иначе стёртое вернулось бы в очередь. */
let clearing: Promise<unknown> = Promise.resolve()

async function loadLocal() {
  const owner = user
  if (!owner) return
  await clearing
  if (user !== owner) return
  const list = await allLocalPhotos(owner).catch(() => [] as LocalPhoto[])
  if (user !== owner) return
  local.clear()
  for (const photo of list) {
    if (!local.has(photo.taskId)) local.set(photo.taskId, [])
    local.get(photo.taskId)!.push(photo)
  }
  for (const photos of local.values()) photos.sort((a, b) => a.createdAt - b.createdAt)
  notify()
  // Фото с прошлого запуска ждут сети: пробуем отправить.
  if (local.size > 0) void syncAll()
}

/** Фото задания на телефоне, ещё не отправленные. */
export function localPhotosOf(taskId: string): LocalPhoto[] {
  return local.get(taskId) ?? []
}

/** Фото задания на сервере, какими их знает телефон, без удалённых агентом. */
export function currentPhotos(taskId: string, fallback: PhotoRef[] = []): PhotoRef[] {
  const deleted = new Set(draftOf(taskId).deletedPhotos?.map((p) => p.id))
  const local = new Set(localPhotosOf(taskId).map((p) => p.id))
  return uniquePhotos(cachedVisit(taskId)?.photos ?? fallback).filter(
    (p) => !deleted.has(p.id) && !local.has(p.id),
  )
}

/** Сколько фото визита у отчёта: на сервере и на телефоне, без чека и удалённых. */
export function visitPhotoCount(taskId: string, fallback: PhotoRef[] = []): number {
  return (
    currentPhotos(taskId, fallback).length +
    localPhotosOf(taskId).filter((p) => p.questionId !== RECEIPT).length
  )
}

/** Прогресс загрузки фото задания: «отправлено 3 из 15». */
export function uploadProgress(taskId: string) {
  return uploads.get(taskId) ?? null
}

/**
 * Снять или выбрать фото визита (questionId null) или чека (RECEIPT): сжать, положить
 * на телефон, отправить, когда получится. Фото визита — не больше MAX_PHOTOS.
 */
export async function queuePhoto(
  taskId: string,
  questionId: string | null,
  file: Blob,
): Promise<PhotoProblem | null> {
  if (!user) return 'storage'
  if (questionId !== RECEIPT && visitPhotoCount(taskId) >= MAX_PHOTOS) return 'limit'
  let blob: Blob
  try {
    blob = await compressPhoto(file)
  } catch {
    return 'format'
  }
  const photo: LocalPhoto = {
    id: crypto.randomUUID(),
    user,
    taskId,
    questionId,
    blob,
    createdAt: stamp(),
  }
  try {
    await putLocalPhoto(photo)
  } catch {
    return 'storage'
  }
  // Новый чек заменяет ещё не отправленный прежний.
  const replaced =
    questionId === RECEIPT ? localPhotosOf(taskId).filter((p) => p.questionId === RECEIPT) : []
  for (const old of replaced) await deleteLocalPhoto(old.id).catch(() => undefined)
  local.set(taskId, [...localPhotosOf(taskId).filter((p) => !replaced.includes(p)), photo])
  notify()
  void sync(taskId)
  return null
}

/** Удалить фото: ещё не отправленное — с телефона, отправленное — с сервера при связи. */
export async function removePhoto(taskId: string, photoId: string) {
  const pending = localPhotosOf(taskId).find((p) => p.id === photoId)
  if (pending) {
    await deleteLocalPhoto(photoId).catch(() => undefined)
    local.set(
      taskId,
      localPhotosOf(taskId).filter((p) => p.id !== photoId),
    )
    notify()
    return
  }
  const visit = cachedVisit(taskId)
  const uploaded = visit?.photos?.find((p) => p.id === photoId)
  if (!uploaded) return
  const draft = draftOf(taskId)
  draft.deletedPhotos = [...(draft.deletedPhotos ?? []), uploaded]
  delete draft.rejected
  saveDraft(taskId, draft)
  void sync(taskId)
}

/** Сколько изменений в черновике ждёт сети. */
function draftSize(taskId: string, draft: Draft) {
  return (
    Object.keys(draft.answers).length +
    (draft.visit ? 1 : 0) +
    (draft.details ? 1 : 0) +
    Object.keys(draft.requirements ?? {}).length +
    photoCount(taskId, draft)
  )
}

function photoCount(taskId: string, draft: Draft) {
  return localPhotosOf(taskId).length + (draft.deletedPhotos?.length ?? 0)
}

function key(...parts: string[]) {
  return `${PREFIX}${user}:${parts.join(':')}`
}

/**
 * Что не поместилось в хранилище (место кончилось, хранилище закрыто): держим в памяти,
 * чтобы ответ всё равно ушёл на сервер, пока приложение открыто.
 */
const memory = new Map<string, string>()

function read<T>(name: string): T | null {
  if (!user) return null
  try {
    const raw = memory.get(name) ?? localStorage.getItem(name)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function write(name: string, value: unknown) {
  if (!user) return
  memory.delete(name)
  if (value === null) {
    try {
      localStorage.removeItem(name)
    } catch {
      // Хранилище закрыто: в памяти уже удалили.
    }
    return
  }
  const raw = JSON.stringify(value)
  try {
    localStorage.setItem(name, raw)
  } catch {
    memory.set(name, raw)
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
  const empty =
    !draft.visit &&
    !draft.details &&
    Object.keys(draft.answers).length === 0 &&
    Object.keys(draft.requirements ?? {}).length === 0 &&
    !draft.deletedPhotos?.length &&
    !draft.rejected
  write(key('draft', taskId), empty ? null : draft)
  notify()
}

/** Задания, у которых что-то не ушло на сервер. */
export function pendingTasks(): string[] {
  if (!user) return []
  const prefix = key('draft', '')
  const result = new Set<string>()
  for (const name of storedNames())
    if (name.startsWith(prefix)) result.add(name.slice(prefix.length))
  for (const [taskId, photos] of local) if (photos.length > 0) result.add(taskId)
  return [...result]
}

function storedNames(): string[] {
  const names = [...memory.keys()]
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i)
      if (name) names.push(name)
    }
  } catch {
    // Хранилище закрыто: есть только память.
  }
  return names
}

/** Сколько изменений ждёт сети: ответы и начала визитов, от которых сервер не отказался. */
export function pendingCount(): number {
  return pendingTasks().reduce((sum, id) => {
    const draft = draftOf(id)
    if (draft.rejected) return sum
    return sum + draftSize(id, draft)
  }, 0)
}

/** Задания, черновик которых сервер не принял: сами они не уйдут. */
export function rejectedTasks(): string[] {
  return pendingTasks().filter((id) => draftOf(id).rejected)
}

/** Сколько изменений не ушло вообще, включая отклонённые (для предупреждения при выходе). */
export function unsentCount(): number {
  return pendingTasks().reduce((sum, id) => {
    const draft = draftOf(id)
    return sum + draftSize(id, draft)
  }, 0)
}

/** Забыть всё офлайн-хранилище этого агента (после выхода). */
export function clearOffline() {
  if (!user) return
  const prefix = `${PREFIX}${user}:`
  for (const name of storedNames()) {
    if (!name.startsWith(prefix)) continue
    memory.delete(name)
    try {
      localStorage.removeItem(name)
    } catch {
      // Хранилище закрыто.
    }
  }
  clearing = clearLocalPhotos(user).catch(() => undefined)
  local.clear()
  overLimit.clear()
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
    // Остальные поля отчёта (чек, отзыв, отметки времени) остаются с сервера или из кеша.
    report = { ...report, id: report?.id ?? '', ...draft.visit.row }
    if (draft.visit.start && task.status === 'accepted')
      task = { ...task, status: 'in_progress' as const }
  }
  if (draft.details && report) report = { ...report, ...draft.details.row }
  const marks = draft.requirements ?? {}
  const requirements = visit.requirements?.map((r) =>
    marks[r.id] ? { ...r, is_done: marks[r.id]!.done } : r,
  )
  const deleted = new Set(draft.deletedPhotos?.map((p) => p.id))
  const photos = (visit.photos ?? []).filter((p) => !deleted.has(p.id))
  return { ...visit, task, report, answers, photos, requirements }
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

/** Отчёт отправлен (#23): задание у куратора и в сохранённом визите, и в списке. */
export function rememberSubmitted(taskId: string, status: AgentTask['status']) {
  const visit = cachedVisit(taskId)
  if (visit) cacheVisit({ ...visit, task: { ...visit.task, status } })
  const tasks = cachedTasks()
  if (tasks) cacheTasks(tasks.map((t) => (t.id === taskId ? { ...t, status } : t)))
  notify()
}

/** Записать чек и отзыв в черновик и отправить, когда получится. */
export function queueDetails(taskId: string, row: ReportDetails) {
  const draft = draftOf(taskId)
  draft.details = { row: { ...draft.details?.row, ...row }, at: stamp() }
  delete draft.rejected
  saveDraft(taskId, draft)
  void sync(taskId)
}

/** Отметить требование к визиту выполненным или нет. */
export function queueRequirement(taskId: string, id: string, done: boolean) {
  const draft = draftOf(taskId)
  draft.requirements = { ...draft.requirements, [id]: { done, at: stamp() } }
  delete draft.rejected
  saveDraft(taskId, draft)
  void sync(taskId)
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

/**
 * Отказ базы, который повтор не исправит: нет прав, нарушено правило, нет строки.
 * Всё остальное (обрыв, 5xx шлюза, истёкший токен, таймаут) — повторяем позже.
 */
const FINAL = new Set(['42501', '23514', '23505', '23503', 'P0002', '22P02'])

function finalReason(error: { code?: string }): VisitError | null {
  if (!error.code || !FINAL.has(error.code)) return null
  return error.code === '42501' ? 'forbidden' : 'server'
}

/** Отказы change_assignment, которые повтор не исправит. */
const FINAL_START = new Set(['deadline_passed', 'forbidden', 'not_found', 'conflict', 'invalid'])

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
  if (draft.rejected || draftSize(taskId, draft) === 0) return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  const db = getSupabase()
  let reportId = cachedVisit(taskId)?.report?.id || null

  if (draft.visit) {
    const pending = draft.visit
    if (pending.start) {
      const started = await changeAssignment(taskId, 'start', { request: pending.request })
      // Задание уже «в работе» (начали на другом устройстве) — это не ошибка.
      if (started.error && FINAL_START.has(started.error)) return reject(taskId, started.error)
      if (started.error && started.error !== 'invalid_transition') return
    }
    const { data, error } = await db
      .from('reports')
      .upsert({ assignment_id: taskId, ...pending.row }, { onConflict: 'assignment_id' })
      .select('id')
      .single()
    if (error) return failed(taskId, error)
    reportId = data.id
    rememberReport(taskId, data.id, pending.row)
    rememberStarted(taskId)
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
    if (error) return failed(taskId, error)
    // Отчёта нет: ответы ждут начала визита.
    if (!data) return
    reportId = data.id
  }

  const details = draftOf(taskId).details
  if (details) {
    const { error } = await db.from('reports').update(details.row).eq('id', reportId)
    if (error) return failed(taskId, error)
    rememberDetails(taskId, details.row)
    draft = draftOf(taskId)
    if (draft.details?.at === details.at) delete draft.details
    saveDraft(taskId, draft)
  }

  for (const [id, entry] of Object.entries(draftOf(taskId).requirements ?? {})) {
    const { error } = await db
      .from('assignment_requirements')
      .update({ is_done: entry.done })
      .eq('id', id)
    if (error) return failed(taskId, error)
    rememberRequirement(taskId, id, entry.done)
    draft = draftOf(taskId)
    if (draft.requirements?.[id]?.at === entry.at) delete draft.requirements[id]
    saveDraft(taskId, draft)
  }

  for (const [questionId, entry] of Object.entries(draftOf(taskId).answers)) {
    const error = await sendAnswer(reportId, questionId, entry.answer)
    if (error) return failed(taskId, error)
    draft = draftOf(taskId)
    if (draft.answers[questionId]?.at === entry.at) {
      delete draft.answers[questionId]
      rememberAnswer(taskId, questionId, entry.answer)
    }
    saveDraft(taskId, draft)
  }

  const photosDone = await sendPhotos(taskId, reportId)
  if (!photosDone) return
  saved.add(taskId)
}

/** Удалённые фото — с сервера, новые — на сервер. false — отправка прервана. */
async function sendPhotos(taskId: string, reportId: string): Promise<boolean> {
  const draft = draftOf(taskId)
  if (!draft.deletedPhotos?.length && localPhotosOf(taskId).length === 0) return true
  const db = getSupabase()
  const bucket = db.storage.from('reports')

  for (const photo of draftOf(taskId).deletedPhotos ?? []) {
    // У прежнего чека строки в photos нет: удаляем только файл.
    if (photo.question_id !== RECEIPT) {
      const removed = await db.from('photos').delete().eq('id', photo.id)
      if (removed.error) return (failed(taskId, removed.error), false)
    }
    const file = await bucket.remove([photo.storage_path])
    if (file.error && !storageFinal(file.error)) return false
    const draft = draftOf(taskId)
    draft.deletedPhotos = draft.deletedPhotos?.filter((p) => p.id !== photo.id)
    saveDraft(taskId, draft)
    forgetPhoto(taskId, photo.id)
  }

  const queue = [...localPhotosOf(taskId)]
  if (queue.length === 0) return true
  const progress = { done: 0, total: queue.length }
  uploads.set(taskId, progress)
  notify()
  try {
    for (const photo of queue) {
      // Фото могли удалить, пока шла отправка предыдущих.
      if (!localPhotosOf(taskId).some((p) => p.id === photo.id)) continue
      const path = photoPath(taskId, photo.user, photo.id)
      const file = await bucket.upload(path, photo.blob, {
        contentType: 'image/jpeg',
        upsert: true,
      })
      if (file.error) {
        const reason = storageFinal(file.error)
        if (reason) reject(taskId, reason)
        return false
      }
      if (photo.questionId === RECEIPT) {
        const done = await saveReceipt(taskId, reportId, photo.id, path)
        if (!done) return false
        progress.done += 1
        notify()
        continue
      }
      // Повтор после обрыва: строка уже есть — не дублируем.
      const row = {
        id: photo.id,
        report_id: reportId,
        question_id: photo.questionId ?? null,
        storage_path: path,
      }
      const saved = await db
        .from('photos')
        .upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      if (saved.error && isPhotoLimit(saved.error)) {
        // Фото не поместилось в 15 (например, сняли с двух телефонов): снимаем его с телефона,
        // файл удаляем, остальной черновик уходит как обычно.
        await dropOverLimit(taskId, photo.id, path)
        progress.done += 1
        notify()
        continue
      }
      if (saved.error) return (failed(taskId, saved.error), false)
      const ref = { id: photo.id, question_id: photo.questionId ?? null, storage_path: path }
      progress.done += 1
      if (!localPhotosOf(taskId).some((p) => p.id === photo.id)) {
        // Агент удалил фото, пока оно загружалось: теперь удаляем и с сервера.
        const draft = draftOf(taskId)
        draft.deletedPhotos = [...(draft.deletedPhotos ?? []), ref]
        saveDraft(taskId, draft)
        continue
      }
      await deleteLocalPhoto(photo.id).catch(() => undefined)
      local.set(
        taskId,
        localPhotosOf(taskId).filter((p) => p.id !== photo.id),
      )
      rememberPhoto(taskId, ref)
      notify()
    }
    if (draftOf(taskId).deletedPhotos?.length) return await sendPhotos(taskId, reportId)
    return true
  } finally {
    uploads.delete(taskId)
    notify()
  }
}

/** Отказ триггера photos_check_limit: у него свой hint, общий 23514 бывает и по другим причинам. */
function isPhotoLimit(error: { hint?: string | null }) {
  return error.hint === 'photo_limit'
}

/** Фото, которые база не приняла сверх лимита: агенту показывается, сколько не поместилось. */
const overLimit = new Map<string, number>()

export function photosOverLimit(taskId: string): number {
  return overLimit.get(taskId) ?? 0
}

export function forgetPhotosOverLimit(taskId: string) {
  if (overLimit.delete(taskId)) notify()
}

async function dropOverLimit(taskId: string, photoId: string, path: string) {
  await deleteLocalPhoto(photoId).catch(() => undefined)
  local.set(
    taskId,
    localPhotosOf(taskId).filter((p) => p.id !== photoId),
  )
  overLimit.set(taskId, photosOverLimit(taskId) + 1)
  const removed = await getSupabase().storage.from('reports').remove([path])
  // Файл не удалился (сеть): удалим при следующей отправке. Строки в photos нет, её удаление
  // ничего не делает.
  if (removed.error && !storageFinal(removed.error)) {
    const draft = draftOf(taskId)
    draft.deletedPhotos = [
      ...(draft.deletedPhotos ?? []),
      { id: photoId, question_id: null, storage_path: path },
    ]
    saveDraft(taskId, draft)
  }
}

/** Чек загружен: ссылка в отчёте, прежний файл чека — удалить. */
async function saveReceipt(taskId: string, reportId: string, photoId: string, path: string) {
  const db = getSupabase()
  const before = cachedVisit(taskId)?.report?.receipt_path ?? null
  const { error } = await db.from('reports').update({ receipt_path: path }).eq('id', reportId)
  if (error) return (failed(taskId, error), false)
  await deleteLocalPhoto(photoId).catch(() => undefined)
  local.set(
    taskId,
    localPhotosOf(taskId).filter((p) => p.id !== photoId),
  )
  rememberDetails(taskId, { receipt_path: path })
  if (before && before !== path) {
    const removed = await db.storage.from('reports').remove([before])
    // Не удалился (сеть): удалим при следующей отправке, как удалённое фото.
    if (removed.error) {
      const draft = draftOf(taskId)
      draft.deletedPhotos = [
        ...(draft.deletedPhotos ?? []),
        { id: `receipt:${before}`, question_id: RECEIPT, storage_path: before },
      ]
      saveDraft(taskId, draft)
    }
  }
  return true
}

/** Отказ хранилища, который повтор не исправит: нет прав, файл не того типа или размера. */
function storageFinal(error: { statusCode?: string | number; status?: number }): VisitError | null {
  const status = Number(error.statusCode ?? error.status ?? 0)
  // 401 — истёк вход: повторим после обновления токена.
  if (status === 403) return 'forbidden'
  if (status === 400 || status === 413 || status === 415) return 'server'
  return null
}

/** Ошибка запроса: окончательный отказ запоминаем, остальное повторим. */
function failed(taskId: string, error: { code?: string }) {
  const reason = finalReason(error)
  if (reason) reject(taskId, reason)
}

async function sendAnswer(reportId: string, questionId: string, answer: Answer) {
  const db = getSupabase()
  const note = answer.note?.trim() ? answer.note : null
  if (!answer.option_id && !answer.not_applicable && !note) {
    const { error } = await db
      .from('answers')
      .delete()
      .eq('report_id', reportId)
      .eq('question_id', questionId)
    return error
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
  return error
}

function reject(taskId: string, reason: VisitError) {
  const draft = draftOf(taskId)
  draft.rejected = reason
  saveDraft(taskId, draft)
}

/** Отправленное переносим в кеш: после обновления без сети оно не пропадёт. */
function rememberReport(taskId: string, id: string, row: VisitRow) {
  const visit = cachedVisit(taskId)
  const report: VisitReport = { ...visit?.report, id, ...row }
  tick += 1
  sentReports.set(taskId, { report, tick })
  if (!visit) return
  const task =
    visit.task.status === 'accepted'
      ? { ...visit.task, status: 'in_progress' as const }
      : visit.task
  cacheVisit({ ...visit, task, report })
}

/** Визит начат на сервере: и в сохранённом списке задание уже «в работе». */
function rememberStarted(taskId: string) {
  const tasks = cachedTasks()
  if (!tasks) return
  cacheTasks(
    tasks.map((t) =>
      t.id === taskId && t.status === 'accepted' ? { ...t, status: 'in_progress' as const } : t,
    ),
  )
}

// Ответ, отправленный, пока шла загрузка с сервера, в снимок мог не попасть: снимок
// сделан раньше записи. Помним отправленное с отметкой, чтобы наложить его на снимок.
let tick = 0
const sent = new Map<string, Map<string, { answer: Answer; tick: number }>>()

/** Отметка начала загрузки: всё отправленное после неё накладывается на её результат. */
export function loadMark(): number {
  return tick
}

/** Снимок с сервера плюс ответы, отправленные после начала его загрузки. */
export function freshVisit(visit: Visit, mark: number): Visit {
  const recent = sent.get(visit.task.id)
  const started = sentReports.get(visit.task.id)
  let result = visit
  if (started && started.tick > mark) {
    const task =
      visit.task.status === 'accepted'
        ? { ...visit.task, status: 'in_progress' as const }
        : visit.task
    result = { ...result, task, report: { ...result.report, ...started.report } }
  }
  const details = sentDetails.get(visit.task.id)
  if (details && details.tick > mark && result.report)
    result = { ...result, report: { ...result.report, ...details.row } }
  const marks = [...(sentRequirements.get(visit.task.id) ?? [])].filter(([, e]) => e.tick > mark)
  if (marks.length > 0 && result.requirements) {
    const done = new Map(marks.map(([id, e]) => [id, e.done]))
    result = {
      ...result,
      requirements: result.requirements.map((r) =>
        done.has(r.id) ? { ...r, is_done: done.get(r.id)! } : r,
      ),
    }
  }
  if (result.photos?.some((p) => removedPhotos.has(p.id)))
    result = { ...result, photos: result.photos.filter((p) => !removedPhotos.has(p.id)) }
  const photos = (sentPhotos.get(visit.task.id) ?? []).filter((e) => e.tick > mark)
  if (photos.length > 0) {
    const known = new Set((result.photos ?? []).map((p) => p.id))
    result = {
      ...result,
      photos: [
        ...(result.photos ?? []),
        ...photos.map((e) => e.photo).filter((p) => !known.has(p.id)),
      ],
    }
  }
  if (!recent) return result
  const answers = { ...result.answers }
  for (const [id, entry] of recent) if (entry.tick > mark) answers[id] = entry.answer
  return { ...result, answers }
}

const sentReports = new Map<string, { report: VisitReport; tick: number }>()
const sentDetails = new Map<string, { row: Partial<VisitReport>; tick: number }>()
const sentRequirements = new Map<string, Map<string, { done: boolean; tick: number }>>()

function rememberDetails(taskId: string, row: Partial<VisitReport>) {
  tick += 1
  const previous = sentDetails.get(taskId)?.row
  sentDetails.set(taskId, { row: { ...previous, ...row }, tick })
  const visit = cachedVisit(taskId)
  if (visit?.report) cacheVisit({ ...visit, report: { ...visit.report, ...row } })
}

function rememberRequirement(taskId: string, id: string, done: boolean) {
  tick += 1
  if (!sentRequirements.has(taskId)) sentRequirements.set(taskId, new Map())
  sentRequirements.get(taskId)!.set(id, { done, tick })
  const visit = cachedVisit(taskId)
  if (visit?.requirements)
    cacheVisit({
      ...visit,
      requirements: visit.requirements.map((r) => (r.id === id ? { ...r, is_done: done } : r)),
    })
}

const sentPhotos = new Map<string, { photo: PhotoRef; tick: number }[]>()

/** Фото, удалённые с сервера в этой вкладке: id не повторяются, ответ сервера, прочитанный
 * до удаления, их не вернёт. */
const removedPhotos = new Set<string>()

function rememberPhoto(taskId: string, photo: PhotoRef) {
  tick += 1
  sentPhotos.set(taskId, [...(sentPhotos.get(taskId) ?? []), { photo, tick }])
  const visit = cachedVisit(taskId)
  if (visit) cacheVisit({ ...visit, photos: uniquePhotos([...(visit.photos ?? []), photo]) })
}

/** Фото без повторов по id. */
export function uniquePhotos(photos: PhotoRef[]): PhotoRef[] {
  const seen = new Set<string>()
  return photos.filter((p) => !seen.has(p.id) && !!seen.add(p.id))
}

function forgetPhoto(taskId: string, photoId: string) {
  removedPhotos.add(photoId)
  sentPhotos.set(
    taskId,
    (sentPhotos.get(taskId) ?? []).filter((entry) => entry.photo.id !== photoId),
  )
  const visit = cachedVisit(taskId)
  if (visit) cacheVisit({ ...visit, photos: (visit.photos ?? []).filter((p) => p.id !== photoId) })
}

function rememberAnswer(taskId: string, questionId: string, answer: Answer) {
  tick += 1
  if (!sent.has(taskId)) sent.set(taskId, new Map())
  sent.get(taskId)!.set(questionId, { answer, tick })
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
  const pending = draftSize(taskId, draft) > 0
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
    const mark = loadMark()
    const { data } = await load(task.id).catch(() => ({ data: null }))
    if (data) cacheVisit(freshVisit(data, mark))
  }
}

/** Только для тестов. */
export function resetOfflineForTests() {
  running.clear()
  saved.clear()
  sent.clear()
  sentReports.clear()
  sentPhotos.clear()
  sentDetails.clear()
  sentRequirements.clear()
  removedPhotos.clear()
  overLimit.clear()
  local.clear()
  uploads.clear()
  memory.clear()
  user = null
  listeners.clear()
}
