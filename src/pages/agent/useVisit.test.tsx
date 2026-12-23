import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Answer, Visit, VisitError } from '../../lib/visit'
import { resetVisitWrites, useVisit } from './useVisit'

// Автосохранение ответов (#20, решения #74, п. 2): запись по одному вопросу идёт по порядку,
// неудача видна как «Не сохранено», «Повторить» отправляет последний ответ.

const api = vi.hoisted(() => ({ loadVisit: vi.fn(), saveAnswer: vi.fn() }))
vi.mock('../../lib/visit', async (original) => ({
  ...(await original<typeof import('../../lib/visit')>()),
  ...api,
}))

const visit = (withReport = true): Visit =>
  ({
    task: { id: 'g1', status: 'in_progress' },
    report: withReport
      ? { id: 'r1', waiter_name: null, visit_started_at: null, visit_ended_at: null, guests: null }
      : null,
    sections: [],
    categories: [],
    answers: {},
  }) as unknown as Visit

const pick = (option: string | null, note: string | null = null): Answer => ({
  option_id: option,
  not_applicable: false,
  note,
})

/** Ответ базы, который тест отпускает сам: так видно, что идёт одновременно. */
function deferred() {
  let resolve!: (value: VisitError | null) => void
  const promise = new Promise<VisitError | null>((ok) => (resolve = ok))
  return { promise, resolve }
}

const settle = () => act(async () => {})

async function setup(withReport = true) {
  api.loadVisit.mockResolvedValue({ data: visit(withReport), error: null })
  const hook = renderHook(() => useVisit('g1'))
  await waitFor(() => expect(hook.result.current.load.state).toBe('ready'))
  return hook
}

const answersOf = (hook: Awaited<ReturnType<typeof setup>>) => {
  const load = hook.result.current.load
  return load.state === 'ready' ? load.visit.answers : {}
}

beforeEach(() => {
  resetVisitWrites()
  api.loadVisit.mockReset()
  api.saveAnswer.mockReset()
  api.saveAnswer.mockResolvedValue(null)
})

describe('useVisit: автосохранение', () => {
  it('ответ виден сразу и уходит в базу; статус «сохраняется» → «сохранено»', async () => {
    const save = deferred()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    const hook = await setup()
    expect(hook.result.current.save).toBe('idle')
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    expect(answersOf(hook).q1).toEqual(pick('o1'))
    expect(hook.result.current.save).toBe('saving')
    await settle()
    expect(api.saveAnswer).toHaveBeenCalledWith('r1', 'q1', pick('o1'))
    await act(async () => save.resolve(null))
    expect(hook.result.current.save).toBe('saved')
  })

  it('ввод примечания не пишет в базу на каждую букву, а уход из поля пишет итог', async () => {
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick(null, 'Д'), { persist: false }))
    act(() => hook.result.current.setAnswer('q1', pick(null, 'Долго'), { persist: false }))
    expect(api.saveAnswer).not.toHaveBeenCalled()
    act(() => hook.result.current.persist('q1'))
    await settle()
    expect(api.saveAnswer).toHaveBeenCalledTimes(1)
    expect(api.saveAnswer).toHaveBeenCalledWith('r1', 'q1', pick(null, 'Долго'))
  })

  it('без отчёта ответы в базу не пишутся', async () => {
    const hook = await setup(false)
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    act(() => hook.result.current.persist('q1'))
    await settle()
    expect(api.saveAnswer).not.toHaveBeenCalled()
  })

  it('записи одного вопроса идут по очереди: старый ответ не перезаписывает новый', async () => {
    const first = deferred()
    const second = deferred()
    api.saveAnswer.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    act(() => hook.result.current.setAnswer('q1', pick('o2')))
    await settle()
    // Вторая запись ждёт первую.
    expect(api.saveAnswer).toHaveBeenCalledTimes(1)
    await act(async () => first.resolve(null))
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
    expect(api.saveAnswer.mock.calls.map((c) => (c[2] as Answer).option_id)).toEqual(['o1', 'o2'])
    expect(hook.result.current.save).toBe('saving')
    await act(async () => second.resolve(null))
    expect(hook.result.current.save).toBe('saved')
    expect(answersOf(hook).q1).toEqual(pick('o2'))
  })

  it('разные вопросы не ждут друг друга', async () => {
    const first = deferred()
    api.saveAnswer.mockReturnValueOnce(first.promise)
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    act(() => hook.result.current.setAnswer('q2', pick('o2')))
    await settle()
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
    expect(hook.result.current.save).toBe('saving')
    await act(async () => first.resolve(null))
    expect(hook.result.current.save).toBe('saved')
  })
})

