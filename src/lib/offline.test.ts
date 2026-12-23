import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTask } from './agentTasks'
import {
  cacheTasks,
  cacheVisit,
  cachedTasks,
  cachedVisit,
  clearOffline,
  draftOf,
  pendingCount,
  pendingTasks,
  prefetchVisits,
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
  /** Ошибка отдельного запроса (по таблице, операции и значениям); иначе — error. */
  fail: null as ((call: Call) => { code?: string; message?: string } | null | undefined) | null,
  /** Пока не null, запись ждёт: так видно, что происходит во время отправки. */
  gate: null as Promise<void> | null,
  reportId: 'r-new',
  /** Отчёт, который вернёт select по заданию. */
  existing: null as { id: string } | null,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const wait = () => db.gate ?? Promise.resolve()
      const errorOf = (call: Call) => db.fail?.(call) ?? db.error
      const filterFor = (call: Call | null) => {
        const filter = {
          eq: () => filter,
          maybeSingle: () => Promise.resolve({ data: db.existing, error: db.error }),
          then: (resolve: (v: unknown) => unknown) =>
            wait()
              .then(() => ({ error: call ? errorOf(call) : db.error }))
              .then(resolve),
        }
        return filter
      }
      return {
        upsert: (values: Record<string, unknown>) => {
          const call: Call = { table, op: 'upsert', values }
          db.calls.push(call)
          const done = wait().then(() => ({ error: errorOf(call) }))
          return Object.assign(done, {
            select: () => ({
              single: () =>
                wait().then(() => {
                  const error = errorOf(call)
                  return error ? { data: null, error } : { data: { id: db.reportId }, error: null }
                }),
            }),
          })
        },
        delete: () => {
          const call: Call = { table, op: 'delete' }
          db.calls.push(call)
          return filterFor(call)
        },
        select: () => filterFor(null),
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
  db.fail = null
  db.gate = null
  db.reportId = 'r-new'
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

// ─── Проверки tester (#21, решения #76) ─────────────────────────────────────────

/** Дождаться отправок, запущенных без сети (они ничего не шлют), и вернуть сеть. */
async function reconnect() {
  await Promise.all(pendingTasks().map((id) => sync(id)))
  online(true)
}

describe('офлайн (tester): отправка по шагам', () => {
  const row = visitRow(
    null,
    { waiterName: 'Официант', startedAt: '13:05', endedAt: '14:10', guests: 2 },
    new Date('2026-12-23T08:00:00Z'),
  )
  const accepted = () => visit({ task: task('accepted'), report: null })
  const network = { message: 'TypeError: Failed to fetch' }
  const steps = () => db.calls.map((c) => `${c.table}.${c.op}`)

  beforeEach(() => {
    // Переход «в работу» пишется в тот же журнал, что и запросы к таблицам: виден порядок.
    lifecycle.changeAssignment.mockImplementation(async () => {
      db.calls.push({ table: 'assignments', op: 'start' })
      return { status: 'in_progress', error: null }
    })
  })

  /** Начать визит и ответить на два вопроса без сети, затем вернуть сеть. */
  async function offlineVisit() {
    online(false)
    cacheVisit(accepted())
    queueVisit(accepted(), row)
    queueAnswer('g1', 'x1', yes)
    queueAnswer('g1', 'x2', no)
    await reconnect()
  }

  it('порядок: «в работу» → отчёт → ответы; всё ушло, кеш обновлён', async () => {
    await offlineVisit()
    expect(pendingCount()).toBe(3)
    await sync('g1')
    expect(steps()).toEqual([
      'assignments.start',
      'reports.upsert',
      'answers.upsert',
      'answers.upsert',
    ])
    expect(db.calls.slice(2).map((c) => c.values?.report_id)).toEqual(['r-new', 'r-new'])
    expect(pendingCount()).toBe(0)
    expect(pendingTasks()).toEqual([])
    expect(syncState('g1')).toBe('saved')
    const cached = cachedVisit('g1')!
    expect(cached.task.status).toBe('in_progress')
    expect(cached.report).toMatchObject({ id: 'r-new', waiter_name: 'Официант', guests: 2 })
    expect(cached.answers).toEqual({ x1: yes, x2: no })
  })

  it('обрыв на «в работу»: ничего не записано, повтор с тем же request', async () => {
    await offlineVisit()
    const request = draftOf('g1').visit!.request
    lifecycle.changeAssignment.mockResolvedValueOnce({ status: null, error: 'network' })
    await sync('g1')
    expect(db.calls).toEqual([])
    expect(draftOf('g1').visit).toMatchObject({ start: true, request })
    expect(draftOf('g1').rejected).toBeUndefined()
    expect(pendingCount()).toBe(3)
    expect(syncState('g1')).toBe('local')
    await sync('g1')
    expect(lifecycle.changeAssignment).toHaveBeenLastCalledWith('g1', 'start', { request })
    expect(pendingCount()).toBe(0)
  })

  it('обрыв на записи отчёта: ответы не уходят, «в работу» повторяется с тем же request', async () => {
    await offlineVisit()
    const request = draftOf('g1').visit!.request
    db.fail = (call) => (call.table === 'reports' ? network : null)
    await sync('g1')
    expect(steps()).toEqual(['assignments.start', 'reports.upsert'])
    expect(draftOf('g1').visit).toMatchObject({ start: true, request, row })
    expect(Object.keys(draftOf('g1').answers)).toEqual(['x1', 'x2'])
    expect(draftOf('g1').rejected).toBeUndefined()
    db.fail = null
    db.calls = []
    await sync('g1')
    expect(lifecycle.changeAssignment).toHaveBeenCalledTimes(2)
    for (const call of lifecycle.changeAssignment.mock.calls)
      expect(call).toEqual(['g1', 'start', { request }])
    expect(steps()).toEqual([
      'assignments.start',
      'reports.upsert',
      'answers.upsert',
      'answers.upsert',
    ])
    expect(pendingCount()).toBe(0)
  })

  it('обрыв на ответах: начало визита не повторяется, ответы идут в записанный отчёт', async () => {
    await offlineVisit()
    db.fail = (call) => (call.table === 'answers' ? network : null)
    await sync('g1')
    expect(draftOf('g1').visit).toBeUndefined()
    expect(Object.keys(draftOf('g1').answers)).toEqual(['x1', 'x2'])
    expect(cachedVisit('g1')!.report?.id).toBe('r-new')
    db.fail = null
    db.calls = []
    await sync('g1')
    expect(lifecycle.changeAssignment).toHaveBeenCalledTimes(1)
    expect(steps()).toEqual(['answers.upsert', 'answers.upsert'])
    expect(db.calls.map((c) => c.values?.report_id)).toEqual(['r-new', 'r-new'])
    expect(pendingCount()).toBe(0)
  })

  it('обрыв посреди ответов: ушедший ответ убран из черновика, остальные ждут', async () => {
    cacheVisit(visit())
    online(false)
    queueAnswer('g1', 'x1', yes)
    queueAnswer('g1', 'x2', no)
    await reconnect()
    db.fail = (call) => (call.values?.question_id === 'x2' ? network : null)
    await sync('g1')
    expect(Object.keys(draftOf('g1').answers)).toEqual(['x2'])
    expect(cachedVisit('g1')!.answers).toEqual({ x1: yes })
    expect(syncState('g1')).toBe('local')
    db.fail = null
    db.calls = []
    await sync('g1')
    expect(db.calls.map((c) => c.values?.question_id)).toEqual(['x2'])
    expect(pendingCount()).toBe(0)
  })

  it('сеть пропала во время записи отчёта: ошибка без «Failed to fetch» — обрыв, а не отказ', async () => {
    const accepted = visit({ task: task('accepted'), report: null })
    cacheVisit(accepted)
    online(false)
    queueVisit(accepted, row)
    await reconnect()
    db.fail = () => {
      online(false)
      return { message: 'unexpected end of stream' }
    }
    await sync('g1')
    expect(draftOf('g1').rejected).toBeUndefined()
    expect(syncState('g1')).toBe('local')
  })

  // Ошибка: шаг ответов определяет обрыв только по тексту ошибки (visitError), а шаг отчёта —
  // ещё и по navigator.onLine. Ответ, упавший при пропавшей сети, становится «отказом сервера».
  it('сеть пропала во время записи ответа: ошибка без «Failed to fetch» — обрыв, а не отказ', async () => {
    cacheVisit(visit())
    online(false)
    queueAnswer('g1', 'x1', yes)
    await reconnect()
    db.fail = () => {
      online(false)
      return { message: 'unexpected end of stream' }
    }
    await sync('g1')
    expect(draftOf('g1').rejected).toBeUndefined()
    expect(syncState('g1')).toBe('local')
  })

  it('без сети отправка даже не начинается', async () => {
    await offlineVisit()
    online(false)
    await sync('g1')
    expect(lifecycle.changeAssignment).not.toHaveBeenCalled()
    expect(db.calls).toEqual([])
  })
})

describe('офлайн (tester): отказ сервера', () => {
  const row = visitRow(
    null,
    { waiterName: '', startedAt: '13:05', endedAt: '', guests: 4 },
    new Date('2026-12-23T08:00:00Z'),
  )
  const accepted = () => visit({ task: task('accepted'), report: null })

  it('отчёт не записан (нет прав): ответы не уходят, черновик целиком остаётся', async () => {
    cacheVisit(accepted())
    online(false)
    queueVisit(accepted(), row)
    queueAnswer('g1', 'x1', yes)
    await reconnect()
    db.fail = (call) => (call.table === 'reports' ? { code: '42501', message: 'rls' } : null)
    await sync('g1')
    expect(db.calls.map((c) => c.table)).toEqual(['reports'])
    expect(syncState('g1')).toBe('rejected')
    expect(draftOf('g1')).toMatchObject({ rejected: 'forbidden', visit: { row } })
    expect(draftOf('g1').answers.x1?.answer).toEqual(yes)
    expect(pendingTasks()).toEqual(['g1'])
  })

  it('сбой шлюза (ответ без кода) — не отказ: черновик ждёт и уходит при повторе', async () => {
    cacheVisit(visit())
    db.error = { message: '<html>502 Bad Gateway</html>' }
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(draftOf('g1').rejected).toBeUndefined()
    expect(syncState('g1')).toBe('local')
    db.error = null
    await sync('g1')
    expect(pendingCount()).toBe(0)
  })

  it('нарушено правило базы — «server», а не обрыв', async () => {
    cacheVisit(visit())
    db.error = { code: '23514', message: 'check violation' }
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(draftOf('g1').rejected).toBe('server')
  })

  it('отказ на втором ответе: первый ушёл, второй и третий остаются, дальше не шлём', async () => {
    cacheVisit(visit())
    online(false)
    queueAnswer('g1', 'x1', yes)
    queueAnswer('g1', 'x2', no)
    queueAnswer('g1', 'x3', yes)
    await reconnect()
    db.fail = (call) =>
      call.values?.question_id === 'x2' ? { code: '42501', message: 'rls' } : null
    await sync('g1')
    expect(db.calls.map((c) => c.values?.question_id)).toEqual(['x1', 'x2'])
    expect(Object.keys(draftOf('g1').answers).sort()).toEqual(['x2', 'x3'])
    expect(draftOf('g1').rejected).toBe('forbidden')
    db.calls = []
    await sync('g1')
    expect(db.calls).toEqual([])
  })

  it.each(['forbidden', 'not_found', 'deadline_passed'] as const)(
    '«в работу» отклонено (%s): отчёт и ответы не пишутся, причина сохраняется',
    async (error) => {
      lifecycle.changeAssignment.mockResolvedValue({ status: null, error })
      cacheVisit(accepted())
      online(false)
      queueVisit(accepted(), row)
      queueAnswer('g1', 'x1', yes)
      await reconnect()
      await sync('g1')
      expect(db.calls).toEqual([])
      expect(draftOf('g1').rejected).toBe(error)
      expect(draftOf('g1')).toMatchObject({
        visit: { start: true },
        answers: { x1: { answer: yes } },
      })
    },
  )

  it('invalid_transition (уже «в работе» или отменено): отчёт пробуем; отказ RLS останавливает', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'invalid_transition' })
    cacheVisit(accepted())
    queueVisit(accepted(), row)
    db.fail = (call) => (call.table === 'reports' ? { code: '42501', message: 'rls' } : null)
    await sync('g1')
    expect(db.calls.map((c) => c.table)).toEqual(['reports'])
    expect(draftOf('g1').rejected).toBe('forbidden')
  })

  it('«Повторить» снимает отказ и шлёт; снова отказ — снова стоп', async () => {
    cacheVisit(visit())
    db.error = { code: '42501', message: 'rls' }
    queueAnswer('g1', 'x1', yes)
    await sync('g1')
    expect(syncState('g1')).toBe('rejected')
    retryRejected('g1')
    await sync('g1')
    expect(db.calls).toHaveLength(2)
    expect(syncState('g1')).toBe('rejected')
    db.error = null
    retryRejected('g1')
    await sync('g1')
    expect(syncState('g1')).toBe('saved')
    expect(draftOf('g1').rejected).toBeUndefined()
  })
})

