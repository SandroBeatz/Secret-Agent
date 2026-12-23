import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTask } from './agentTasks'
import { saveAnswer, saveVisit, type VisitReport } from './visit'

// Запись визита и ответов (#20, решения #74, п. 3, 4, 6): что именно уходит в базу.

const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))
vi.mock('./assignments', async (original) => ({
  ...(await original<typeof import('./assignments')>()),
  ...lifecycle,
}))

interface Call {
  table: string
  op: 'upsert' | 'delete'
  values?: unknown
  options?: unknown
  filters: [string, unknown][]
}

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  error: null as { code?: string; message?: string } | null,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => ({
      upsert: (values: unknown, options: unknown) => {
        db.calls.push({ table, op: 'upsert', values, options, filters: [] })
        return Promise.resolve({ error: db.error })
      },
      delete: () => {
        const call: Call = { table, op: 'delete', filters: [] }
        db.calls.push(call)
        const chain = {
          eq(column: string, value: unknown) {
            call.filters.push([column, value])
            return chain
          },
          then(resolve: (v: { error: unknown }) => unknown) {
            return Promise.resolve({ error: db.error }).then(resolve)
          },
        }
        return chain
      },
    }),
  }),
}))

const task = (status: AgentTask['status']) => ({ id: 'g1', status }) as AgentTask
const report = (patch: Partial<VisitReport> = {}): VisitReport => ({
  id: 'r1',
  waiter_name: null,
  visit_started_at: null,
  visit_ended_at: null,
  guests: null,
  ...patch,
})
const form = (patch = {}) => ({
  waiterName: '',
  startedAt: '',
  endedAt: '',
  guests: null,
  ...patch,
})

beforeEach(() => {
  db.calls = []
  db.error = null
  lifecycle.changeAssignment.mockReset()
  lifecycle.changeAssignment.mockResolvedValue({ status: 'in_progress', error: null })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('saveVisit', () => {
  it('принятое задание сначала переводится «в работу», потом отчёт upsert по заданию', async () => {
    // 14:00 по Бишкеку: приход в 13:05 уже наступил — день сегодняшний.
    vi.useFakeTimers({ now: new Date('2026-12-23T08:00:00Z'), toFake: ['Date'] })
    const result = await saveVisit(
      { task: task('accepted'), report: null },
      form({ waiterName: '  Официант  ', startedAt: '13:05', endedAt: '14:10', guests: 2 }),
      'req-1',
    )
    expect(result.error).toBeNull()
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith('g1', 'start', { request: 'req-1' })
    expect(db.calls).toEqual([
      {
        table: 'reports',
        op: 'upsert',
        values: {
          assignment_id: 'g1',
          waiter_name: 'Официант',
          visit_started_at: '2026-12-23T07:05:00.000Z',
          visit_ended_at: '2026-12-23T08:10:00.000Z',
          guests: 2,
        },
        options: { onConflict: 'assignment_id' },
        filters: [],
      },
    ])
  })

  it('не удалось начать визит — отчёт не пишется', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'deadline_passed' })
    const result = await saveVisit({ task: task('accepted'), report: null }, form(), 'req-1')
    expect(result.error).toBe('deadline_passed')
    expect(db.calls).toEqual([])
  })

  it.each(['in_progress', 'returned'] as const)(
    'из статуса %s визит не начинается заново',
    async (status) => {
      await saveVisit({ task: task(status), report: report() }, form(), 'req-1')
      expect(lifecycle.changeAssignment).not.toHaveBeenCalled()
      expect(db.calls).toHaveLength(1)
    },
  )

  it('пустые поля уходят как null: начало визита не обязательно заполнять целиком (#74, п. 3)', async () => {
    await saveVisit({ task: task('in_progress'), report: null }, form({ waiterName: '   ' }), 'r')
    expect(db.calls[0]!.values).toMatchObject({
      waiter_name: null,
      visit_started_at: null,
      visit_ended_at: null,
      guests: null,
    })
  })

  it('новый отчёт после полуночи по Бишкеку — новый день, хотя на устройстве ещё вчера', async () => {
    const tz = process.env.TZ
    process.env.TZ = 'America/Los_Angeles'
    // 00:30 24 декабря в Бишкеке = 23 декабря на устройстве.
    vi.useFakeTimers({ now: new Date('2026-12-23T18:30:00Z'), toFake: ['Date'] })
    try {
      await saveVisit(
        { task: task('in_progress'), report: null },
        form({ startedAt: '00:10' }),
        'r',
      )
      expect(db.calls[0]!.values).toMatchObject({ visit_started_at: '2026-12-23T18:10:00.000Z' })
    } finally {
      process.env.TZ = tz
    }
  })

  it('вечерний визит, внесённый после полуночи, через полночь: приход вчера, уход сегодня', async () => {
    const tz = process.env.TZ
    process.env.TZ = 'Europe/Moscow'
    // 00:50 24 декабря по Бишкеку.
    vi.useFakeTimers({ now: new Date('2026-12-23T18:50:00Z'), toFake: ['Date'] })
    try {
      await saveVisit(
        { task: task('in_progress'), report: null },
        form({ startedAt: '23:10', endedAt: '00:40' }),
        'r',
      )
      expect(db.calls[0]!.values).toMatchObject({
        visit_started_at: '2026-12-23T17:10:00.000Z',
        visit_ended_at: '2026-12-23T18:40:00.000Z',
      })
    } finally {
      process.env.TZ = tz
    }
  })

  it('конец февраля: визит через полночь переходит на 1 марта', async () => {
    vi.useFakeTimers({ now: new Date('2027-03-01T08:00:00Z'), toFake: ['Date'] })
    await saveVisit(
      { task: task('returned'), report: report({ visit_started_at: '2027-02-28T16:00:00Z' }) },
      form({ startedAt: '22:00', endedAt: '01:15' }),
      'r',
    )
    expect(db.calls[0]!.values).toMatchObject({
      visit_started_at: '2027-02-28T16:00:00.000Z',
      visit_ended_at: '2027-02-28T19:15:00.000Z',
    })
  })

  it('правка визита сохраняет день прихода по Бишкеку, а не сегодняшний (#74, п. 4)', async () => {
    // Пришёл в 01:30 21 декабря по Бишкеку (по UTC это ещё 20-е), правит 23-го.
    vi.useFakeTimers({ now: new Date('2026-12-23T07:00:00Z'), toFake: ['Date'] })
    await saveVisit(
      { task: task('returned'), report: report({ visit_started_at: '2026-12-20T19:30:00Z' }) },
      form({ startedAt: '01:30', endedAt: '02:45' }),
      'r',
    )
    expect(db.calls[0]!.values).toMatchObject({
      visit_started_at: '2026-12-20T19:30:00.000Z',
      visit_ended_at: '2026-12-20T20:45:00.000Z',
    })
  })

  it('ошибки базы переводятся для экрана', async () => {
    db.error = { code: '42501', message: 'new row violates row-level security policy' }
    expect((await saveVisit({ task: task('in_progress'), report: null }, form(), 'r')).error).toBe(
      'forbidden',
    )
    db.error = { message: 'TypeError: Failed to fetch' }
    expect((await saveVisit({ task: task('in_progress'), report: null }, form(), 'r')).error).toBe(
      'network',
    )
    db.error = { code: '23514', message: 'check' }
    expect((await saveVisit({ task: task('in_progress'), report: null }, form(), 'r')).error).toBe(
      'server',
    )
  })
})

