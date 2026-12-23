import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cachedVisit, prefetchVisits, resetOfflineForTests, setOfflineUser } from './offline'
import { loadLastReturn, loadReview, returnReport, type ReportReturn } from './review'
import { loadVisit } from './visit'

// Загрузка возврата на доработку (#24): что уходит в базу и что получает экран.

type DbError = { code?: string; message?: string; hint?: string }
interface Query {
  table: string
  filters: [string, string, unknown][]
}
interface Response {
  data: unknown
  error: DbError | null
}

const db = vi.hoisted(() => ({
  queries: [] as Query[],
  rpcs: [] as { name: string; args: unknown }[],
  /** Ответ на запрос к таблице; по умолчанию — пусто. */
  tables: {} as Record<string, Response>,
  /** Ответ на вызов функции базы. */
  rpc: {} as Record<string, Response>,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const query: Query = { table, filters: [] }
      db.queries.push(query)
      const result = () => db.tables[table] ?? { data: [], error: null }
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => (query.filters.push(['eq', column, value]), chain),
        order: (column: string, options?: unknown) => (
          query.filters.push(['order', column, options ?? null]),
          chain
        ),
        limit: (n: number) => (query.filters.push(['limit', '', n]), chain),
        maybeSingle: () => {
          const { data, error } = result()
          return Promise.resolve({ data: Array.isArray(data) ? (data[0] ?? null) : data, error })
        },
        then: (resolve: (v: Response) => unknown) => Promise.resolve(result()).then(resolve),
      }
      return chain
    },
    rpc: (name: string, args: unknown) => {
      db.rpcs.push({ name, args })
      return Promise.resolve(db.rpc[name] ?? { data: null, error: null })
    },
  }),
}))

const agentTask = vi.hoisted(() => ({ loadAgentTask: vi.fn() }))
vi.mock('./agentTasks', async (original) => ({
  ...(await original<typeof import('./agentTasks')>()),
  ...agentTask,
}))

const back = (patch: Partial<ReportReturn> = {}): ReportReturn => ({
  id: 'ret-2',
  comment: 'Фото не того зала',
  question_ids: ['q1'],
  answers: {},
  photo_ids: [],
  returned_by: 'cur-1',
  created_at: '2026-02-16T03:00:00Z',
  ...patch,
})

const queriesOf = (table: string) => db.queries.filter((q) => q.table === table)

beforeEach(() => {
  db.queries = []
  db.rpcs = []
  db.tables = {}
  db.rpc = {}
  agentTask.loadAgentTask.mockReset()
  agentTask.loadAgentTask.mockResolvedValue({
    data: { id: 't1', status: 'returned', questionnaire_version_id: 'v1', return_comment: 'x' },
    error: null,
  })
})

describe('loadVisit: возврат для агента', () => {
  it('берёт последний возврат своего отчёта', async () => {
    db.tables.reports = { data: { id: 'rep-1' }, error: null }
    db.tables.report_returns = {
      data: [{ comment: 'Фото не того зала', question_ids: ['q1'], created_at: 'x' }],
      error: null,
    }
    const result = await loadVisit('t1')
    expect(result.error).toBeNull()
    expect(result.data?.returned).toEqual({
      comment: 'Фото не того зала',
      question_ids: ['q1'],
      created_at: 'x',
    })
    const [query] = queriesOf('report_returns')
    expect(query?.filters).toEqual([
      ['eq', 'report_id', 'rep-1'],
      ['order', 'created_at', { ascending: false }],
      ['limit', '', 1],
    ])
  })

  it('без отчёта возврата нет и таблицу возвратов не спрашивает', async () => {
    db.tables.reports = { data: null, error: null }
    const result = await loadVisit('t1')
    expect(result.data?.returned).toBeNull()
    expect(queriesOf('report_returns')).toHaveLength(0)
  })

  it('отчёт есть, возвратов нет — null', async () => {
    db.tables.reports = { data: { id: 'rep-1' }, error: null }
    db.tables.report_returns = { data: [], error: null }
    expect((await loadVisit('t1')).data?.returned).toBeNull()
  })

  it('обрыв связи на возвратах — ошибка сети, а не визит без отметок', async () => {
    db.tables.reports = { data: { id: 'rep-1' }, error: null }
    db.tables.report_returns = { data: null, error: { message: 'Failed to fetch' } }
    expect(await loadVisit('t1')).toEqual({ data: null, error: 'network' })
  })
})

