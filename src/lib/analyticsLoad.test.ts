import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defaultAnalyticsPeriod,
  loadAnalyticsPeriods,
  loadFilterOptions,
  loadLocationScores,
  loadOverview,
  loadQuestionScores,
  loadTrend,
  type AnalyticsPeriod,
} from './analytics'

// Загрузка показателей дашборда (#32): PostgREST может отдать numeric строкой,
// экран ждёт числа или null. Supabase подменён: rpc отдаёт то, что задал тест.

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: {} as Record<string, { data: unknown; error: unknown }>,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    rpc: db.rpc,
    from: (table: string) => ({
      select: () => ({
        order: () => Promise.resolve(db.tables[table] ?? { data: [], error: null }),
      }),
    }),
  }),
}))

beforeEach(() => {
  db.rpc.mockReset()
  db.tables = {}
})

const answer = (data: unknown) => db.rpc.mockResolvedValueOnce({ data, error: null })

function rawOverview() {
  return {
    period: 'p2',
    previousPeriod: 'p1',
    score: {
      percent: '78.4210526315789473684',
      points: '156.2',
      maximum: '200',
      reports: 5,
      previous: null,
      previousReports: 0,
    },
    visits: {
      total: 1,
      planned: 0,
      inWork: 0,
      submitted: 1,
      curatorReview: 0,
      adminReview: 0,
      approved: 1,
      returned: 0,
      declined: 0,
      overdue: 0,
    },
    payouts: { pending: 1, amount: 2000 },
    cities: [{ id: 'c1', name: 'Город А', percent: '80.5', reports: 2, previous: null }],
    brands: [{ id: 'b1', name: 'Бренд А', percent: null, reports: 0, previous: '70' }],
    categories: [
      {
        id: 'k1',
        code: 'СО',
        name: 'Обслуживание',
        percent: '0',
        reports: 1,
        previous: '-12.5',
        locations: 1,
        low: 1,
      },
      {
        id: 'k2',
        code: 'СБ',
        name: 'Безопасность',
        percent: null,
        reports: 0,
        previous: null,
        locations: 0,
        low: 0,
      },
    ],
  }
}

