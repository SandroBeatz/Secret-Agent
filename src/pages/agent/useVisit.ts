import { useCallback, useEffect, useRef, useState } from 'react'
import { loadVisit, saveAnswer, type Answer, type Visit, type VisitError } from '../../lib/visit'

export type VisitLoad =
  { state: 'loading' } | { state: 'error'; error: VisitError } | { state: 'ready'; visit: Visit }

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed'

/** Статусы, в которых агент заполняет опросник (agent_can_edit в базе). */
export const EDITABLE = ['accepted', 'in_progress', 'returned'] as const

/** Визит целиком: загрузка и автосохранение ответов. */
export function useVisit(taskId: string) {
  const [load, setLoad] = useState<VisitLoad>({ state: 'loading' })
  const [save, setSave] = useState<SaveState>('idle')
  // Ответы, которые не ушли: повторяем их по кнопке. Последнее значение по вопросу побеждает.
  const failed = useRef(new Map<string, Answer>())
  // Порядок записей по вопросу: старый ответ не должен перезаписать новый.
  const queue = useRef(new Map<string, Promise<void>>())
  const pending = useRef(0)
  const current = useRef(taskId)

  const reload = useCallback(async () => {
    current.current = taskId
    const result = await loadVisit(taskId)
    if (current.current !== taskId) return
    setLoad(
      result.error
        ? { state: 'error', error: result.error }
        : { state: 'ready', visit: result.data },
    )
  }, [taskId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  const write = useCallback((reportId: string, questionId: string, answer: Answer) => {
    pending.current += 1
    setSave('saving')
    const previous = queue.current.get(questionId) ?? Promise.resolve()
    const next = previous.then(async () => {
      const error = await saveAnswer(reportId, questionId, answer)
      // Неудачу запоминаем, только если после неё не было нового ответа на этот вопрос.
      if (error && queue.current.get(questionId) === next) failed.current.set(questionId, answer)
      pending.current -= 1
      if (pending.current === 0) setSave(failed.current.size > 0 ? 'failed' : 'saved')
    })
    queue.current.set(questionId, next)
  }, [])

  /** Поменять ответ: экран обновляется сразу, запись уходит в базу следом. */
  const setAnswer = useCallback(
    (questionId: string, answer: Answer, { persist = true }: { persist?: boolean } = {}) => {
      setLoad((load) => {
        if (load.state !== 'ready') return load
        const answers = { ...load.visit.answers, [questionId]: answer }
        return { state: 'ready', visit: { ...load.visit, answers } }
      })
      if (!persist || load.state !== 'ready' || !load.visit.report) return
      // Новая запись заменяет неудавшуюся: повторять старую уже не нужно.
      failed.current.delete(questionId)
      write(load.visit.report.id, questionId, answer)
    },
    [load, write],
  )

  /** Записать ответ как есть (например, примечание после ввода). */
  const persist = useCallback(
    (questionId: string) => {
      if (load.state !== 'ready' || !load.visit.report) return
      const answer = load.visit.answers[questionId]
      if (!answer) return
      failed.current.delete(questionId)
      write(load.visit.report.id, questionId, answer)
    },
    [load, write],
  )

  const retry = useCallback(() => {
    if (load.state !== 'ready' || !load.visit.report) return
    const report = load.visit.report.id
    const list = [...failed.current.entries()]
    failed.current.clear()
    for (const [questionId, answer] of list) write(report, questionId, answer)
  }, [load, write])

  return { load, reload, save, setAnswer, persist, retry }
}