describe('useVisit: «Не сохранено» и «Повторить»', () => {
  it('неудача видна, ответ на экране остаётся, повтор отправляет его и снимает ошибку', async () => {
    api.saveAnswer.mockResolvedValueOnce('network')
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    await settle()
    expect(hook.result.current.save).toBe('failed')
    expect(answersOf(hook).q1).toEqual(pick('o1'))
    act(() => hook.result.current.retry())
    await settle()
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
    expect(api.saveAnswer).toHaveBeenLastCalledWith('r1', 'q1', pick('o1'))
    expect(hook.result.current.save).toBe('saved')
  })

  it('повтор снова не удался — снова «Не сохранено», и следующий повтор шлёт ответ ещё раз', async () => {
    api.saveAnswer.mockResolvedValueOnce('network').mockResolvedValueOnce('network')
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    await settle()
    act(() => hook.result.current.retry())
    await settle()
    expect(hook.result.current.save).toBe('failed')
    act(() => hook.result.current.retry())
    await settle()
    expect(api.saveAnswer).toHaveBeenCalledTimes(3)
    expect(hook.result.current.save).toBe('saved')
  })

  it('удачная запись другого вопроса не скрывает несохранённый ответ', async () => {
    api.saveAnswer.mockResolvedValueOnce('network')
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    await settle()
    act(() => hook.result.current.setAnswer('q2', pick('o2')))
    await settle()
    expect(hook.result.current.save).toBe('failed')
    act(() => hook.result.current.retry())
    await settle()
    // Повторяется только несохранённый вопрос.
    expect(api.saveAnswer.mock.calls.map((c) => c[1])).toEqual(['q1', 'q2', 'q1'])
    expect(hook.result.current.save).toBe('saved')
  })

  it('новый ответ на тот же вопрос заменяет несохранённый: повтор не шлёт старый', async () => {
    api.saveAnswer.mockResolvedValueOnce('network')
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    await settle()
    act(() => hook.result.current.setAnswer('q1', pick('o2')))
    await settle()
    expect(hook.result.current.save).toBe('saved')
    act(() => hook.result.current.retry())
    await settle()
    expect(api.saveAnswer.mock.calls.map((c) => (c[2] as Answer).option_id)).toEqual(['o1', 'o2'])
  })

  it('старая запись упала, а новая по тому же вопросу прошла — ошибки нет', async () => {
    const first = deferred()
    api.saveAnswer.mockReturnValueOnce(first.promise)
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    act(() => hook.result.current.setAnswer('q1', pick('o2')))
    await act(async () => first.resolve('network'))
    await settle()
    expect(hook.result.current.save).toBe('saved')
    act(() => hook.result.current.retry())
    await settle()
    expect(api.saveAnswer).toHaveBeenCalledTimes(2)
  })

  it('снятый ответ, который не удалось удалить, повтор удаляет (пустой ответ)', async () => {
    api.saveAnswer.mockResolvedValueOnce(null).mockResolvedValueOnce('network')
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    await settle()
    act(() => hook.result.current.setAnswer('q1', pick(null)))
    await settle()
    expect(hook.result.current.save).toBe('failed')
    act(() => hook.result.current.retry())
    await settle()
    expect(api.saveAnswer).toHaveBeenLastCalledWith('r1', 'q1', pick(null))
    expect(hook.result.current.save).toBe('saved')
  })

  it('«Не сохранено» и «Повторить» переживают переход на другой экран визита', async () => {
    api.saveAnswer.mockResolvedValueOnce('network')
    const first = await setup()
    act(() => first.result.current.setAnswer('q1', pick('o1')))
    await settle()
    first.unmount()
    // Сервер не знает об ответе, но следующий экран показывает его поверх загруженного.
    const second = await setup()
    expect(second.result.current.save).toBe('failed')
    expect(answersOf(second).q1).toEqual(pick('o1'))
    act(() => second.result.current.retry())
    await settle()
    expect(api.saveAnswer).toHaveBeenLastCalledWith('r1', 'q1', pick('o1'))
    expect(second.result.current.save).toBe('saved')
  })
})

describe('useVisit: переход между экранами', () => {
  it('следующий экран дожидается незаконченной записи и только потом читает отчёт', async () => {
    const save = deferred()
    api.saveAnswer.mockReturnValueOnce(save.promise)
    const first = await setup()
    act(() => first.result.current.setAnswer('q1', pick('o1')))
    await settle()
    first.unmount()
    api.loadVisit.mockClear()
    const second = renderHook(() => useVisit('g1'))
    await settle()
    expect(second.result.current.save).toBe('saving')
    expect(api.loadVisit).not.toHaveBeenCalled()
    await act(async () => save.resolve(null))
    await waitFor(() => expect(second.result.current.load.state).toBe('ready'))
    expect(api.loadVisit).toHaveBeenCalledTimes(1)
    expect(second.result.current.save).toBe('saved')
  })

  it('записи разных заданий не смешиваются', async () => {
    api.saveAnswer.mockResolvedValueOnce('network')
    const hook = await setup()
    act(() => hook.result.current.setAnswer('q1', pick('o1')))
    await settle()
    hook.unmount()
    api.loadVisit.mockResolvedValue({ data: visit(), error: null })
    const other = renderHook(() => useVisit('g2'))
    await waitFor(() => expect(other.result.current.load.state).toBe('ready'))
    expect(other.result.current.save).toBe('idle')
    expect(answersOf(other as never).q1).toBeUndefined()
  })

  it('примечание можно записать явным значением, не дожидаясь перерисовки', async () => {
    const hook = await setup()
    act(() => hook.result.current.persist('q1', pick(null, 'Долго ждали')))
    await settle()
    expect(api.saveAnswer).toHaveBeenCalledWith('r1', 'q1', pick(null, 'Долго ждали'))
  })
})