describe('загрузка показателей приводит numeric-строки к числам', () => {
  it('сводка: балл, средние городов и брендов, категории; null остаётся null', async () => {
    answer(rawOverview())
    const r = await loadOverview({ period: 'p2' })
    expect(r.error).toBeNull()
    const o = r.data!
    expect(o.score.percent).toBeCloseTo(78.42105263)
    expect(o.score.points).toBe(156.2)
    expect(o.score.maximum).toBe(200)
    expect(o.score.previous).toBeNull()
    expect(o.cities[0]!.percent).toBe(80.5)
    expect(o.cities[0]!.previous).toBeNull()
    expect(o.brands[0]!.percent).toBeNull()
    expect(o.brands[0]!.previous).toBe(70)
    // Ноль — это ноль, а не «нет данных».
    expect(o.categories[0]!.percent).toBe(0)
    expect(o.categories[0]!.previous).toBe(-12.5)
    expect(o.categories[1]!.percent).toBeNull()
  })

  it('фильтр: пустой город и бренд не уходят в базу', async () => {
    answer(rawOverview())
    await loadOverview({ period: 'p2', city: null, brand: null })
    expect(db.rpc).toHaveBeenCalledWith('analytics_overview', {
      period: 'p2',
      city: undefined,
      brand: undefined,
    })
    answer([])
    await loadLocationScores({ period: 'p2', city: 'c1', brand: 'b1' })
    expect(db.rpc).toHaveBeenLastCalledWith('analytics_locations', {
      period: 'p2',
      city: 'c1',
      brand: 'b1',
    })
  })

  it('рейтинг локаций: проценты и категории — числа, категория без максимума — null', async () => {
    answer([
      {
        location_id: 'l1',
        brand_name: 'Бренд А',
        address: 'Улица, 1',
        city_name: 'Город А',
        percent: '91.25',
        points: '73',
        maximum: '80',
        reports: 1,
        previous: null,
        categories: { k1: '100', k2: null, k3: '0' },
        place: 1,
      },
      {
        location_id: 'l2',
        brand_name: 'Бренд А',
        address: 'Улица, 2',
        city_name: 'Город А',
        percent: null,
        points: null,
        maximum: null,
        reports: 0,
        previous: '50',
        categories: null,
        place: 2,
      },
    ])
    const r = await loadLocationScores({ period: 'p2' })
    expect(r.error).toBeNull()
    const a = r.data![0]!
    const b = r.data![1]!
    expect(a.percent).toBe(91.25)
    expect(a.points).toBe(73)
    expect(a.maximum).toBe(80)
    expect(a.previous).toBeNull()
    expect(a.categories).toEqual({ k1: 100, k2: null, k3: 0 })
    expect(b.percent).toBeNull()
    expect(b.previous).toBe(50)
    expect(b.categories).toEqual({})
  })

  it('вопросы и динамика: проценты — числа, null остаётся null; пустой ответ — пустой список', async () => {
    answer([
      {
        lineage_id: 'q1',
        question_text: 'Вопрос',
        category_id: 'k1',
        category_code: 'СО',
        section_title: 'Раздел',
        percent: '33.3333',
        previous: null,
        answers: 3,
        locations: 3,
        low_locations: 2,
      },
    ])
    const q = await loadQuestionScores({ period: 'p2' })
    expect(q.data![0]!.percent).toBeCloseTo(33.3333)
    expect(q.data![0]!.previous).toBeNull()

    answer([
      {
        period_id: 'p1',
        starts_on: '2026-01-16',
        ends_on: '2026-01-31',
        percent: null,
        reports: 0,
      },
      {
        period_id: 'p2',
        starts_on: '2026-02-01',
        ends_on: '2026-02-15',
        percent: '64',
        reports: 2,
      },
    ])
    const t = await loadTrend({ period: 'p2' })
    expect(t.data!.map((p) => p.percent)).toEqual([null, 64])

    answer(null)
    expect((await loadQuestionScores({ period: 'p2' })).data).toEqual([])
    answer(null)
    expect((await loadTrend({ period: 'p2' })).data).toEqual([])
    answer(null)
    expect((await loadLocationScores({ period: 'p2' })).data).toEqual([])
    answer(null)
    expect((await loadAnalyticsPeriods()).data).toEqual([])
  })
})

describe('ошибки загрузки', () => {
  it('нет права — forbidden, обрыв связи — network, остальное — server', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'нет' } })
    expect((await loadOverview({ period: 'p2' })).error).toBe('forbidden')
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Failed to fetch' } })
    expect((await loadLocationScores({ period: 'p2' })).error).toBe('network')
    db.rpc.mockRejectedValueOnce(new TypeError('Load failed'))
    expect((await loadTrend({ period: 'p2' })).error).toBe('network')
    // Неизвестный период: база отвечает P0002 «Период не найден».
    db.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0002', message: 'Период не найден' },
    })
    expect((await loadQuestionScores({ period: 'nope' })).error).toBe('server')
  })

  it('фильтры: ошибка любого справочника — ошибка, иначе города и бренды', async () => {
    db.tables.cities = { data: [{ id: 'c1', name: 'Город А' }], error: null }
    db.tables.brands = { data: null, error: null }
    expect(await loadFilterOptions()).toEqual({
      data: { cities: [{ id: 'c1', name: 'Город А' }], brands: [] },
      error: null,
    })
    db.tables.brands = { data: null, error: { code: '42501', message: 'нет' } }
    expect((await loadFilterOptions()).error).toBe('forbidden')
  })
})

describe('период по умолчанию', () => {
  const p = (id: string, reports: number): AnalyticsPeriod => ({
    id,
    starts_on: '2026-01-01',
    ends_on: '2026-01-15',
    reports,
  })

  it('последний период с принятыми отчётами (список идёт от нового к старому)', () => {
    expect(defaultAnalyticsPeriod([p('cur', 0), p('prev', 4), p('old', 9)])?.id).toBe('prev')
    expect(defaultAnalyticsPeriod([p('cur', 1), p('prev', 4)])?.id).toBe('cur')
  })

  it('отчётов нет нигде — текущий (первый), периодов нет — undefined', () => {
    expect(defaultAnalyticsPeriod([p('cur', 0), p('prev', 0)])?.id).toBe('cur')
    expect(defaultAnalyticsPeriod([])).toBeUndefined()
  })
})
