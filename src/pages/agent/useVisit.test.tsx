import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTask } from '../../lib/agentTasks'
import {
  cacheVisit,
  cachedVisit,
  draftOf,
  queueAnswer,
  queueVisit,
  resetOfflineForTests,
  setOfflineUser,
  sync,
} from '../../lib/offline'
import { visitRow, type Answer, type Visit, type VisitError } from '../../lib/visit'
import { useVisit } from './useVisit'

// Экран визита без сети (#21, решения #76, п. 2, 5, 7): загрузка из кеша, черновик поверх.

const api = vi.hoisted(() => ({ loadVisit: vi.fn() }))
vi.mock('../../lib/visit', async (original) => ({
  ...(await original<typeof import('../../lib/visit')>()),
  ...api,
}))

const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))
vi.mock('../../lib/assignments', async (original) => ({
  ...(await original<typeof import('../../lib/assignments')>()),
  ...lifecycle,
}))

const db = vi.hoisted(() => ({
  /** Пока не null, записи ждут. */
  gate: null as Promise<void> | null,
  writes: [] as string[],
}))
vi.mock('../../lib/supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => ({
      upsert: () => {
        db.writes.push(table)
        const done = (db.gate ?? Promise.resolve()).then(() => ({ error: null }))
        return Object.assign(done, {
          select: () => ({
            single: () => done.then(() => ({ data: { id: 'r-new' }, error: null })),
          }),
        })
      },
    }),
  }),
}))

const task = (status: AgentTask['status'] = 'in_progress') =>
  ({ id: 'g1', status, questionnaire_version_id: 'v1' }) as AgentTask

const visit = (patch: Partial<Visit> = {}): Visit => ({
  task: task(),
  report: { id: 'r1', waiter_name: null, visit_started_at: null, visit_ended_at: null, guests: 2 },
  sections: [],
  categories: [],
  answers: {},
  ...patch,
})

const yes: Answer = { option_id: 'o2', not_applicable: false, note: null }
const no: Answer = { option_id: 'o1', not_applicable: false, note: null }

const online = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })

const fail = (error: VisitError) => ({ data: null, error })

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((ok) => (resolve = ok))
  return { promise, resolve }
}

async function open() {
  const hook = renderHook(() => useVisit('g1'))
  await waitFor(() => expect(hook.result.current.load.state).not.toBe('loading'))
  return hook
}

const shown = (hook: Awaited<ReturnType<typeof open>>) => {
  const load = hook.result.current.load
  if (load.state !== 'ready') throw new Error(`Визит не загружен: ${load.state}`)
  return load
}

beforeEach(() => {
  resetOfflineForTests()
  setOfflineUser('agent-1')
  online(true)
  db.gate = null
  db.writes = []
  api.loadVisit.mockReset()
  lifecycle.changeAssignment.mockReset()
  lifecycle.changeAssignment.mockResolvedValue({ status: 'in_progress', error: null })
})
afterEach(() => online(true))

