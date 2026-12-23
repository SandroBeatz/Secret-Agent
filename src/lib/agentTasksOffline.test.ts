import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadAgentTask, loadAgentTasks, type AgentTask } from './agentTasks'
import {
  cacheTasks,
  cacheVisit,
  cachedTasks,
  queueVisit,
  resetOfflineForTests,
  setOfflineUser,
  sync,
} from './offline'
import { visitRow, type Visit } from './visit'

// Список заданий без сети (#21, решения #76, п. 2): последний ответ сервера и черновик поверх.

const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))
vi.mock('./assignments', async (original) => ({
  ...(await original<typeof import('./assignments')>()),
  ...lifecycle,
}))

const server = vi.hoisted(() => ({
  rpc: vi.fn(),
  reportId: 'r-new',
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    rpc: server.rpc,
    from: () => ({
      upsert: () => ({
        select: () => ({
          single: () => Promise.resolve({ data: { id: server.reportId }, error: null }),
        }),
      }),
    }),
  }),
}))

const task = (id: string, status: AgentTask['status']) =>
  ({ id, status, questionnaire_version_id: 'v1' }) as AgentTask

const online = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })

const network = { message: 'TypeError: Failed to fetch' }

beforeEach(() => {
  resetOfflineForTests()
  setOfflineUser('agent-1')
  online(true)
  server.rpc.mockReset()
  lifecycle.changeAssignment.mockReset()
  lifecycle.changeAssignment.mockResolvedValue({ status: 'in_progress', error: null })
})
afterEach(() => online(true))

describe('список заданий без сети (tester)', () => {
  it('с сетью: ответ сервера ложится на телефон', async () => {
    server.rpc.mockResolvedValue({ data: [task('g1', 'accepted')], error: null })
    const result = await loadAgentTasks()
    expect(result).toMatchObject({ data: [{ id: 'g1' }], error: null })
    expect(result.offline).toBeFalsy()
    expect(cachedTasks()).toEqual([task('g1', 'accepted')])
  })

  it('телефон без сети: список из кеша, к серверу не идём', async () => {
    cacheTasks([task('g1', 'accepted'), task('g2', 'assigned')])
    online(false)
    const result = await loadAgentTasks()
    expect(server.rpc).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: null, offline: true })
    expect(result.data!.map((t) => t.id)).toEqual(['g1', 'g2'])
  })

  it('сеть «есть», но запрос оборвался: список из кеша', async () => {
    cacheTasks([task('g1', 'accepted')])
    server.rpc.mockResolvedValue({ data: null, error: network })
    const result = await loadAgentTasks()
    expect(result).toMatchObject({ data: [{ id: 'g1' }], error: null, offline: true })
  })

  it('без сети и без кеша: ошибка «нет сети»', async () => {
    online(false)
    server.rpc.mockResolvedValue({ data: null, error: network })
    expect(await loadAgentTasks()).toMatchObject({ data: null, error: 'network' })
  })

  it('отказ базы — не сеть: кеш не подставляется', async () => {
    cacheTasks([task('g1', 'accepted')])
    server.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } })
    expect(await loadAgentTasks()).toMatchObject({ data: null, error: 'forbidden' })
    server.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'boom' } })
    expect(await loadAgentTasks()).toMatchObject({ data: null, error: 'server' })
  })

  it('начатый без сети визит: задание «в работе» и в кеше, и в ответе сервера', async () => {
    online(false)
    cacheTasks([task('g1', 'accepted')])
    queueVisit(
      { task: task('g1', 'accepted'), report: null, sections: [], categories: [], answers: {} },
      visitRow(null, { waiterName: '', startedAt: '10:00', endedAt: '', guests: 1 }),
    )
    expect((await loadAgentTasks()).data![0]!.status).toBe('in_progress')
    expect((await loadAgentTask('g1')).data!.status).toBe('in_progress')
    online(true)
    // Сервер ещё не знает о начале: черновик всё равно поверх.
    server.rpc.mockResolvedValue({ data: [task('g1', 'accepted')], error: null })
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'network' })
    expect((await loadAgentTasks()).data![0]!.status).toBe('in_progress')
    expect((await loadAgentTask('g1')).data!.status).toBe('in_progress')
  })

  // Ошибка: после отправки черновик стёрт, а список на телефоне остался прежним («принято»).
  // Если сеть снова пропала до обновления списка, начатый визит выглядит не начатым.
  it('визит начат без сети и отправлен, сеть снова пропала: в списке «в работе»', async () => {
    const accepted: Visit = {
      task: task('g1', 'accepted'),
      report: null,
      sections: [],
      categories: [],
      answers: {},
    }
    online(false)
    cacheTasks([accepted.task])
    cacheVisit(accepted)
    queueVisit(
      accepted,
      visitRow(null, { waiterName: '', startedAt: '10:00', endedAt: '', guests: 1 }),
    )
    await sync('g1')
    online(true)
    await sync('g1')
    online(false)
    expect((await loadAgentTasks()).data![0]!.status).toBe('in_progress')
  })
})

describe('одно задание без сети (tester)', () => {
  it('телефон без сети: задание из кеша; чужое или неизвестное — null', async () => {
    cacheTasks([task('g1', 'returned')])
    online(false)
    expect(await loadAgentTask('g1')).toEqual({ data: task('g1', 'returned'), error: null })
    expect(await loadAgentTask('zz')).toEqual({ data: null, error: null })
    expect(server.rpc).not.toHaveBeenCalled()
  })

  it('обрыв запроса: задание из кеша', async () => {
    cacheTasks([task('g1', 'in_progress')])
    server.rpc.mockResolvedValue({ data: null, error: { message: 'Load failed' } })
    expect(await loadAgentTask('g1')).toEqual({ data: task('g1', 'in_progress'), error: null })
  })

  it('без сети и без кеша: ошибка «нет сети»', async () => {
    online(false)
    server.rpc.mockResolvedValue({ data: null, error: network })
    expect(await loadAgentTask('g1')).toEqual({ data: null, error: 'network' })
  })

  it('отказ базы: кеш не подставляется', async () => {
    cacheTasks([task('g1', 'in_progress')])
    server.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } })
    expect(await loadAgentTask('g1')).toEqual({ data: null, error: 'forbidden' })
  })

  it('кеш другого агента не виден', async () => {
    cacheTasks([task('g1', 'in_progress')])
    setOfflineUser('agent-2')
    online(false)
    server.rpc.mockResolvedValue({ data: null, error: network })
    expect(await loadAgentTask('g1')).toEqual({ data: null, error: 'network' })
    expect(await loadAgentTasks()).toMatchObject({ data: null, error: 'network' })
  })
})
