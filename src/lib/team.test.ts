import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deactivateCurator, setActive, teamError } from './team'

const db = vi.hoisted(() => {
  const select = vi.fn()
  const eq = vi.fn(() => ({ select }))
  const update = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ update }))
  const rpc = vi.fn()
  return { select, eq, update, from, rpc }
})
vi.mock('./supabase', () => ({ getSupabase: () => ({ from: db.from, rpc: db.rpc }) }))

beforeEach(() => {
  db.select.mockReset()
  db.rpc.mockReset()
  db.from.mockClear()
  db.update.mockClear()
  db.eq.mockClear()
})

describe('ошибки команды', () => {
  it.each([
    [{ code: '23514', hint: 'agent_busy' }, 'agent_busy'],
    [{ code: '23514', hint: 'successor_required' }, 'successor_required'],
    [{ code: '23514', hint: 'successor_invalid' }, 'successor_invalid'],
    [{ code: '23514', hint: 'already_deactivated' }, 'already_deactivated'],
    // Чужая подсказка или проверка без подсказки — не одна из известных причин.
    [{ code: '23514', hint: 'invalid_transition' }, 'server'],
    [{ code: '23514', hint: null }, 'server'],
    // Подсказка без кода проверки не доверяется.
    [{ code: '42501', hint: 'agent_busy' }, 'forbidden'],
    [{ code: '42501' }, 'forbidden'],
    [{ code: 'P0002' }, 'not_found'],
    [{ code: '', message: 'TypeError: Failed to fetch' }, 'network'],
    [{ message: 'TypeError: Load failed' }, 'network'],
    [{ code: '23505', message: 'network duplicate' }, 'server'],
    [{ code: 'XX000' }, 'server'],
  ])('%o → %s', (error, expected) => {
    expect(teamError(error)).toBe(expected)
  })
})

describe('setActive', () => {
  it('отключает агента обновлением статуса', async () => {
    db.select.mockResolvedValue({ data: [{ id: 'a1' }], error: null })
    expect(await setActive('a1', false)).toBeNull()
    expect(db.from).toHaveBeenCalledWith('profiles')
    expect(db.update).toHaveBeenCalledWith({ status: 'deactivated' })
    expect(db.eq).toHaveBeenCalledWith('id', 'a1')
  })

  it('включает обратно', async () => {
    db.select.mockResolvedValue({ data: [{ id: 'a1' }], error: null })
    expect(await setActive('a1', true)).toBeNull()
    expect(db.update).toHaveBeenCalledWith({ status: 'active' })
  })

  it('строка не обновилась (чужой агент скрыт правами) — «не найден», а не успех', async () => {
    db.select.mockResolvedValue({ data: [], error: null })
    expect(await setActive('a1', false)).toBe('not_found')
  })

  it('агент в середине визита', async () => {
    db.select.mockResolvedValue({ data: null, error: { code: '23514', hint: 'agent_busy' } })
    expect(await setActive('a1', false)).toBe('agent_busy')
  })
})

describe('deactivateCurator', () => {
  it('с преемником', async () => {
    db.rpc.mockResolvedValue({ data: null, error: null })
    expect(await deactivateCurator('k1', 'k2')).toBeNull()
    expect(db.rpc).toHaveBeenCalledWith('deactivate_curator', { curator: 'k1', successor: 'k2' })
  })

  it('без преемника параметр не передаётся (в базе — значение по умолчанию)', async () => {
    db.rpc.mockResolvedValue({ data: null, error: null })
    await deactivateCurator('k1', null)
    expect(db.rpc).toHaveBeenCalledWith('deactivate_curator', {
      curator: 'k1',
      successor: undefined,
    })
  })

  it('ошибки базы переводятся в коды экрана', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: '23514', hint: 'successor_required' } })
    expect(await deactivateCurator('k1', null)).toBe('successor_required')
    db.rpc.mockResolvedValue({ data: null, error: { code: '23514', hint: 'already_deactivated' } })
    expect(await deactivateCurator('k1', 'k2')).toBe('already_deactivated')
  })
})