describe('офлайн (tester): правка во время отправки', () => {
  const form = { startedAt: '13:05', endedAt: '', guests: 2 }
  const at = new Date('2026-12-23T08:00:00Z')

  it('начало визита поправили, пока отчёт писался: вторая запись с новыми данными, «в работу» один раз', async () => {
    const accepted = visit({ task: task('accepted'), report: null })
    cacheVisit(accepted)
    let release!: () => void
    db.gate = new Promise<void>((resolve) => (release = resolve))
    queueVisit(accepted, visitRow(null, { ...form, waiterName: 'Первый' }, at))
    await vi.waitFor(() => expect(db.calls).toHaveLength(1))
    db.gate = null
    // Экран видит визит уже «в работе» с отчётом из черновика.
    const shown = withDraft(cachedVisit('g1')!)
    queueVisit(shown, visitRow(shown.report, { ...form, waiterName: 'Второй' }, at))
    expect(draftOf('g1').visit?.start).toBe(true)
    release()
    await sync('g1')
    expect(lifecycle.changeAssignment).toHaveBeenCalledTimes(1)
    expect(db.calls.map((c) => c.values?.waiter_name)).toEqual(['Первый', 'Второй'])
    expect(draftOf('g1').visit).toBeUndefined()
    expect(cachedVisit('g1')!.report?.waiter_name).toBe('Второй')
  })

  it('ответ поменяли, пока уходил прежний: уходит и новый, в кеше — новый', async () => {
    cacheVisit(visit())
    let release!: () => void
    db.gate = new Promise<void>((resolve) => (release = resolve))
    queueAnswer('g1', 'x1', yes)
    await vi.waitFor(() => expect(db.calls).toHaveLength(1))
    db.gate = null
    queueAnswer('g1', 'x1', no)
    expect(syncState('g1')).toBe('sending')
    release()
    await sync('g1')
    expect(db.calls.map((c) => c.values?.option_id)).toEqual(['o2', 'o1'])
    expect(draftOf('g1').answers).toEqual({})
    expect(cachedVisit('g1')!.answers.x1).toEqual(no)
  })
})

