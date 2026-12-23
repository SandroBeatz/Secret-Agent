import { useCallback, useEffect, useRef } from 'react'

/**
 * Сохранять ввод с задержкой: во время набора — раз в паузу, при уходе из поля и
 * с экрана — сразу. Так поле не шлёт запрос на каждую букву и ничего не теряет.
 */
export function useDelayedSave<T>(save: (value: T) => void, delay = 800) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<{ value: T } | null>(null)
  const latest = useRef(save)
  useEffect(() => {
    latest.current = save
  }, [save])

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const entry = pending.current
    pending.current = null
    if (entry) latest.current(entry.value)
  }, [])

  const schedule = useCallback(
    (value: T) => {
      pending.current = { value }
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, delay)
    },
    [delay, flush],
  )

  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && flush()
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hide)
      flush()
    }
  }, [flush])

  return { schedule, flush }
}