describe('офлайн: возврат остаётся на телефоне', () => {
  beforeEach(() => {
    resetOfflineForTests()
    setOfflineUser('agent-1')
  })

  it('prefetchVisits кладёт в кеш визит вместе с возвратом', async () => {
    db.tables.reports = { data: { id: 'rep-1' }, error: null }
    db.tables.report_returns = {
      data: [{ comment: 'Нет фото чека', question_ids: ['q2'], created_at: 'y' }],
      error: null,
    }
    const task = { id: 't1', status: 'returned', questionnaire_version_id: 'v1' }
    await prefetchVisits([task as never], loadVisit)
    expect(cachedVisit('t1')?.returned).toEqual({
      comment: 'Нет фото чека',
      question_ids: ['q2'],
      created_at: 'y',
    })
  })
})

describe('returnReport', () => {
  it('передаёт задание, комментарий, вопросы и номер запроса', async () => {
    db.rpc.return_report = { data: 'returned', error: null }
    expect(await returnReport('t1', 'Поправьте', ['q1', 'q2'], 'req-1')).toEqual({
      status: 'returned',
      error: null,
    })
    expect(db.rpcs).toEqual([
      {
        name: 'return_report',
        args: { assignment: 't1', comment: 'Поправьте', questions: ['q1', 'q2'], request: 'req-1' },
      },
    ])
  })

  it.each([
    [{ code: '42501', message: 'Нет права' }, 'forbidden'],
    [{ code: '23514', message: 'x', hint: 'invalid_transition' }, 'invalid_transition'],
    [{ code: '23514', message: 'x', hint: 'comment_required' }, 'comment_required'],
    [{ code: 'P0002', message: 'x' }, 'not_found'],
    [{ message: 'Load failed' }, 'network'],
  ] as const)('ошибка базы %o → %s', async (error, kind) => {
    db.rpc.return_report = { data: null, error }
    expect(await returnReport('t1', 'x', [], 'r')).toEqual({ status: null, error: kind })
  })

  it('повтор после одобрения отдаёт статус, а не ошибку: экран должен сверить его', async () => {
    db.rpc.return_report = { data: 'admin_review', error: null }
    expect(await returnReport('t1', 'x', [], 'r')).toEqual({ status: 'admin_review', error: null })
  })
})

describe('loadReview', () => {
  const row = { id: 'rep-1', questionnaire_version_id: 'v1' }
  const item = { id: 't1', status: 'curator_review', returns: 2 }

  it('берёт задание из очереди и последний из возвратов', async () => {
    db.rpc.review_queue = { data: [item], error: null }
    db.rpc.assignment_history = { data: [], error: null }
    db.tables.reports = { data: row, error: null }
    db.tables.report_returns = { data: [back()], error: null }
    const result = await loadReview('t1')
    expect(result.error).toBeNull()
    expect(result.data?.lastReturn?.id).toBe('ret-2')
    expect(db.rpcs.find((c) => c.name === 'review_queue')?.args).toEqual({ task: 't1' })
    expect(queriesOf('report_returns')[0]?.filters).toEqual([
      ['eq', 'report_id', 'rep-1'],
      ['order', 'created_at', { ascending: false }],
      ['limit', '', 1],
    ])
  })

  it('без возвратов lastReturn — null', async () => {
    db.rpc.review_queue = { data: [item], error: null }
    db.tables.reports = { data: row, error: null }
    expect((await loadReview('t1')).data?.lastReturn).toBeNull()
  })

  it('задания нет в очереди (чужое, принятое) — не найдено', async () => {
    db.rpc.review_queue = { data: [], error: null }
    db.tables.reports = { data: row, error: null }
    expect(await loadReview('t1')).toEqual({ data: null, error: 'not_found' })
  })

  it('очередь запрещена — нет доступа', async () => {
    db.rpc.review_queue = { data: null, error: { code: '42501', message: 'Нет доступа' } }
    expect(await loadReview('t1')).toEqual({ data: null, error: 'forbidden' })
  })

  it('история запрещена — нет доступа, а не экран без истории', async () => {
    db.rpc.review_queue = { data: [item], error: null }
    db.rpc.assignment_history = { data: null, error: { code: '42501', message: 'Нет доступа' } }
    db.tables.reports = { data: row, error: null }
    expect(await loadReview('t1')).toEqual({ data: null, error: 'forbidden' })
  })
})

describe('loadLastReturn', () => {
  it('без отчёта — null без запроса возвратов', async () => {
    db.tables.reports = { data: null, error: null }
    expect(await loadLastReturn('t1')).toEqual({ data: null, error: null })
    expect(queriesOf('report_returns')).toHaveLength(0)
  })

  it('последний возврат отчёта', async () => {
    db.tables.reports = { data: { id: 'rep-1' }, error: null }
    db.tables.report_returns = { data: [back()], error: null }
    expect((await loadLastReturn('t1')).data?.id).toBe('ret-2')
  })
})