describe('офлайн (tester): пустой ответ', () => {
  const empty = { option_id: null, not_applicable: false, note: null }

  it('снятый ответ удаляется, черновик пуст', async () => {
    cacheVisit(visit({ answers: { x1: yes } }))
    queueAnswer('g1', 'x1', empty)
    await sync('g1')
    expect(db.calls).toEqual([{ table: 'answers', op: 'delete' }])
    expect(pendingCount()).toBe(0)
  })

  it('«Неприменимо» без варианта и одно примечание — не пустые: записываются', async () => {
    cacheVisit(visit())
    queueAnswer('g1', 'x1', { option_id: null, not_applicable: true, note: null })
    queueAnswer('g1', 'x2', { option_id: null, not_applicable: false, note: 'Долго' })
    await sync('g1')
    expect(db.calls.map((c) => c.op)).toEqual(['upsert', 'upsert'])
  })

  it('удаление не прошло из-за сети — остаётся в черновике и уходит потом', async () => {
    cacheVisit(visit({ answers: { x1: yes } }))
    db.error = { message: 'Load failed' }
    queueAnswer('g1', 'x1', empty)
    await sync('g1')
    expect(draftOf('g1').answers.x1?.answer).toEqual(empty)
    expect(withDraft(cachedVisit('g1')!).answers.x1).toEqual(empty)
    db.error = null
    db.calls = []
    await sync('g1')
    expect(db.calls).toEqual([{ table: 'answers', op: 'delete' }])
    expect(pendingCount()).toBe(0)
  })
})

