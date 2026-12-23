import { useCallback, useEffect, useRef, useState } from 'react'
import { loadVisit, saveAnswer, type Answer, type Visit, type VisitError } from '../../lib/visit'

export type VisitLoad =
  { state: 'loading' } | { state: 'error'; error: VisitError } | { state: 'ready'; visit: Visit }

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed'

/** Статусы, в которых агент заполняет опросник (agent_can_edit в базе). */
export const EDITABLE = ['accepted', 'in_progress', 'returned'] as const

/**
 * Записи визита живут вне экранов: переход между началом визита, разделами и вопросами
 * не теряет ни незаконченную запись, ни неудачную. Следующий экран дожидается записей
 * и показывает неушедшие ответы поверх загруженных с сервера.
 */
interface Writes {
  /** Последняя запись по вопросу: следующая встаёт за ней, старый ответ не перезапишет новый. */
  queue: Map<string, Promise<void>>
  /** Ответы, которые не ушли. Последнее значение по вопросу побеждает. */
  failed: Map<string, Answer>
  pending: number
  listeners: Set<(state: SaveState) => void>
}

const writes = new Map<string, Writes>()

function writesOf(taskId: string): Writes {
  let entry = writes.get(taskId)
  if (!entry) {
    entry = { queue: new Map(), failed: new Map(), pending: 0, listeners: new Set() }
    writes.set(taskId, entry)
  }
  return entry
}

function stateOf(entry: Writes): SaveState {
  if (entry.pending > 0) return 'saving'
  return entry.failed.size > 0 ? 'failed' : 'idle'
}

/** Только для тестов: забыть записи всех визитов. */
export function resetVisitWrites() {
  writes.clear()
}

/** Визит целиком: загрузка и автосохранение ответов. */
export function useVisit(taskId: string) {
  const [load, setLoad] = useState<VisitLoad>({ state: 'loading' })
  const [save, setSave] = useState<SaveState>(() => stateOf(writesOf(taskId)))
  const current = useRef(taskId)

  useEffect(() => {
    const entry = writesOf(taskId)
    entry.listeners.add(setSave)
    return () => {
      entry.listeners.delete(setSave)
    }
  }, [taskId])

  // Пока ответ не ушёл, браузер переспросит перед закрытием или обновлением страницы.
  useEffect(() => {
    if (save !== 'saving' && save !== 'failed') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [save])

  const reload = useCallback(async () => {
    current.current = taskId
    setLoad({ state: 'loading' })
    const entry = writesOf(taskId)
    // Сначала дожидаемся записей: иначе сервер вернёт ответы без последних изменений.
    await Promise.all(entry.queue.values())
    const result = await loadVisit(taskId)
    if (current.current !== taskId) return
    if (result.error) return setLoad({ state: 'error', error: result.error })
    const answers = { ...result.data.answers, ...Object.fromEntries(entry.failed) }
    setLoad({ state: 'ready', visit: { ...result.data, answers } })
  }, [taskId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  const write = useCallback(
    (reportId: string, questionId: string, answer: Answer) => {
      const entry = writesOf(taskId)
      entry.failed.delete(questionId)
      entry.pending += 1
      entry.listeners.forEach((listener) => listener('saving'))
      const previous = entry.queue.get(questionId) ?? Promise.resolve()
      const next: Promise<void> = previous.then(async () => {
        // Исключение (а не ошибку в ответе) тоже считаем неудачей: очередь не должна застрять.
        const error = await saveAnswer(reportId, questionId, answer).catch(() => 'server' as const)
        // Неудачу запоминаем, только если после неё не было нового ответа на этот вопрос.
        if (error && entry.queue.get(questionId) === next) entry.failed.set(questionId, answer)
        entry.pending -= 1
        const state = stateOf(entry)
        entry.listeners.forEach((listener) => listener(state === 'idle' ? 'saved' : state))
      })
      entry.queue.set(questionId, next)
    },
    [taskId],
  )

  /** Поменять ответ: экран обновляется сразу, запись уходит в базу следом. */
  const setAnswer = useCallback(
    (questionId: string, answer: Answer, { persist = true }: { persist?: boolean } = {}) => {
      setLoad((load) => {
        if (load.state !== 'ready') return load
        const answers = { ...load.visit.answers, [questionId]: answer }
        return { state: 'ready', visit: { ...load.visit, answers } }
      })
      if (!persist || load.state !== 'ready' || !load.visit.report) return
      write(load.visit.report.id, questionId, answer)
    },
    [load, write],
  )

  /** Записать ответ (например, примечание во время ввода или при уходе с экрана). */
  const persist = useCallback(
    (questionId: string, answer?: Answer) => {
      if (load.state !== 'ready' || !load.visit.report) return
      const value = answer ?? load.visit.answers[questionId]
      if (value) write(load.visit.report.id, questionId, value)
    },
    [load, write],
  )

  const retry = useCallback(() => {
    if (load.state !== 'ready' || !load.visit.report) return
    const report = load.visit.report.id
    for (const [questionId, answer] of [...writesOf(taskId).failed])
      write(report, questionId, answer)
  }, [load, taskId, write])

  return { load, reload, save, setAnswer, persist, retry }
}
