import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useBlockEdgeSwipe } from './edgeSwipe'

function Probe({ active }: { active: boolean }) {
  useBlockEdgeSwipe(active)
  return null
}

function setDevice({ ios, standalone }: { ios: boolean; standalone: boolean }) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' : 'Mozilla/5.0 (Linux; Android)',
  )
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: standalone && query === '(display-mode: standalone)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function touchAt(x: number) {
  const event = new Event('touchstart', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', { value: [{ clientX: x, clientY: 300 }] })
  document.body.dispatchEvent(event)
  return event.defaultPrevented
}

afterEach(() => vi.restoreAllMocks())

describe('«свайп назад» от края на iOS', () => {
  it('в установленном приложении на экране раздела гасится только у левого края', () => {
    setDevice({ ios: true, standalone: true })
    const { unmount } = render(<Probe active />)
    expect(touchAt(5)).toBe(true)
    expect(touchAt(120)).toBe(false)
    // Край карточек и панели (16 px) уже вне полосы: нажатия там работают.
    expect(touchAt(16)).toBe(false)
    unmount()
    expect(touchAt(5)).toBe(false)
  })

  it('на подстранице жест остаётся', () => {
    setDevice({ ios: true, standalone: true })
    render(<Probe active={false} />)
    expect(touchAt(5)).toBe(false)
  })

  it('в Safari (не установлено) и не на iOS не вмешиваемся', () => {
    setDevice({ ios: true, standalone: false })
    const safari = render(<Probe active />)
    expect(touchAt(5)).toBe(false)
    safari.unmount()
    setDevice({ ios: false, standalone: true })
    render(<Probe active />)
    expect(touchAt(5)).toBe(false)
  })
})
