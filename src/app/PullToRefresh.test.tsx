import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../i18n/ru'
import { getQueryClient } from '../lib/query'
import { PullToRefresh } from './PullToRefresh'
import { PULL_THRESHOLD, REFRESH_TIMEOUT, resist } from './pullRefresh'

function setPhone(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function touch(type: string, target: Element, points: [number, number][]) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', {
    value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
  })
  act(() => void target.dispatchEvent(event))
  return event
}

/** Палец ставят у верха страницы и ведут вниз на dy (и вбок на dx). */
function pull(target: Element, dy: number, dx = 0) {
  touch('touchstart', target, [[100, 10]])
  touch('touchmove', target, [[100, 30]])
  const move = touch('touchmove', target, [[100 + dx, 30 + dy]])
  touch('touchend', target, [])
  return move
}

function setup(props: { enabled?: boolean; onRefresh?: () => Promise<unknown> } = {}) {
  const onRefresh = props.onRefresh ?? vi.fn(() => Promise.resolve())
  render(
    <>
      <PullToRefresh enabled={props.enabled ?? true} onRefresh={onRefresh} />
      <div data-testid="page">Экран</div>
    </>,
  )
  return { onRefresh, page: screen.getByTestId('page') }
}

beforeEach(() => {
  setPhone(true)
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('потянуть вниз, чтобы обновить', () => {
  it('значок тянется с сопротивлением и не уходит дальше предела', () => {
    expect(resist(0)).toBe(0)
    expect(resist(-20)).toBe(0)
    expect(resist(50)).toBeLessThan(50)
    expect(resist(100)).toBeGreaterThan(resist(50))
    expect(resist(10_000)).toBeLessThanOrEqual(96)
  })

  it('за порогом обновляет данные, объявляет «Обновляем…» и убирает значок по готовности', async () => {
    let finish = () => {}
    const onRefresh = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const { page } = setup({ onRefresh })

    const move = pull(page, 270)
    expect(move.defaultPrevented).toBe(true)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.pull-refresh-status')).toHaveTextContent(
      ru.app.refresh.refreshing,
    )
    expect(document.querySelector('.pull-refresh')).toHaveAttribute('data-state', 'refreshing')

    // Пока идёт обновление, второй жест не запускает ещё одно.
    pull(page, 270)
    expect(onRefresh).toHaveBeenCalledTimes(1)

    await act(async () => finish())
    expect(document.querySelector('.pull-refresh')).toBeNull()
    expect(document.querySelector('.pull-refresh-status')).toHaveTextContent(ru.app.refresh.done)
  })

  it('до порога отпустили — ничего не обновляется', () => {
    const { onRefresh, page } = setup()
    expect(resist(50)).toBeLessThan(PULL_THRESHOLD)
    pull(page, 50)
    expect(onRefresh).not.toHaveBeenCalled()
    expect(document.querySelector('.pull-refresh')).toBeNull()
  })

  it('страница прокручена не до верха — обычная прокрутка, не обновление', () => {
    Object.defineProperty(window, 'scrollY', { value: 120, configurable: true })
    const { onRefresh, page } = setup()
    const move = pull(page, 270)
    expect(move.defaultPrevented).toBe(false)
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('палец ведут вбок — это прокрутка таблицы или карусели', () => {
    const { onRefresh, page } = setup()
    touch('touchstart', page, [[100, 10]])
    touch('touchmove', page, [[140, 14]])
    touch('touchmove', page, [[160, 300]])
    touch('touchend', page, [])
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('во вложенной прокручиваемой области жест не начинается', () => {
    const { onRefresh, page } = setup()
    page.style.overflowX = 'auto'
    Object.defineProperty(page, 'scrollWidth', { value: 800 })
    Object.defineProperty(page, 'clientWidth', { value: 300 })
    pull(page, 270)
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('при открытом диалоге жест не начинается', () => {
    const { onRefresh, page } = setup()
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.append(dialog)
    pull(page, 270)
    dialog.remove()
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('двумя пальцами (масштаб) не срабатывает', () => {
    const { onRefresh, page } = setup()
    touch('touchstart', page, [[100, 10]])
    touch('touchmove', page, [[100, 30]])
    touch('touchstart', page, [
      [100, 30],
      [200, 30],
    ])
    touch('touchmove', page, [[100, 300]])
    touch('touchend', page, [])
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('на компьютере и там, где жест выключен, не срабатывает', () => {
    setPhone(false)
    const desktop = setup()
    pull(desktop.page, 270)
    expect(desktop.onRefresh).not.toHaveBeenCalled()
  })

  it('выключен (визит агента) — не срабатывает', () => {
    const { onRefresh, page } = setup({ enabled: false })
    pull(page, 270)
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('по умолчанию заново запрашивает данные открытого экрана', () => {
    const refetch = vi.spyOn(getQueryClient(), 'refetchQueries').mockResolvedValue()
    render(
      <>
        <PullToRefresh enabled />
        <div data-testid="page">Экран</div>
      </>,
    )
    pull(screen.getByTestId('page'), 270)
    expect(refetch).toHaveBeenCalledWith({ type: 'active' })
  })

  it('без сети запрос завис — значок всё равно уходит, а не крутится вечно', async () => {
    vi.useFakeTimers()
    const { page } = setup({ onRefresh: () => new Promise(() => {}) })
    pull(page, 270)
    expect(document.querySelector('.pull-refresh')).not.toBeNull()
    await act(async () => void (await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT)))
    expect(document.querySelector('.pull-refresh')).toBeNull()
  })
})