describe('useVisit без сети (tester)', () => {
  it('телефон без сети: визит из кеша с черновиком, к серверу не идём', async () => {
    cacheVisit(visit({ answers: { x1: no, x2: no } }))
    online(false)
    queueAnswer('g1', 'x1', yes)
    const hook = await open()
    expect(api.loadVisit).not.toHaveBeenCalled()
    expect(shown(hook)).toMatchObject({ offline: true, visit: { answers: { x1: yes, x2: no } } })
    expect(hook.result.current.online).toBe(false)
    expect(hook.result.current.save).toBe('local')
  })

  it('сеть «есть», но загрузка оборвалась: визит из кеша с черновиком', async () => {
    cacheVisit(visit())
    online(false)
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    online(true)
    api.loadVisit.mockResolvedValue(fail('network'))
    const hook = await open()
    expect(api.loadVisit).toHaveBeenCalledTimes(1)
    expect(shown(hook)).toMatchObject({ offline: true, visit: { answers: { x1: yes } } })
  })

  it('без сети и без кеша: ошибка «нет сети»', async () => {
    online(false)
    api.loadVisit.mockResolvedValue(fail('network'))
    const hook = await open()
    expect(hook.result.current.load).toEqual({ state: 'error', error: 'network' })
  })

  it('отказ сервера — не сеть: кеш не подставляется', async () => {
    cacheVisit(visit())
    api.loadVisit.mockResolvedValue(fail('forbidden'))
    const hook = await open()
    expect(hook.result.current.load).toEqual({ state: 'error', error: 'forbidden' })
  })

  it('с сетью: ответ сервера ложится в кеш, черновик поверх', async () => {
    online(false)
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    online(true)
    // Черновик уйдёт при загрузке; держим запись, чтобы увидеть наложение.
    db.gate = new Promise(() => {})
    api.loadVisit.mockResolvedValue({ data: visit({ answers: { x1: no, x2: no } }), error: null })
    const hook = await open()
    expect(shown(hook)).toMatchObject({ offline: false, visit: { answers: { x1: yes, x2: no } } })
    expect(cachedVisit('g1')!.answers).toEqual({ x1: no, x2: no })
  })

  it('ответ без сети: виден сразу, лежит в черновике и переживает закрытие экрана', async () => {
    cacheVisit(visit())
    online(false)
    const hook = await open()
    act(() => hook.result.current.setAnswer('x1', yes))
    expect(shown(hook).visit.answers.x1).toEqual(yes)
    expect(draftOf('g1').answers.x1?.answer).toEqual(yes)
    hook.unmount()
    const again = await open()
    expect(shown(again).visit.answers.x1).toEqual(yes)
    expect(again.result.current.save).toBe('local')
  })

  it('примечание при вводе не пишется в черновик, уход из поля — пишется', async () => {
    cacheVisit(visit())
    online(false)
    const hook = await open()
    act(() => hook.result.current.setAnswer('x1', { ...yes, note: 'Д' }, { persist: false }))
    expect(draftOf('g1').answers.x1).toBeUndefined()
    act(() => hook.result.current.persist('x1', { ...yes, note: 'Долго' }))
    expect(draftOf('g1').answers.x1?.answer.note).toBe('Долго')
  })

  it('начатый без сети визит открывается «в работе» с отчётом из черновика', async () => {
    const accepted = visit({ task: task('accepted'), report: null })
    cacheVisit(accepted)
    online(false)
    queueVisit(
      accepted,
      visitRow(null, { waiterName: 'Официант', startedAt: '10:00', endedAt: '', guests: 2 }),
    )
    const hook = await open()
    expect(shown(hook).visit.task.status).toBe('in_progress')
    expect(shown(hook).visit.report).toMatchObject({ waiter_name: 'Официант', guests: 2 })
  })
})

describe('useVisit: загрузка во время отправки (tester)', () => {
  // Следующий экран читает сервер, пока предыдущий ещё отправляет. Снимок сервера сделан
  // до записи, а черновик к его приходу уже стёрт: отправленное не должно пропасть с экрана.

  it('ответ отправлен, пока шла загрузка: на экране он есть', async () => {
    cacheVisit(visit())
    const loading = deferred<{ data: Visit; error: null }>()
    api.loadVisit.mockReturnValue(loading.promise)
    const hook = renderHook(() => useVisit('g1'))
    await waitFor(() => expect(api.loadVisit).toHaveBeenCalled())
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(draftOf('g1').answers).toEqual({})
    // Снимок сделан до записи ответа.
    await act(async () => loading.resolve({ data: visit(), error: null }))
    expect(shown(hook).visit.answers.x1).toEqual(yes)
  })

  // Ошибка: начало визита записано, пока экран разделов грузился; снимок сервера без отчёта,
  // черновик уже пуст — экран считает визит не начатым и отправляет обратно на форму начала.
  it('начало визита отправлено, пока шла загрузка: отчёт на экране есть', async () => {
    const accepted = visit({ task: task('accepted'), report: null })
    cacheVisit(accepted)
    const loading = deferred<{ data: Visit; error: null }>()
    api.loadVisit.mockReturnValue(loading.promise)
    const hook = renderHook(() => useVisit('g1'))
    await waitFor(() => expect(api.loadVisit).toHaveBeenCalled())
    queueVisit(
      accepted,
      visitRow(null, { waiterName: 'Официант', startedAt: '10:00', endedAt: '', guests: 2 }),
    )
    await sync('g1')
    expect(draftOf('g1').visit).toBeUndefined()
    await act(async () => loading.resolve({ data: accepted, error: null }))
    expect(shown(hook).visit.report).toMatchObject({ id: 'r-new', waiter_name: 'Официант' })
  })
})
