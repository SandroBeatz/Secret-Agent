import { useSyncExternalStore } from 'react'

/** Ширина как у телефона: та же граница, что в CSS (767 px). */
const PHONE = '(max-width: 767px)'
/** Уже компьютера: планшет и телефон (конструктор опросника работает только на компьютере). */
const NARROW = '(max-width: 1023px)'

function useMedia(media: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = query(media)
      list?.addEventListener('change', onChange)
      return () => list?.removeEventListener('change', onChange)
    },
    () => query(media)?.matches ?? false,
    () => false,
  )
}

function query(media: string) {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(media)
    : null
}

/** true, если экран узкий, как у телефона. Без matchMedia (тесты) — false. */
export function usePhone(): boolean {
  return useMedia(PHONE)
}

/** true, если экран уже компьютера (меньше 1024 px). Без matchMedia (тесты) — false. */
export function useNarrow(): boolean {
  return useMedia(NARROW)
}
