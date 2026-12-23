import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cacheVisit,
  cachedVisit,
  currentPhotos,
  freshVisit,
  isOffline,
  loadMark,
  queueAnswer,
  queueDetails,
  queueRequirement,
  syncState,
  useOffline,
  withDraft,
  type ReportDetails,
  type SyncState,
} from '../../lib/offline'
import { loadVisit, type Answer, type Visit, type VisitError } from '../../lib/visit'

export type VisitLoad =
  | { state: 'loading' }
  | { state: 'error'; error: VisitError }
  | { state: 'ready'; visit: Visit; offline: boolean }

/** Статусы, в которых агент заполняет опросник (agent_can_edit в базе). */
export const EDITABLE = ['accepted', 'in_progress', 'returned'] as const

/**
 * Визит целиком. С сервера, а без сети — из кеша на телефоне; поверх — черновик,
 * который ещё не ушёл. Ответ сразу пишется в черновик и отправляется, когда получится.
 */
export function useVisit(taskId: string) {
  const [load, setLoad] = useState<VisitLoad>({ state: 'loading' })
  const current = useRef(taskId)
  const offline = useOffline()

  const reload = useCallback(async () => {
    current.current = taskId
    setLoad({ state: 'loading' })
    // Телефон знает, что сети нет: сразу берём сохранённое, не ждём повторов запроса.
    const saved = isOffline() ? cachedVisit(taskId) : null
    if (saved) return setLoad({ state: 'ready', visit: withDraft(saved), offline: true })
    const mark = loadMark()
    const result = await loadVisit(taskId)
    if (current.current !== taskId) return
    if (result.data) {
      const visit = freshVisit(result.data, mark)
      cacheVisit(visit)
      return setLoad({ state: 'ready', visit: withDraft(visit), offline: false })
    }
    const cached = result.error === 'network' ? cachedVisit(taskId) : null
    if (cached) return setLoad({ state: 'ready', visit: withDraft(cached), offline: true })
    setLoad({ state: 'error', error: result.error })
  }, [taskId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  /** Поменять ответ: экран обновляется сразу, черновик — тоже; отправка следом. */
  const setAnswer = useCallback(
    (questionId: string, answer: Answer, { persist = true }: { persist?: boolean } = {}) => {
      setLoad((load) => {
        if (load.state !== 'ready') return load
        const answers = { ...load.visit.answers, [questionId]: answer }
        return { ...load, visit: { ...load.visit, answers } }
      })
      if (persist) queueAnswer(taskId, questionId, answer)
    },
    [taskId],
  )

  /** Записать ответ (например, примечание во время ввода или при уходе с экрана). */
  const persist = useCallback(
    (questionId: string, answer: Answer) => queueAnswer(taskId, questionId, answer),
    [taskId],
  )

  /** Чек и отзыв (#23): экран обновляется сразу, отправка следом. */
  const setDetails = useCallback(
    (row: ReportDetails) => {
      setLoad((load) =>
        load.state !== 'ready' || !load.visit.report
          ? load
          : { ...load, visit: { ...load.visit, report: { ...load.visit.report, ...row } } },
      )
      queueDetails(taskId, row)
    },
    [taskId],
  )

  /** Отметка «выполнено» у требования к визиту. */
  const setRequirement = useCallback(
    (id: string, done: boolean) => {
      setLoad((load) =>
        load.state !== 'ready'
          ? load
          : {
              ...load,
              visit: {
                ...load.visit,
                requirements: load.visit.requirements?.map((r) =>
                  r.id === id ? { ...r, is_done: done } : r,
                ),
              },
            },
      )
      queueRequirement(taskId, id, done)
    },
    [taskId],
  )

  const save: SyncState = syncState(taskId)
  // Фото уходят на сервер в фоне: список берём из сохранённого визита, он обновляется
  // после каждой загрузки и удаления (#22).
  const shown: VisitLoad =
    load.state === 'ready'
      ? {
          ...load,
          visit: {
            ...load.visit,
            photos: currentPhotos(taskId, load.visit.photos),
            // Ссылку на чек ставит отправка фото чека: берём её из сохранённого визита.
            report: load.visit.report && {
              ...load.visit.report,
              receipt_path:
                cachedVisit(taskId)?.report?.receipt_path ?? load.visit.report.receipt_path,
            },
          },
        }
      : load
  return {
    load: shown,
    reload,
    save,
    online: offline.online,
    setAnswer,
    persist,
    setDetails,
    setRequirement,
  }
}
