import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadLocationCard } from './analytics'

// Загрузка карточки локации (#33). Supabase подменён: каждая функция базы отвечает тем,
// что задал тест. PostgREST может отдать numeric строкой — экран ждёт числа или null.

type Reply = { data: unknown; error: unknown } | Error

const db = vi.hoisted(() => ({
  rpc: {} as Record<string, unknown>,
  categories: { data: [], error: null } as unknown,
  calls: [] as { name: string; args: unknown }[],
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string, args: unknown) => {
      db.calls.push({ name, args })
      const reply = (db.rpc[name] ?? { data: [], error: null }) as Reply
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
    },
    from: () => ({
      select: () => ({
        order: () => {
          const reply = db.categories as Reply
          return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
        },
      }),
    }),
  }),
}))

const ok = (data: unknown) => ({ data, error: null })

function rawDetails() {
  return {
    location: {
      brand_name: 'Бренд А',
      address: 'Улица, 1',
      city_name: 'Город А',
      questionnaire: 'Опросник v2',
    },
    sections: [
      { title: 'Входная группа', percent: '66.6666666666666667', reports: 1 },
      { title: 'Обслуживание', percent: '0', reports: 1 },
      { title: 'Пусто', percent: null, reports: 0 },
    ],
    reports: [
      {
        assignment_id: 'a1',
        period_id: 'p2',
        starts_on: '2026-02-01',
        ends_on: '2026-02-15',
        visited_at: '2026-02-05T19:00:00+06:00',
        percent: '75.0000000000000000',
        waiter_name: 'Официант А',
      },
      {
        assignment_id: 'a0',
        period_id: 'p1',
        starts_on: '2026-01-16',
        ends_on: '2026-01-31',
        visited_at: null,
        percent: null,
        waiter_name: null,
      },
    ],
    notes: [
      {
        assignment_id: 'a1',
        visited_at: '2026-02-05T19:00:00+06:00',
        waiter_name: 'Официант А',
        question_id: null,
        question: null,
        section: null,
        note: 'Отзыв',
        photos: [],
      },
    ],
    waiters: [
      { name: 'Официант А', visits: 2, percent: '62.5' },
      { name: 'Официант Б', visits: 1, percent: null },
    ],
  }
}

function rating(...ids: string[]) {
  return ids.map((id, i) => ({
    location_id: id,
    brand_name: 'Бренд А',
    address: `Улица, ${id}`,
    city_name: 'Город А',
    percent: String(90 - i * 10),
    points: '9',
    maximum: '10',
    reports: 1,
    previous: null,
    categories: { k1: '80.5' },
    place: i + 1,
  }))
}

beforeEach(() => {
  db.rpc = {
    analytics_location: ok(rawDetails()),
    analytics_locations: ok(rating('l9', 'l1', 'l5')),
    analytics_questions: ok([]),
    analytics_trend: ok([
      {
        period_id: 'p2',
        starts_on: '2026-02-01',
        ends_on: '2026-02-15',
        percent: '75',
        reports: 1,
      },
    ]),
  }
  db.categories = ok([{ id: 'k1', code: 'СО', name: 'Обслуживание' }])
  db.calls = []
})

describe('loadLocationCard', () => {
  it('запрашивает подробности, вопросы и тренд по этой локации и периоду', async () => {
    await loadLocationCard('l1', 'p2')
    const args = Object.fromEntries(db.calls.map((c) => [c.name, c.args]))
    expect(args.analytics_location).toEqual({ location: 'l1', period: 'p2' })
    expect(args.analytics_questions).toMatchObject({ period: 'p2', location: 'l1' })
    expect(args.analytics_trend).toMatchObject({ period: 'p2', location: 'l1' })
    // Место считается по всей сети: рейтинг без фильтра по городу и бренду.
    expect(args.analytics_locations).toEqual({ period: 'p2', city: undefined, brand: undefined })
  })

  it('numeric-строки разделов, отчётов и официантов — числа; ноль — ноль; null — null', async () => {
    const r = await loadLocationCard('l1', 'p2')
    expect(r.error).toBeNull()
    const d = r.data!.details!
    expect(d.sections.map((s) => s.percent)).toEqual([expect.closeTo(66.6667, 3), 0, null])
    expect(d.reports.map((x) => x.percent)).toEqual([75, null])
    expect(d.waiters.map((w) => w.percent)).toEqual([62.5, null])
    for (const v of [...d.sections, ...d.reports, ...d.waiters].map((x) => x.percent)) {
      expect(v === null || typeof v === 'number').toBe(true)
    }
    expect(r.data!.trend[0]!.percent).toBe(75)
    expect(d.notes).toHaveLength(1)
  })

  it('место и число локаций в рейтинге периода', async () => {
    const r = await loadLocationCard('l1', 'p2')
    expect(r.data!.score).toMatchObject({ location_id: 'l1', place: 2, percent: 80 })
    expect(r.data!.score!.categories).toEqual({ k1: 80.5 })
    expect(r.data!.ranked).toBe(3)
  })

  it('локации нет в рейтинге периода — места нет, число локаций остаётся', async () => {
    db.rpc.analytics_locations = ok(rating('l9', 'l5'))
    const r = await loadLocationCard('l1', 'p2')
    expect(r.data!.score).toBeNull()
    expect(r.data!.ranked).toBe(2)
  })

  it('нет принятых отчётов в окне — details null без падения', async () => {
    db.rpc.analytics_location = ok(null)
    db.rpc.analytics_locations = ok([])
    const r = await loadLocationCard('l1', 'p2')
    expect(r.error).toBeNull()
    expect(r.data!.details).toBeNull()
    expect(r.data!.score).toBeNull()
    expect(r.data!.ranked).toBe(0)
  })

  it.each([
    ['analytics_location', { code: '42501', message: 'Нет права' }, 'forbidden'],
    ['analytics_locations', { code: 'XX000', message: 'boom' }, 'server'],
    ['analytics_questions', { message: 'TypeError: Failed to fetch' }, 'network'],
    ['analytics_trend', { code: '42501', message: 'Нет права' }, 'forbidden'],
  ])('ошибка %s — вся карточка с ошибкой %s', async (name, error, expected) => {
    db.rpc[name] = { data: null, error }
    const r = await loadLocationCard('l1', 'p2')
    expect(r).toEqual({ data: null, error: expected })
  })

  it('обрыв связи на запросе (исключение) — network', async () => {
    db.rpc.analytics_location = new Error('Load failed')
    expect(await loadLocationCard('l1', 'p2')).toEqual({ data: null, error: 'network' })
  })

  it('ошибка справочника систем — ошибка карточки; обрыв — network', async () => {
    db.categories = { data: null, error: { code: '42501', message: 'denied' } }
    expect(await loadLocationCard('l1', 'p2')).toEqual({ data: null, error: 'forbidden' })
    db.categories = new Error('offline')
    expect(await loadLocationCard('l1', 'p2')).toEqual({ data: null, error: 'network' })
  })
})