describe('офлайн (tester): черновик поверх сервера', () => {
  it('черновик заменяет только свои вопросы, остальные — с сервера', () => {
    online(false)
    queueAnswer('g1', 'x1', yes)
    const shown = withDraft(visit({ answers: { x1: no, x2: no } }))
    expect(shown.answers).toEqual({ x1: yes, x2: no })
  })

  it('правка начала визита сохраняет id отчёта с сервера', () => {
    online(false)
    const started = visit()
    queueVisit(started, {
      ...visitRow(started.report, {
        waiterName: 'Новый',
        startedAt: '10:00',
        endedAt: '',
        guests: 1,
      }),
    })
    const shown = withDraft(started)
    expect(shown.report).toMatchObject({ id: 'r1', waiter_name: 'Новый', guests: 1 })
    expect(shown.task.status).toBe('in_progress')
  })

  it.each(['in_progress', 'returned'] as const)(
    'задание «%s»: начало визита не переводит его «в работу» повторно',
    async (status) => {
      const current = visit({ task: task(status) })
      cacheVisit(current)
      queueVisit(
        current,
        visitRow(current.report, { waiterName: '', startedAt: '10:00', endedAt: '', guests: 1 }),
      )
      expect(draftOf('g1').visit?.start).toBe(false)
      expect(withDraft(current).task.status).toBe(status)
      await sync('g1')
      expect(lifecycle.changeAssignment).not.toHaveBeenCalled()
      expect(db.calls.map((c) => `${c.table}.${c.op}`)).toEqual(['reports.upsert'])
    },
  )

  it('повторная правка без сети: тот же request, start остаётся', () => {
    online(false)
    const accepted = visit({ task: task('accepted'), report: null })
    const form = { waiterName: '', startedAt: '10:00', endedAt: '', guests: 1 }
    queueVisit(accepted, visitRow(null, form))
    const first = draftOf('g1').visit!
    queueVisit(withDraft(accepted), visitRow(null, { ...form, guests: 3 }))
    const second = draftOf('g1').visit!
    expect(second.request).toBe(first.request)
    expect(second.start).toBe(true)
    expect(second.at).toBeGreaterThan(first.at)
    expect(second.row.guests).toBe(3)
    expect(pendingCount()).toBe(1)
  })

  it('tasksWithDrafts: трогает только принятые задания с начатым визитом', () => {
    online(false)
    const other = { ...task('accepted'), id: 'g2' }
    const returned = { ...task('returned'), id: 'g3' }
    queueVisit(
      visit({ task: task('accepted'), report: null }),
      visitRow(null, { waiterName: '', startedAt: '10:00', endedAt: '', guests: 1 }),
    )
    queueAnswer('g2', 'x1', yes)
    expect(tasksWithDrafts([task('accepted'), other, returned]).map((t) => t.status)).toEqual([
      'in_progress',
      'accepted',
      'returned',
    ])
  })
})

