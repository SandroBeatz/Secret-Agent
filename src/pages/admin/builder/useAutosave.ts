import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toContent, type Draft } from '../../../lib/builder'
import { queryKeys } from '../../../lib/query'
import { saveVersionContent, type QuestionnaireError } from '../../../lib/questionnaires'

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error'

/** Пауза после последней правки, через которую черновик уходит в базу. */
export const AUTOSAVE_DELAY = 800

/**
 * Автосохранение черновика: через паузу после правки, по одному запросу за раз.
 * Пока идёт сохранение, новые правки ждут и уходят следующим запросом.
 */
export function useAutosave(versionId: string, draft: Draft) {
  const queryClient = useQueryClient()
  const [saved, setSaved] = useState(draft)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<QuestionnaireError | null>(null)
  const latest = useRef(draft)
  const lastSaved = useRef(draft)
  const queue = useRef<Promise<QuestionnaireError | null>>(Promise.resolve(null))
  const timer = useRef<number | undefined>(undefined)

  // Сохраняет, пока на экране есть несохранённое. Возвращает ошибку, если база не приняла.
  const run = useCallback(async (): Promise<QuestionnaireError | null> => {
    while (lastSaved.current !== latest.current) {
      const snapshot = latest.current
      setSaving(true)
      const problem = await saveVersionContent(versionId, toContent(snapshot))
      setSaving(false)
      if (problem) {
        setError(problem)
        return problem
      }
      lastSaved.current = snapshot
      setSaved(snapshot)
      setError(null)
      // Просмотр опросника из кэша отстал от черновика: при заходе туда — перечитать.
      // Конструктор сам себя не перечитывает (refetchType: 'none').
      void queryClient.invalidateQueries({
        queryKey: queryKeys.questionnaires.all,
        refetchType: 'none',
      })
    }
    return null
  }, [versionId, queryClient])

  /** Сохранить сейчас, не дожидаясь паузы. Ждёт и уже идущее сохранение. */
  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    queue.current = queue.current.then(run)
    return queue.current
  }, [run])

  /** Забыть несохранённое: черновик удаляют. */
  const cancel = useCallback(() => {
    window.clearTimeout(timer.current)
    lastSaved.current = latest.current
  }, [])

  useEffect(() => {
    latest.current = draft
    if (draft === lastSaved.current) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_DELAY)
  }, [draft, flush])

  const dirty = draft !== saved
  // Закрыть вкладку с несохранённым — браузер переспросит.
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // Ушли со страницы до паузы — сохраняем то, что успели набрать.
  useEffect(
    () => () => {
      window.clearTimeout(timer.current)
      if (lastSaved.current !== latest.current)
        void saveVersionContent(versionId, toContent(latest.current)).then(() =>
          // Экран, на который ушли, мог успеть прочитать черновик до этого сохранения.
          queryClient.invalidateQueries({ queryKey: queryKeys.questionnaires.all }),
        )
    },
    [versionId, queryClient],
  )

  const status: SaveStatus = saving ? 'saving' : error ? 'error' : dirty ? 'pending' : 'saved'
  return { status, error, flush, cancel }
}
