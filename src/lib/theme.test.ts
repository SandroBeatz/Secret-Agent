import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  THEME_STORAGE_KEY,
  applyTheme,
  initTheme,
  readThemePreference,
  resolveTheme,
  setThemePreference,
} from './theme'

function mockSystemDark(dark: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: dark, addEventListener: vi.fn() })),
  )
}

describe('тема', () => {
  let meta: HTMLMetaElement

  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
    mockSystemDark(false)
  })

  afterEach(() => {
    meta.remove()
    vi.unstubAllGlobals()
  })

  it('без сохранённого выбора — как в системе', () => {
    expect(readThemePreference()).toBe('system')
  })

  it('мусор в хранилище считается «как в системе»', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'purple')
    expect(readThemePreference()).toBe('system')
  })

  it('выбор тёмной темы ставит атрибут, цвет строки и запоминается', () => {
    setThemePreference('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(meta.content).toBe('#1E1F21')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(readThemePreference()).toBe('dark')
  })

  it('«как в системе» снимает атрибут и стирает выбор', () => {
    setThemePreference('light')
    setThemePreference('system')
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
  })

  it('«как в системе» берёт цвет строки из системы', () => {
    mockSystemDark(true)
    expect(resolveTheme('system')).toBe('dark')
    applyTheme('system')
    expect(meta.content).toBe('#1E1F21')
    mockSystemDark(false)
    applyTheme('system')
    expect(meta.content).toBe('#EFEDE8')
  })

  it('при старте применяет сохранённый выбор', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    mockSystemDark(true)
    initTheme()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(meta.content).toBe('#EFEDE8')
  })

  it('недоступное хранилище не ломает выбор', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    expect(() => setThemePreference('dark')).not.toThrow()
    expect(document.documentElement.dataset.theme).toBe('dark')
    vi.restoreAllMocks()
  })
})
