import { useRef, useState } from 'react'
import { saveNotifyPrefs, type NotifyPrefs, type ProfileError } from '../../lib/profile'

/**
 * Настройки пушей: меняются сразу, без кнопки «Сохранить». Не сохранилось — переключатель
 * возвращается назад и показывается ошибка.
 */
export function usePushPrefs(initial: NotifyPrefs) {
  const [prefs, setPrefs] = useState(initial)
  const [error, setError] = useState<ProfileError | null>(null)
  const [saved, setSaved] = useState(false)
  // Последнее сохранённое: к нему откатываемся. Ответы на старые нажатия не перетирают новые.
  const stored = useRef(initial)
  const latest = useRef(0)

  async function change(next: NotifyPrefs) {
    const call = ++latest.current
    setPrefs(next)
    setError(null)
    setSaved(false)
    const problem = await saveNotifyPrefs(next)
    if (call !== latest.current) return
    if (problem) {
      setPrefs(stored.current)
      setError(problem)
    } else {
      stored.current = next
      setSaved(true)
    }
  }

  return { prefs, error, saved, change }
}
