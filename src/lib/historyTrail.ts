import { useEffect } from 'react'
import { useLocation } from 'react-router'

/**
 * Какой адрес стоит в каждой записи истории вкладки (по номеру записи, который хранит роутер).
 * Нужен кнопке «Назад»: если шагом раньше был ровно тот адрес, куда она ведёт, она делает шаг
 * назад по истории, а не добавляет новую запись. После перезагрузки страницы список пуст:
 * тогда кнопка просто заменяет текущую запись.
 */
const trail = new Map<number, string>()

function currentIndex(): number | null {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' ? idx : null
}

/** Запоминает адрес текущей записи. Вызывается в каркасе роли. */
export function useHistoryTrail() {
  const { key, pathname, search } = useLocation()
  useEffect(() => {
    const idx = currentIndex()
    if (idx !== null) trail.set(idx, pathname + search)
  }, [key, pathname, search])
}

/** Адрес (путь и параметры) записи перед текущей, если он известен. */
export function previousHref(): string | null {
  const idx = currentIndex()
  if (idx === null || idx === 0) return null
  return trail.get(idx - 1) ?? null
}
