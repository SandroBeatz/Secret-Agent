import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assignmentError, changeAssignment } from './assignments'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ getSupabase: () => ({ rpc }) }))

beforeEach(() => {
  rpc.mockReset()
  // Паузы между повторами в тестах не ждём.
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 })
})

describe('ошибки смены статуса', () => {
  it.each([
    [{ code: '23514', hint: 'comment_required' }, 'comment_required'],
    [{ code: '23514', hint: 'deadline_passed' }, 'deadline_passed'],
    [{ code: '23514', hint: 'agent_required' }, 'agent_required'],
    [{ code: '23514', hint: 'invalid_transition' }, 'invalid_transition'],
    // Прочие проверки базы (агент отключён, чужой куратор) — не «статус изменился».
    [{ code: '23514', hint: null }, 'invalid'],
    [{ code: '42501' }, 'forbidden'],
    [{ code: 'P0002' }, 'not_found'],
    [{ message: 'TypeError: Failed to fetch' }, 'network'],
    [{ code: 'XX000' }, 'server'],
    // Так postgrest-js описывает обрыв связи: «<имя>: <сообщение>», code — пустая строка.
    [{ code: '', message: 'TypeError: Failed to fetch' }, 'network'],
    [
      { code: '', message: 'TypeError: NetworkError when attempting to fetch resource.' },
      'network',
    ],
    // Safari и PWA на iPhone (SPEC, раздел 10) пишут «Load failed».
    [{ code: '', message: 'TypeError: Load failed' }, 'network'],
    // Код от базы с похожим текстом — не сеть.
    [{ code: '23505', message: 'network_id duplicate' }, 'conflict'],
  ])('%o → %s', (error, expected) => {
    expect(assignmentError(error)).toBe(expected)
  })
})

describe('changeAssignment', () => {
  it('передаёт действие, комментарий и агента', async () => {
    rpc.mockResolvedValue({ data: 'declined', error: null })
    expect(await changeAssignment('t1', 'decline', { comment: 'Заболел' })).toEqual({
      status: 'declined',
      error: null,
    })
    expect(rpc).toHaveBeenCalledWith('change_assignment', {
      assignment: 't1',
      action: 'decline',
      comment: 'Заболел',
      agent: undefined,
      request: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
  })

  it('при обрыве связи повторяет с тем же id запроса', async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } })
      .mockResolvedValueOnce({ data: 'accepted', error: null })
    expect(await changeAssignment('t1', 'accept')).toEqual({ status: 'accepted', error: null })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc.mock.calls[0]![1].request).toBe(rpc.mock.calls[1]![1].request)
  })

  it('отказ базы не повторяет; сеть — не больше трёх попыток', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
    expect(await changeAssignment('t1', 'accept')).toEqual({ status: null, error: 'forbidden' })
    expect(rpc).toHaveBeenCalledTimes(1)
    rpc.mockReset().mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } })
    expect(await changeAssignment('t1', 'accept')).toEqual({ status: null, error: 'network' })
    expect(rpc).toHaveBeenCalledTimes(3)
  })
})

describe('changeAssignment: повторы', () => {
  it('каждый новый вызов — новый id запроса', async () => {
    rpc.mockResolvedValue({ data: 'accepted', error: null })
    await changeAssignment('t1', 'accept')
    await changeAssignment('t1', 'accept')
    expect(rpc.mock.calls[0]![1].request).not.toBe(rpc.mock.calls[1]![1].request)
  })

  it('все три попытки идут с одним id и теми же параметрами', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '', message: 'TypeError: Failed to fetch' },
    })
    await changeAssignment('t1', 'assign', { agent: 'a2', comment: 'x' })
    expect(rpc).toHaveBeenCalledTimes(3)
    const [first, ...rest] = rpc.mock.calls.map((call) => call[1])
    for (const args of rest) expect(args).toEqual(first)
  })

  it('после обрыва связи ответ базы с отказом — конечный, без новых попыток', async () => {
    rpc
      .mockResolvedValueOnce({
        data: null,
        error: { code: '', message: 'TypeError: Failed to fetch' },
      })
      .mockResolvedValueOnce({ data: null, error: { code: '23514', hint: 'invalid_transition' } })
    expect(await changeAssignment('t1', 'accept')).toEqual({
      status: null,
      error: 'invalid_transition',
    })
    expect(rpc).toHaveBeenCalledTimes(2)
  })
})

describe('повтор действия', () => {
  it('экран может передать свой id запроса: «Повторить» не станет вторым действием', async () => {
    rpc.mockResolvedValue({ data: 'accepted', error: null })
    await changeAssignment('t1', 'accept', { request: 'r-1' })
    await changeAssignment('t1', 'accept', { request: 'r-1' })
    expect(rpc.mock.calls.map((c) => (c[1] as { request: string }).request)).toEqual(['r-1', 'r-1'])
  })

  it('между попытками пауза, а не три запроса подряд', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '', message: 'TypeError: Load failed' } })
    const started = Date.now()
    expect(await changeAssignment('t1', 'accept')).toEqual({ status: null, error: 'network' })
    expect(rpc).toHaveBeenCalledTimes(3)
    expect(Date.now() - started).toBeGreaterThanOrEqual(3000)
  })
})
