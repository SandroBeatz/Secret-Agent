import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatMonth } from './format'
import { contentKey, notificationHref, type AppNotification } from './notifications'
import { shouldPush } from './pushRules'
import {
  isVisitPhotos,
  loadVenueMonth,
  loadVenueReport,
  markVenueReportSent,
  monthDelta,
  saveVenueReport,
  visibleNotes,
  type VenueNote,
} from './venueReports'

// Отчёты заведениям (#37, SPEC 9). Supabase подменён: функция базы отвечает тем, что задал
// тест. PostgREST может отдать numeric строкой — экран ждёт числа или null.

type Reply = { data: unknown; error: unknown } | Error

const db = vi.hoisted(() => ({
  rpc: {} as Record<string, unknown>,
  update: { data: null, error: null } as unknown,
  calls: [] as { name: string; args: unknown }[],
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string, args: unknown) => {
      db.calls.push({ name, args })
      const reply = (db.rpc[name] ?? { data: null, error: null }) as Reply
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
    },
    from: (table: string) => ({
      update: (patch: unknown) => ({
        eq: (column: string, value: unknown) => {
          db.calls.push({ name: `update:${table}`, args: { patch, column, value } })
          const reply = db.update as Reply
          return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
        },
      }),
    }),
  }),
}))

const ok = (data: unknown) => ({ data, error: null })

beforeEach(() => {
  db.rpc = {}
  db.update = { data: null, error: null }
  db.calls = []
})

const note = (key: string, hidden: boolean, photos: [string, boolean][]): VenueNote => ({
  key,
  visited_at: '2021-06-05T10:00:00+06:00',
  question: 'Вопрос',
  section: 'Раздел',
  note: 'Текст',
  hidden,
  photos: photos.map(([id, h]) => ({ id, storage_path: `p/${id}.jpg`, hidden: h })),
})

function rawReport() {
  return {
    id: 'r1',
    month: '2021-06-01',
    status: 'draft',
    location: { id: 'l1', brand_name: 'Бренд', address: 'Улица, 1', city_name: 'Город' },
    periods: [{ id: 'p1', starts_on: '2021-06-01', ends_on: '2021-06-15', selected: true }],
    percent: '66.6666666666666667',
    reports: '2',
    previous: null,
    brand: '70',
    network: '0.00000000000000000000',
    categories: [{ id: 'c1', code: 'СО', name: 'Обслуживание', percent: '90' }],
    visits: [
      {
        assignment_id: 'a1',
        starts_on: '2021-06-01',
        ends_on: '2021-06-15',
        started_at: '2021-06-05T10:00:00+06:00',
        ended_at: null,
        percent: null,
      },
    ],
    strengths: [{ text: 'Чисто', percent: '100' }],
    weaknesses: [{ text: 'Грязно', percent: '0' }],
    notes: [{ ...note('a1:q1', false, [['f1', false]]), hidden: null }],
    summary: null,
    recommendations: null,
    reviewed: false,
    show_time: false,
    hidden_notes: [],
    hidden_photos: [],
    manager_email: null,
    sent_at: null,
  }
}

describe('изменение к прошлому месяцу', () => {
  it('по округлённым процентам', () => {
    expect(monthDelta(70.4, 65.6)).toBe(4)
    expect(monthDelta(50, 50)).toBe(0)
    expect(monthDelta(40, 90)).toBe(-50)
  })

  it('нет прошлого месяца или процента (максимум 0) — изменения нет', () => {
    expect(monthDelta(70, null)).toBeNull()
    expect(monthDelta(null, 70)).toBeNull()
    expect(monthDelta(0, 0)).toBe(0)
  })
})

describe('что войдёт в отчёт', () => {
  it('без скрытых примечаний и скрытых фото', () => {
    const notes = [
      note('a1:q1', false, [
        ['f1', false],
        ['f2', true],
      ]),
      note('a1:q2', true, [['f3', false]]),
    ]
    const shown = visibleNotes(notes)
    expect(shown.map((n) => n.key)).toEqual(['a1:q1'])
    expect(shown[0]!.photos.map((p) => p.id)).toEqual(['f1'])
    // Исходный список не меняется: админ видит и скрытое.
    expect(notes[0]!.photos).toHaveLength(2)
  })

  it('фото визита: запись без вопроса и примечания, скрывается целиком и по одному', () => {
    const photos = {
      ...note('a1:photos', false, [
        ['v1', false],
        ['v2', true],
      ]),
      question: null,
      section: null,
      note: null,
    }
    const review = { ...note('a1:review', false, []), question: null, section: null }
    expect(isVisitPhotos(photos)).toBe(true)
    expect(isVisitPhotos(review)).toBe(false)
    expect(isVisitPhotos(note('a1:q1', false, []))).toBe(false)
    expect(visibleNotes([photos])[0]!.photos.map((p) => p.id)).toEqual(['v1'])
    expect(visibleNotes([{ ...photos, hidden: true }])).toEqual([])
  })
})

