import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assignmentError, changeAssignment } from './assignments'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ getSupabase: () => ({ rpc }) }))

beforeEach(() => rpc.mockReset())

describe('ошибки смены статуса', () => {
  it.each([
    [{ code: '23514', hint: 'comment_required' }, 'comment_required'],
    [{ code: '23514', hint: 'deadline_passed' }, 'deadline_passed'],
    [{ code: '23514', hint: 'agent_required' }, 'agent_required'],
    [{ code: '23514', hint: 'invalid_transition' }, 'invalid_transition'],
    [{ code: '23514', hint: null }, 'invalid_transition'],
    [{ code: '42501' }, 'forbidden'],
    [{ code: 'P0002' }, 'not_found'],
    [{ message: 'TypeError: Failed to fetch' }, 'network'],
    [{ code: 'XX000' }, 'server'],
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
