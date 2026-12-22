import { useSyncExternalStore } from 'react'

export type ThemePreference = 'system' | 'light' | 'dark'

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark']

/** Ключ в localStorage. Тот же ключ читает скрипт в index.html до загрузки приложения. */
export const THEME_STORAGE_KEY = 'theme'

/** Цвет строки состояния браузера — фон страницы в каждой теме. */
const BAR_COLOR = { light: '#EFEDE8', dark: '#1E1F21' } as const

const listeners = new Set<() => void>()
let current: ThemePreference = 'system'

function isPreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.includes(value as ThemePreference)
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return isPreference(stored) ? stored : 'system'
  } catch {
    // Хранилище бывает недоступно (приватный режим, запрет cookies): тогда как в системе.
    return 'system'
  }
}

function systemIsDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

export function resolveTheme(preference: ThemePreference): 'light' | 'dark' {
  if (preference === 'system') return systemIsDark() ? 'dark' : 'light'
  return preference
}

/** Ставит атрибут для CSS и красит строку состояния. «Как в системе» атрибут снимает. */
export function applyTheme(preference: ThemePreference): void {
  const root = document.documentElement
  if (preference === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', preference)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', BAR_COLOR[resolveTheme(preference)])
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
    else localStorage.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    // Не сохранилось — тема всё равно сменится до перезагрузки.
  }
  current = preference
  applyTheme(preference)
  listeners.forEach((notify) => notify())
}

/** Вызывается один раз при старте: применяет сохранённый выбор и следит за системой. */
export function initTheme(): void {
  current = readThemePreference()
  applyTheme(current)
  window
    .matchMedia?.('(prefers-color-scheme: dark)')
    .addEventListener?.('change', () => applyTheme(current))
  // Выбор в другой вкладке применяется и здесь.
  window.addEventListener('storage', (event) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return
    current = readThemePreference()
    applyTheme(current)
    listeners.forEach((notify) => notify())
  })
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => 'system',
  )
}