describe('загрузка', () => {
  it('числа из строк, null остаётся null', async () => {
    db.rpc.venue_report = ok(rawReport())
    const r = await loadVenueReport('r1')
    expect(r.error).toBeNull()
    expect(r.data!.percent).toBeCloseTo(66.667, 2)
    expect(r.data!.reports).toBe(2)
    expect(r.data!.previous).toBeNull()
    expect(r.data!.brand).toBe(70)
    expect(r.data!.network).toBe(0)
    expect(r.data!.categories[0]!.percent).toBe(90)
    expect(r.data!.visits[0]!.percent).toBeNull()
    expect(r.data!.strengths[0]!.percent).toBe(100)
    expect(r.data!.weaknesses[0]!.percent).toBe(0)
    expect(r.data!.notes[0]!.hidden).toBe(false)
    expect(db.calls).toEqual([{ name: 'venue_report', args: { report: 'r1' } }])
  })

  it('отправленный приходит снимком тем же разбором', async () => {
    db.rpc.venue_report_mark_sent = ok({ ...rawReport(), status: 'sent', sent_at: '2021-07-01' })
    const r = await markVenueReportSent('r1')
    expect(r.data!.status).toBe('sent')
    expect(r.data!.reports).toBe(2)
  })

  it('список месяца: процент числом, без визитов — null', async () => {
    db.rpc.venue_month = ok([
      { location_id: 'l1', percent: '75', state: 'draft' },
      { location_id: 'l2', percent: null, state: 'waiting' },
    ])
    const r = await loadVenueMonth('2021-06-01')
    expect(r.data!.map((x) => x.percent)).toEqual([75, null])
    expect(db.calls[0]).toEqual({ name: 'venue_month', args: { month: '2021-06-01' } })
  })

  it('нет права — forbidden, обрыв сети — network', async () => {
    db.rpc.venue_report = { data: null, error: { code: '42501', message: 'Нет доступа' } }
    expect((await loadVenueReport('r1')).error).toBe('forbidden')
    db.rpc.venue_report = new TypeError('Failed to fetch')
    expect((await loadVenueReport('r1')).error).toBe('network')
  })

  it('сохранение правит только свой отчёт', async () => {
    expect(await saveVenueReport('r1', { reviewed: true })).toBeNull()
    expect(db.calls[0]).toEqual({
      name: 'update:venue_reports',
      args: { patch: { reviewed: true }, column: 'id', value: 'r1' },
    })
    db.update = new TypeError('Failed to fetch')
    expect(await saveVenueReport('r1', { reviewed: true })).toBe('network')
  })
})

describe('уведомление «месяц готов» (SPEC 9)', () => {
  const n = (payload: AppNotification['payload']): AppNotification => ({
    id: 'n',
    type: 'venue_month_ready',
    payload,
    read_at: null,
    created_at: '2021-07-01T00:15:00Z',
  })

  it('ведёт в список нужного месяца', () => {
    expect(notificationHref('admin', n({ month: '2021-06-01' }))).toBe(
      '/admin/venue-reports?month=2021-06-01',
    )
    expect(notificationHref('admin', n({}))).toBe('/admin/venue-reports')
  })

  it('свой текст, только в приложении — без пуша', () => {
    expect(contentKey(n({ month: '2021-06-01' })).key).toBe('venue_month_ready')
    expect(shouldPush('admin', null, 'venue_month_ready')).toBe(false)
  })
})

describe('подпись месяца', () => {
  it('по первому числу, в поясе Бишкека, февраль и декабрь', () => {
    expect(formatMonth('2021-02-01')).toBe('февраль 2021')
    expect(formatMonth('2024-02-01')).toBe('февраль 2024')
    expect(formatMonth('2021-12-01')).toBe('декабрь 2021')
    // Строка даты с временем из базы — берётся только дата.
    expect(formatMonth('2021-06-01T00:00:00+00:00')).toBe('июнь 2021')
  })
})
