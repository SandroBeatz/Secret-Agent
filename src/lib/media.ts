import { useSyncExternalStore } from 'react'

/** Ширина как у телефона: та же граница, что в CSS (767 px). */
const PHONE = '(max-width: 767px)'

function query() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(PHONE)
    : null
}

function subscribe(onChange: () => void) {
  const list = query()
  list?.addEventListener('change', onChange)
  return () => list?.removeEventListener('change', onChange)
}

/** true, если экран узкий, как у телефона. Без matchMedia (тесты) — false. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false,
  )
}
