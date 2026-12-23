import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadAgents, type TeamAgent } from './team'

// Статистика агентов (#34) в списке команды: сбой статистики не ломает список,
// numeric из базы приводится к числам.

const db = vi.hoisted(() => {
  const order = vi.fn()
  const select = vi.fn(() => ({ order }))
  const from = vi.fn(() => ({ select }))
  const rpc = vi.fn()
  return { order, select, from, rpc }
})
vi.mock('./supabase', () => ({ getSupabase: () => ({ from: db.from, rpc: db.rpc }) }))

const agent = (id: string): TeamAgent => ({
  id,
  full_name: `Агент ${id}`,
  phone: '+996000000001',
  city_id: 'c1',
  curator_id: 'k1',
  status: 'active',
  joined: true,
  invite_expires_at: null,
  task_label: null,
  task_status: null,
  visits: 3,
})

const row = (agent_id: string, over: Record<string, unknown> = {}) => ({
  agent_id,
  full_name: 'x',
  city_id: 'c1',
  curator_id: 'k1',
  visits: 3,
  overdue: 1,
  declined: 0,
  submitted: 4,
  returned: 1,
  percent: 72.5,
  compared: 3,
  bias: 10,
  label: 'generous',
  ...over,
})

function setup(stats: () => unknown) {
  db.rpc.mockImplementation((name: string) => {
    if (name === 'team_agents')
      return Promise.resolve({ data: [agent('a1'), agent('a2')], error: null })
    if (name === 'analytics_agents') return stats()
    throw new Error(`неожиданный вызов ${name}`)
  })
  db.order.mockResolvedValue({ data: [{ id: 'c1', name: 'Бишкек' }], error: null })
}

beforeEach(() => {
  db.rpc.mockReset()
  db.order.mockReset()
})

describe('loadAgents со статистикой', () => {
  it('статистика по агенту: numeric строкой приводится к числу', async () => {
    setup(() =>
      Promise.resolve({
        data: [
          row('a1', {
            percent: '72.5000000000000000',
            bias: '-10.0000000000000000',
            label: 'strict',
          }),
        ],
        error: null,
      }),
    )
    const r = await loadAgents()
    expect(r.error).toBeNull()
    const [a1, a2] = r.data!.agents
    expect(a1!.stat).toEqual({
      overdue: 1,
      declined: 0,
      submitted: 4,
      returned: 1,
      percent: 72.5,
      compared: 3,
      bias: -10,
      label: 'strict',
    })
    // Агента нет в статистике — он в списке, но без неё.
    expect(a2!.stat).toBeUndefined()
    expect(r.data!.cities).toEqual([{ id: 'c1', name: 'Бишкек' }])
  })

  it('нет принятых отчётов: процент и отклонение null остаются null, а не 0', async () => {
    setup(() =>
      Promise.resolve({
        data: [row('a1', { percent: null, bias: null, label: null, compared: 0 })],
        error: null,
      }),
    )
    const stat = (await loadAgents()).data!.agents[0]!.stat!
    expect(stat.percent).toBeNull()
    expect(stat.bias).toBeNull()
    expect(stat.label).toBeNull()
  })

  it('ноль остаётся нулём', async () => {
    setup(() => Promise.resolve({ data: [row('a1', { percent: '0', bias: 0 })], error: null }))
    const stat = (await loadAgents()).data!.agents[0]!.stat!
    expect(stat.percent).toBe(0)
    expect(stat.bias).toBe(0)
  })

  it.each([
    [
      'ошибка прав',
      () => Promise.resolve({ data: null, error: { code: '42501', message: 'нет' } }),
    ],
    ['ошибка сервера', () => Promise.resolve({ data: null, error: { code: 'XX000' } })],
    ['обрыв сети', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['пустой ответ', () => Promise.resolve({ data: null, error: null })],
  ])('%s в статистике — список агентов всё равно загружен', async (_, stats) => {
    setup(stats)
    const r = await loadAgents()
    expect(r.error).toBeNull()
    expect(r.data!.agents.map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(r.data!.agents.every((a) => a.stat === undefined)).toBe(true)
  })

  it('сбой самого списка — ошибка, даже если статистика пришла', async () => {
    db.rpc.mockImplementation((name: string) =>
      name === 'team_agents'
        ? Promise.resolve({ data: null, error: { code: '42501' } })
        : Promise.resolve({ data: [row('a1')], error: null }),
    )
    db.order.mockResolvedValue({ data: [], error: null })
    expect(await loadAgents()).toEqual({ data: null, error: 'forbidden' })
  })
})
