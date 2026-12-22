import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  THEME_STORAGE_KEY,
  initTheme,
  readThemePreference,
  resolveTheme,
  setThemePreference,
  useThemePreference,
} from './theme'

/** Системная тема, которую можно переключить посреди теста, как в настройках устройства. */
function fakeSystem(initialDark: boolean) {
  let dark = initialDark
  const handlers = new Set<() => void>()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      get matches() {
        return dark
      },
      addEventListener: (_type: string, handler: () => void) => handlers.add(handler),
    })),
  )
  return {
    switchTo(nextDark: boolean) {
      dark = nextDark
      handlers.forEach((handler) => handler())
    },
  }
}

describe('тема: смена системной темы на лету', () => {
  let meta: HTMLMetaElement
  const html = document.documentElement

  beforeEach(() => {
    localStorage.clear()
    html.removeAttribute('data-theme')
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
  })

  afterEach(() => {
    meta.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('«как в системе»: строка состояния следует за системой, атрибута нет', () => {
    const system = fakeSystem(false)
    initTheme()
    expect(meta.content).toBe('#EFEDE8')
    system.switchTo(true)
    expect(meta.content).toBe('#1E1F21')
    expect(html.hasAttribute('data-theme')).toBe(false)
    system.switchTo(false)
    expect(meta.content).toBe('#EFEDE8')
  })

  it('ручной выбор не меняется, когда система переключается', () => {
    const system = fakeSystem(false)
    initTheme()
    setThemePreference('dark')
    system.switchTo(false)
    expect(html.dataset.theme).toBe('dark')
    expect(meta.content).toBe('#1E1F21')

    setThemePreference('light')
    system.switchTo(true)
    expect(html.dataset.theme).toBe('light')
    expect(meta.content).toBe('#EFEDE8')
  })

  it('возврат к «как в системе» после ручного выбора снова слушает систему', () => {
    const system = fakeSystem(false)
    initTheme()
    setThemePreference('light')
    system.switchTo(true)
    expect(meta.content).toBe('#EFEDE8')
    setThemePreference('system')
    expect(meta.content).toBe('#1E1F21')
    system.switchTo(false)
    expect(meta.content).toBe('#EFEDE8')
    expect(html.hasAttribute('data-theme')).toBe(false)
  })

  it('без matchMedia тема светлая и старт не падает', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(resolveTheme('system')).toBe('light')
    expect(() => initTheme()).not.toThrow()
    expect(meta.content).toBe('#EFEDE8')
  })

  it('хранилище, бросающее при чтении, даёт «как в системе»', () => {
    fakeSystem(false)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(readThemePreference()).toBe('system')
  })

  it('выбор «как в системе» при недоступном хранилище не падает', () => {
    fakeSystem(true)
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(() => setThemePreference('system')).not.toThrow()
    expect(html.hasAttribute('data-theme')).toBe(false)
    expect(meta.content).toBe('#1E1F21')
  })
})

describe('useThemePreference: несколько подписчиков', () => {
  beforeEach(() => {
    localStorage.clear()
    fakeSystem(false)
  })

  afterEach(() => {
    act(() => setThemePreference('system'))
    vi.unstubAllGlobals()
  })

  it('все подписчики видят выбор, сделанный вне React', () => {
    const first = renderHook(() => useThemePreference())
    const second = renderHook(() => useThemePreference())
    act(() => setThemePreference('dark'))
    expect(first.result.current).toBe('dark')
    expect(second.result.current).toBe('dark')
  })

  it('отписка одного не отключает остальных', () => {
    const first = renderHook(() => useThemePreference())
    const second = renderHook(() => useThemePreference())
    first.unmount()
    act(() => setThemePreference('light'))
    expect(second.result.current).toBe('light')
    act(() => setThemePreference('system'))
    expect(second.result.current).toBe('system')
  })

  it('новый подписчик сразу получает текущий выбор', () => {
    act(() => setThemePreference('dark'))
    const late = renderHook(() => useThemePreference())
    expect(late.result.current).toBe('dark')
  })
})