describe('офлайн (tester): состояние и счётчик', () => {
  it('idle → local (без сети) → sending → saved', async () => {
    cacheVisit(visit())
    expect(syncState('g1')).toBe('idle')
    online(false)
    queueAnswer('g1', 'x1', yes)
    expect(syncState('g1')).toBe('local')
    await reconnect()
    let release!: () => void
    db.gate = new Promise<void>((resolve) => (release = resolve))
    const sending = sync('g1')
    await vi.waitFor(() => expect(db.calls).toHaveLength(1))
    expect(syncState('g1')).toBe('sending')
    // Сеть пропала посреди отправки: показываем «на телефоне», а не «отправляется».
    online(false)
    expect(syncState('g1')).toBe('local')
    online(true)
    release()
    await sending
    expect(syncState('g1')).toBe('saved')
  })

  it('счётчик: ответы и начало визита по всем заданиям; один вопрос дважды — одно изменение', () => {
    online(false)
    queueVisit(
      visit({ task: task('accepted'), report: null }),
      visitRow(null, { waiterName: '', startedAt: '10:00', endedAt: '', guests: 1 }),
    )
    queueAnswer('g1', 'x1', yes)
    queueAnswer('g1', 'x1', no)
    queueAnswer('g2', 'x1', yes)
    expect(pendingCount()).toBe(3)
    expect(pendingTasks().sort()).toEqual(['g1', 'g2'])
  })
})

