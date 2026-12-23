import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTask } from './agentTasks'
import {
  cacheVisit,
  cachedVisit,
  clearOffline,
  draftOf,
  pendingCount,
  queueAnswer,
  queueVisit,
  resetOfflineForTests,
  retryRejected,
  setOfflineUser,
  sync,
  syncState,
  tasksWithDrafts,
  withDraft,
} from './offline'
import { visitRow, type Visit } from './visit'

// Черновик на телефоне и его отправка (#21).

const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))
vi.mock('./assignments', async (original) => ({
  ...(await original<typeof import('./assignments')>()),
  ...lifecycle,
}))

interface Call {
  table: string
  op: string
  values?: Record<string, unknown>
}

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  /** Ошибка следующих запросов: сеть или отказ базы. */
  error: null as { code?: string; message?: string } | null,
  reportId: 'r-new',
  /** Отчёт, который вернёт select по заданию. */
  existing: null as { id: string } | null,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const result = () => Promise.resolve({ error: db.error })
      const filter = {
        eq: () => filter,
        maybeSingle: () => Promise.resolve({ data: db.existing, error: db.error }),
        then: (resolve: (v: unknown) => unknown) => result().then(resolve),
      }
      return {
        upsert: (values: Record<string, unknown>) => {
          db.calls.push({ table, op: 'upsert', values })
          const done = result()
          return Object.assign(done, {
            select: () => ({
              single: () =>
                Promise.resolve(
                  db.error
                    ? { data: null, error: db.error }
                    : { data: { id: db.reportId }, error: null },
                ),
            }),
          })
        },
        delete: () => {
          db.calls.push({ table, op: 'delete' })
          return filter
        },
        select: () => filter,
      }
    },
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

const yes = { option_id: 'o2', not_applicable: false, note: null }
const no = { option_id: 'o1', not_applicable: false, note: null }

const online = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })

beforeEach(() => {
  resetOfflineForTests()
  setOfflineUser('agent-1')
  online(true)
  db.calls = []
  db.error = null
  db.existing = null
  lifecycle.changeAssignment.mockReset()
  lifecycle.changeAssignment.mockResolvedValue({ status: 'in_progress', error: null })
})
afterEach(() => online(true))

describe('черновик ответов', () => {
  it('без сети ответ остаётся на телефоне и виден поверх сервера', async () => {
    online(false)
    cacheVisit(visit({ answers: { x1: no } }))
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(db.calls).toEqual([])
    expect(syncState('g1')).toBe('local')
    expect(pendingCount()).toBe(1)
    expect(withDraft(cachedVisit('g1')!).answers.x1).toEqual(yes)
  })

  it('появилась сеть — ответ уходит, черновик пуст, кеш обновлён', async () => {
    cacheVisit(visit())
    online(false)
    queueAnswer('g1', 'x1', yes)
    online(true)
    await sync('g1')
    expect(db.calls).toEqual([
      {
        table: 'answers',
        op: 'upsert',
        values: expect.objectContaining({ report_id: 'r1', option_id: 'o2' }),
      },
    ])
    expect(pendingCount()).toBe(0)
    expect(syncState('g1')).toBe('saved')
    expect(cachedVisit('g1')!.answers.x1).toEqual(yes)
  })

  it('обрыв сети при отправке — ответ остаётся в черновике', async () => {
    cacheVisit(visit())
    db.error = { message: 'TypeError: Failed to fetch' }
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(draftOf('g1').answers.x1?.answer).toEqual(yes)
    expect(syncState('g1')).toBe('local')
  })

  it('отказ базы — отправка останавливается до «Повторить»', async () => {
    cacheVisit(visit())
    db.error = { code: '42501', message: 'denied' }
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(syncState('g1')).toBe('rejected')
    expect(draftOf('g1').rejected).toBe('forbidden')
    db.calls = []
    await sync('g1')
    expect(db.calls).toEqual([])
    db.error = null
    retryRejected('g1')
    await sync('g1')
    expect(pendingCount()).toBe(0)
  })

  it('новый ответ во время отправки не теряется', async () => {
    cacheVisit(visit())
    let release: () => void = () => {}
    db.error = null
    const sending = new Promise<void>((resolve) => (release = resolve))
    const original = db.calls.push.bind(db.calls)
    db.calls.push = (...items: Call[]) => {
      const n = original(...items)
      // Пока первая запись в пути, агент меняет ответ.
      if (items[0]?.values?.option_id === 'o2') queueAnswer('g1', 'x1', no)
      return n
    }
    queueAnswer('g1', 'x1', yes)
    release()
    await sending
    await sync('g1')
    expect(draftOf('g1').answers.x1).toBeUndefined()
    expect(db.calls.at(-1)?.values?.option_id).toBe('o1')
    expect(cachedVisit('g1')!.answers.x1).toEqual(no)
  })

  it('пустой ответ удаляется на сервере', async () => {
    cacheVisit(visit())
    queueAnswer('g1', 'x1', { option_id: null, not_applicable: false, note: '  ' })
    await sync('g1')
    expect(db.calls).toEqual([{ table: 'answers', op: 'delete' }])
  })

  it('отчёта в кеше нет — id берётся с сервера, а если отчёта нет, ответы ждут', async () => {
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(db.calls).toEqual([])
    expect(pendingCount()).toBe(1)
    db.existing = { id: 'r9' }
    await sync('g1')
    expect(db.calls[0]?.values).toMatchObject({ report_id: 'r9' })
  })
})

