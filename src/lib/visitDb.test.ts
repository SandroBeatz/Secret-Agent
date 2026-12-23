import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveAnswer } from './visit'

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

beforeEach(() => {
  db.calls = []
  db.error = null
  lifecycle.changeAssignment.mockReset()
  lifecycle.changeAssignment.mockResolvedValue({ status: 'in_progress', error: null })
})
afterEach(() => {
  vi.useRealTimers()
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