describe('офлайн (tester): хранилище по агентам', () => {
  it('выход стирает список, опросники и черновики только этого агента', () => {
    online(false)
    cacheTasks([task()])
    cacheVisit(visit())
    queueAnswer('g1', 'x1', yes)
    setOfflineUser('agent-2')
    cacheTasks([task('accepted')])
    cacheVisit(visit())
    queueAnswer('g1', 'x1', no)
    expect(cachedTasks()![0]!.status).toBe('accepted')
    setOfflineUser('agent-1')
    expect(cachedTasks()![0]!.status).toBe('in_progress')
    expect(withDraft(cachedVisit('g1')!).answers.x1).toEqual(yes)
    clearOffline()
    expect(cachedTasks()).toBeNull()
    expect(cachedVisit('g1')).toBeNull()
    expect(pendingCount()).toBe(0)
    setOfflineUser('agent-2')
    expect(cachedTasks()).toHaveLength(1)
    expect(cachedVisit('g1')).not.toBeNull()
    expect(draftOf('g1').answers.x1?.answer).toEqual(no)
  })

  it('без вошедшего агента ничего не читается и не пишется', () => {
    online(false)
    setOfflineUser(null)
    queueAnswer('g1', 'x1', yes)
    cacheTasks([task()])
    expect(localStorage.length).toBe(0)
    expect(pendingCount()).toBe(0)
    expect(cachedTasks()).toBeNull()
  })

  it('испорченная запись в хранилище не ломает чтение', () => {
    localStorage.setItem('offline:agent-1:draft:g1', '{oops')
    localStorage.setItem('offline:agent-1:tasks', 'not json')
    expect(draftOf('g1')).toEqual({ answers: {} })
    expect(cachedTasks()).toBeNull()
  })
})

describe('офлайн (tester): prefetchVisits', () => {
  it('кладёт опросники только принятых, в работе и на доработке; сбой одного не мешает другим', async () => {
    const statuses = [
      'assigned',
      'accepted',
      'in_progress',
      'returned',
      'curator_review',
      'admin_review',
      'approved',
      'overdue',
      'cancelled',
    ] as const
    const tasks = statuses.map((status) => ({ ...task(status), id: status }))
    const load = vi.fn(async (id: string) => {
      if (id === 'accepted') throw new Error('Failed to fetch')
      if (id === 'in_progress') return { data: null }
      return { data: visit({ task: { ...task('returned'), id } }) }
    })
    await prefetchVisits(tasks, load)
    expect(load.mock.calls.map((c) => c[0])).toEqual(['accepted', 'in_progress', 'returned'])
    expect(cachedVisit('returned')).not.toBeNull()
    expect(cachedVisit('accepted')).toBeNull()
    expect(cachedVisit('in_progress')).toBeNull()
    expect(cachedVisit('assigned')).toBeNull()
  })

  it('свежий опросник с сервера не стирает черновик', async () => {
    online(false)
    queueAnswer('g1', 'x1', yes)
    await prefetchVisits([task()], async () => ({ data: visit({ answers: { x1: no } }) }))
    expect(withDraft(cachedVisit('g1')!).answers.x1).toEqual(yes)
  })
})