describe('начало визита без сети', () => {
  const row = visitRow(
    null,
    { waiterName: ' Айбек ', startedAt: '13:05', endedAt: '', guests: 3 },
    new Date('2026-12-23T08:00:00Z'),
  )

  it('задание сразу «в работе», отчёт — из черновика', () => {
    online(false)
    const accepted = visit({ task: task('accepted'), report: null })
    cacheVisit(accepted)
    queueVisit(accepted, row)
    const shown = withDraft(cachedVisit('g1')!)
    expect(shown.task.status).toBe('in_progress')
    expect(shown.report).toMatchObject({ waiter_name: 'Айбек', guests: 3 })
    expect(tasksWithDrafts([task('accepted')])[0]!.status).toBe('in_progress')
  })

  it('при связи: сначала «в работу» с тем же request, потом отчёт, потом ответы в новый отчёт', async () => {
    online(false)
    const accepted = visit({ task: task('accepted'), report: null })
    cacheVisit(accepted)
    queueVisit(accepted, row)
    queueAnswer('g1', 'x1', yes)
    const request = draftOf('g1').visit!.request
    online(true)
    await sync('g1')
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith('g1', 'start', { request })
    expect(db.calls.map((c) => `${c.table}.${c.op}`)).toEqual(['reports.upsert', 'answers.upsert'])
    expect(db.calls[0]!.values).toMatchObject({ assignment_id: 'g1', waiter_name: 'Айбек' })
    expect(db.calls[1]!.values).toMatchObject({ report_id: 'r-new' })
    expect(pendingCount()).toBe(0)
    expect(cachedVisit('g1')!.task.status).toBe('in_progress')
  })

  it('уже «в работе» на другом устройстве — не ошибка', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'invalid_transition' })
    const accepted = visit({ task: task('accepted'), report: null })
    cacheVisit(accepted)
    queueVisit(accepted, row)
    await sync('g1')
    expect(db.calls).toHaveLength(1)
    expect(pendingCount()).toBe(0)
  })

  it('срок прошёл — визит не начат, причина видна', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'deadline_passed' })
    const accepted = visit({ task: task('accepted'), report: null })
    queueVisit(accepted, row)
    await sync('g1')
    expect(db.calls).toEqual([])
    expect(draftOf('g1').rejected).toBe('deadline_passed')
  })
})

describe('хранилище агента', () => {
  it('черновики разных агентов не смешиваются, выход стирает только свои', () => {
    online(false)
    queueAnswer('g1', 'x1', yes)
    setOfflineUser('agent-2')
    expect(pendingCount()).toBe(0)
    queueAnswer('g1', 'x1', no)
    clearOffline()
    expect(pendingCount()).toBe(0)
    setOfflineUser('agent-1')
    expect(pendingCount()).toBe(1)
  })
})