describe('saveAnswer', () => {
  const empty = { option_id: null, not_applicable: false, note: null }

  it('пустой ответ удаляет строку этого вопроса в этом отчёте (#74, п. 6)', async () => {
    expect(await saveAnswer('r1', 'q1', empty)).toBeNull()
    expect(db.calls).toEqual([
      {
        table: 'answers',
        op: 'delete',
        filters: [
          ['report_id', 'r1'],
          ['question_id', 'q1'],
        ],
      },
    ])
  })

  it('примечание из одних пробелов — тоже пустой ответ', async () => {
    await saveAnswer('r1', 'q1', { ...empty, note: '  \n ' })
    expect(db.calls[0]!.op).toBe('delete')
  })

  it('вариант, «Неприменимо» или одно примечание сохраняются upsert по отчёту и вопросу', async () => {
    await saveAnswer('r1', 'q1', { ...empty, option_id: 'o1', note: '   ' })
    await saveAnswer('r1', 'q2', { ...empty, not_applicable: true })
    await saveAnswer('r1', 'q3', { ...empty, note: 'Темно' })
    expect(db.calls.map((c) => [c.op, c.values, c.options])).toEqual([
      [
        'upsert',
        { report_id: 'r1', question_id: 'q1', option_id: 'o1', not_applicable: false, note: null },
        { onConflict: 'report_id,question_id' },
      ],
      [
        'upsert',
        { report_id: 'r1', question_id: 'q2', option_id: null, not_applicable: true, note: null },
        { onConflict: 'report_id,question_id' },
      ],
      [
        'upsert',
        {
          report_id: 'r1',
          question_id: 'q3',
          option_id: null,
          not_applicable: false,
          note: 'Темно',
        },
        { onConflict: 'report_id,question_id' },
      ],
    ])
  })

  it('ошибка записи и удаления возвращается', async () => {
    db.error = { code: '42501' }
    expect(await saveAnswer('r1', 'q1', { ...empty, option_id: 'o1' })).toBe('forbidden')
    db.error = { message: 'Load failed' }
    expect(await saveAnswer('r1', 'q1', empty)).toBe('network')
  })
})
