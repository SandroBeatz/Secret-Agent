import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssignmentStatus } from './assignments'
import { adminGroup, approveReport, resubmitted, returnToCurator } from './review'

// Финальная проверка админом (#25): вкладки админа, метка «сдан снова» и что уходит в базу.

type DbError = { code?: string; message?: string; hint?: string }

const db = vi.hoisted(() => ({
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
  /** Ответы на вызовы по очереди; когда кончились — успех со статусом approved. */
  replies: [] as { data: unknown; error: DbError | null }[],
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      db.rpcs.push({ name, args })
      return Promise.resolve(db.replies.shift() ?? { data: 'approved', error: null })
    },
  }),
}))

beforeEach(() => {
  db.rpcs = []
  db.replies = []
})
afterEach(() => {
  vi.useRealTimers()
})

const ALL: AssignmentStatus[] = [
  'planned',
  'assigned',
  'accepted',
  'in_progress',
  'curator_review',
  'admin_review',
  'approved',
  'returned',
  'declined',
  'overdue',
  'cancelled',
]

describe('tester: вкладки админа — края', () => {
  it('у админа только «ждут», «приняты», «возвращены куратору»', () => {
    for (const status of ALL) {
      for (const admin_returned of [true, false, undefined]) {
        const group = adminGroup({ status, admin_returned })
        if (status === 'admin_review') expect(group).toBe('waiting')
        else if (status === 'approved') expect(group).toBe('approved')
        else if (status === 'curator_review' && admin_returned) expect(group).toBe('returned')
        else expect(group, `${status} ${String(admin_returned)}`).toBeNull()
      }
    }
  })

  it('старый ответ очереди без admin_returned — отчёт у куратора, а не возвращён админом', () => {
    expect(adminGroup({ status: 'curator_review' })).toBeNull()
  })
})

describe('tester: «сдан снова» после круга через админа', () => {
  it('агент исправил после возврата куратора — сдан снова', () => {
    expect(resubmitted({ status: 'curator_review', returns: 1, admin_returned: false })).toBe(true)
    expect(resubmitted({ status: 'curator_review', returns: 2 })).toBe(true)
  })

  it('без возвратов агенту — не «сдан снова», даже если вернул админ', () => {
    expect(resubmitted({ status: 'curator_review', returns: 0, admin_returned: true })).toBe(false)
    expect(resubmitted({ status: 'curator_review', returns: 0, admin_returned: false })).toBe(false)
  })

  it('у админа и на доработке — не «сдан снова»', () => {
    expect(resubmitted({ status: 'admin_review', returns: 1, admin_returned: false })).toBe(false)
    expect(resubmitted({ status: 'returned', returns: 1, admin_returned: false })).toBe(false)
    expect(resubmitted({ status: 'approved', returns: 1, admin_returned: false })).toBe(false)
  })
})

describe('tester: действия админа уходят в change_assignment', () => {
  it('принять: админ — admin_approve, куратор и по умолчанию — curator_approve', async () => {
    await approveReport('t1', 'r1', 'admin')
    await approveReport('t2', 'r2', 'curator')
    await approveReport('t3', 'r3')
    expect(db.rpcs.map((c) => [c.name, c.args.assignment, c.args.action, c.args.request])).toEqual([
      ['change_assignment', 't1', 'admin_approve', 'r1'],
      ['change_assignment', 't2', 'curator_approve', 'r2'],
      ['change_assignment', 't3', 'curator_approve', 'r3'],
    ])
  })

  it('вернуть куратору: admin_return с комментарием и номером запроса', async () => {
    db.replies = [{ data: 'curator_review', error: null }]
    const result = await returnToCurator('t1', 'Проверьте чек', 'r1')
    expect(result).toEqual({ status: 'curator_review', error: null })
    expect(db.rpcs).toEqual([
      {
        name: 'change_assignment',
        args: {
          assignment: 't1',
          action: 'admin_return',
          comment: 'Проверьте чек',
          agent: undefined,
          request: 'r1',
        },
      },
    ])
  })

  it('обрыв связи: повтор с тем же номером запроса, выплата не задвоится', async () => {
    vi.useFakeTimers()
    db.replies = [
      { data: null, error: { message: 'TypeError: Failed to fetch' } },
      { data: 'approved', error: null },
    ]
    const pending = approveReport('t1', 'r1', 'admin')
    await vi.runAllTimersAsync()
    expect(await pending).toEqual({ status: 'approved', error: null })
    expect(db.rpcs.map((c) => c.args.request)).toEqual(['r1', 'r1'])
    expect(db.rpcs.every((c) => c.args.action === 'admin_approve')).toBe(true)
  })

  it('отказы базы: без комментария, не тот статус, нет права', async () => {
    db.replies = [
      { data: null, error: { code: '23514', hint: 'comment_required' } },
      { data: null, error: { code: '23514', hint: 'invalid_transition' } },
      { data: null, error: { code: '42501' } },
    ]
    expect((await returnToCurator('t1', '', 'r1')).error).toBe('comment_required')
    expect((await approveReport('t1', 'r2', 'admin')).error).toBe('invalid_transition')
    expect((await approveReport('t1', 'r3', 'admin')).error).toBe('forbidden')
    expect(db.rpcs).toHaveLength(3)
  })
})
