import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Draft } from '../../../lib/builder'
import type { QuestionnaireError } from '../../../lib/questionnaires'
import { AUTOSAVE_DELAY, useAutosave } from './useAutosave'

const api = vi.hoisted(() => ({ saveVersionContent: vi.fn() }))
vi.mock('../../../lib/questionnaires', async (original) => ({
  ...(await original<typeof import('../../../lib/questionnaires')>()),
  ...api,
}))

/** Черновик с одним разделом: название показывает, какая это правка. */
const draft = (title: string): Draft => [{ id: 's1', title, questions: [] }]

/** Ответ сохранения, который тест отпускает сам: так видно, что идёт одновременно. */
function deferred() {
  let resolve!: (value: QuestionnaireError | null) => void
  const promise = new Promise<QuestionnaireError | null>((r) => (resolve = r))
  return { promise, resolve }
}

const savedTitles = () =>
  api.saveVersionContent.mock.calls.map((call) => (call[1] as { title: string }[])[0]!.title)

function setup(initial = draft('A')) {
  return renderHook(({ value }) => useAutosave('v1', value), {
    initialProps: { value: initial },
  })
}

/** Дать отработать отложенным обещаниям. */
const settle = () => act(async () => {})

beforeEach(() => {
  vi.useFakeTimers()
  api.saveVersionContent.mockReset()
  api.saveVersionContent.mockResolvedValue(null)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useAutosave', () => {
  it('без правок ничего не сохраняет', async () => {
    const hook = setup()
    expect(hook.result.current.status).toBe('saved')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 3))
    expect(api.saveVersionContent).not.toHaveBeenCalled()
    let result: QuestionnaireError | null | undefined
    await act(async () => {
      result = await hook.result.current.flush()
    })
    expect(result).toBeNull()
    expect(api.saveVersionContent).not.toHaveBeenCalled()
  })

  it('сохраняет через паузу после последней правки, одним запросом', async () => {
    const hook = setup()
    hook.rerender({ value: draft('AB') })
    expect(hook.result.current.status).toBe('pending')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY - 1))
    // Правка до конца паузы откладывает сохранение.
    hook.rerender({ value: draft('ABC') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY - 1))
    expect(api.saveVersionContent).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(savedTitles()).toEqual(['ABC'])
    expect(api.saveVersionContent.mock.calls[0]![0]).toBe('v1')
    await settle()
    expect(hook.result.current.status).toBe('saved')
  })

  it('правки во время идущего сохранения ждут и уходят следующим запросом', async () => {
    const first = deferred()
    api.saveVersionContent.mockReturnValueOnce(first.promise)
    const hook = setup()
    hook.rerender({ value: draft('B') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    expect(hook.result.current.status).toBe('saving')

    // Две правки, пока первое сохранение идёт; пауза после них истекла.
    hook.rerender({ value: draft('BC') })
    hook.rerender({ value: draft('BCD') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2))
    expect(savedTitles()).toEqual(['B'])

    await act(async () => first.resolve(null))
    await settle()
    // Второй запрос — сразу с последней правкой, промежуточная не уходит.
    expect(savedTitles()).toEqual(['B', 'BCD'])
    expect(hook.result.current.status).toBe('saved')
  })

  it('правка во время сохранения уходит сразу после него, без новой паузы', async () => {
    const first = deferred()
    api.saveVersionContent.mockReturnValueOnce(first.promise)
    const hook = setup()
    hook.rerender({ value: draft('B') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    hook.rerender({ value: draft('BC') })
    // Сохранение ответило раньше, чем истекла пауза после второй правки.
    await act(async () => first.resolve(null))
    await settle()
    expect(savedTitles()).toEqual(['B', 'BC'])
    expect(hook.result.current.status).toBe('saved')
    // Таймер второй правки потом ничего не повторяет.
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2))
    expect(savedTitles()).toEqual(['B', 'BC'])
  })

  it('flush ждёт идущее сохранение и досохраняет последнее', async () => {
    const first = deferred()
    api.saveVersionContent.mockReturnValueOnce(first.promise)
    const hook = setup()
    hook.rerender({ value: draft('B') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    hook.rerender({ value: draft('BC') })

    let done = false
    let result: QuestionnaireError | null | undefined
    act(() => {
      void hook.result.current.flush().then((value) => {
        done = true
        result = value
      })
    })
    await settle()
    expect(done).toBe(false)
    expect(savedTitles()).toEqual(['B'])

    await act(async () => first.resolve(null))
    await settle()
    expect(done).toBe(true)
    expect(result).toBeNull()
    expect(savedTitles()).toEqual(['B', 'BC'])
    // Таймер паузы снят: лишнего запроса не будет.
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2))
    expect(savedTitles()).toEqual(['B', 'BC'])
  })

  it('flush до конца паузы сохраняет сразу и не повторяет по таймеру', async () => {
    const hook = setup()
    hook.rerender({ value: draft('B') })
    let result: QuestionnaireError | null | undefined
    await act(async () => {
      result = await hook.result.current.flush()
    })
    expect(result).toBeNull()
    expect(savedTitles()).toEqual(['B'])
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2))
    expect(savedTitles()).toEqual(['B'])
  })

  it('сбой: статус «ошибка», повтор сохраняет', async () => {
    api.saveVersionContent.mockResolvedValueOnce('network')
    const hook = setup()
    hook.rerender({ value: draft('B') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    await settle()
    expect(hook.result.current.status).toBe('error')
    expect(hook.result.current.error).toBe('network')
    // Сам по себе не повторяет.
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 5))
    expect(savedTitles()).toEqual(['B'])

    let result: QuestionnaireError | null | undefined
    await act(async () => {
      result = await hook.result.current.flush()
    })
    expect(result).toBeNull()
    expect(savedTitles()).toEqual(['B', 'B'])
    expect(hook.result.current.status).toBe('saved')
    expect(hook.result.current.error).toBeNull()
  })

  it('сбой перед публикацией: flush возвращает ошибку и не считает черновик сохранённым', async () => {
    api.saveVersionContent.mockResolvedValue('published')
    const hook = setup()
    hook.rerender({ value: draft('B') })
    let result: QuestionnaireError | null | undefined
    await act(async () => {
      result = await hook.result.current.flush()
    })
    expect(result).toBe('published')
    expect(hook.result.current.error).toBe('published')
    expect(hook.result.current.status).toBe('error')
    // Следующий flush снова пробует, а не отвечает «сохранено».
    await act(async () => {
      result = await hook.result.current.flush()
    })
    expect(result).toBe('published')
    expect(api.saveVersionContent).toHaveBeenCalledTimes(2)
  })

  it('сбой второго из двух запросов подряд: flush возвращает ошибку', async () => {
    const first = deferred()
    api.saveVersionContent.mockReturnValueOnce(first.promise).mockResolvedValue('server')
    const hook = setup()
    hook.rerender({ value: draft('B') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    hook.rerender({ value: draft('BC') })
    let result: QuestionnaireError | null | undefined
    act(() => {
      void hook.result.current.flush().then((value) => (result = value))
    })
    await act(async () => first.resolve(null))
    await settle()
    // Первое сохранение прошло, правка во время него — нет (запрос в очереди flush повторяет её).
    expect(savedTitles().slice(0, 2)).toEqual(['B', 'BC'])
    expect(savedTitles().at(-1)).toBe('BC')
    expect(result).toBe('server')
    expect(hook.result.current.status).toBe('error')
  })

  it('правка после сбоя снова уходит через паузу', async () => {
    api.saveVersionContent.mockResolvedValueOnce('network')
    const hook = setup()
    hook.rerender({ value: draft('B') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    await settle()
    expect(hook.result.current.status).toBe('error')
    hook.rerender({ value: draft('BC') })
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    await settle()
    expect(savedTitles()).toEqual(['B', 'BC'])
    expect(hook.result.current.status).toBe('saved')
  })

  it('уход со страницы до конца паузы сохраняет набранное', async () => {
    const hook = setup()
    hook.rerender({ value: draft('B') })
    hook.unmount()
    expect(savedTitles()).toEqual(['B'])
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2))
    expect(savedTitles()).toEqual(['B'])
  })

  it('cancel: несохранённое забыто, ни по таймеру, ни при уходе не сохраняется', async () => {
    const hook = setup()
    hook.rerender({ value: draft('B') })
    act(() => hook.result.current.cancel())
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2))
    hook.unmount()
    expect(api.saveVersionContent).not.toHaveBeenCalled()
  })

  it('несохранённое — браузер переспросит при закрытии вкладки', async () => {
    const hook = setup()
    const event = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(event()).toBe(false)
    hook.rerender({ value: draft('B') })
    expect(event()).toBe(true)
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY))
    await settle()
    expect(event()).toBe(false)
  })
})
