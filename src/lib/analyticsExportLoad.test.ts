import { strFromU8, unzipSync } from 'fflate'
import i18next from 'i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../i18n/ru'
import { exportAnalytics } from './analyticsExport'

// Загрузка выгрузки (#35): фильтры уходят в базу, ошибки различаются.

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  plain: null as null | ((name: string) => unknown),
}))
vi.mock('./supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string, args: unknown) => (db.plain ? db.plain(name) : db.rpc(name, args)),
  }),
}))

const t = i18next.createInstance()
void t.init({ lng: 'ru', resources: { ru: { translation: ru } } })

const ok = (data: unknown) => Promise.resolve({ data, error: null })

beforeEach(() => {
  db.rpc.mockReset()
  db.plain = null
})

describe('exportAnalytics', () => {
  it('передаёт период, город и бренд; пустые фильтры не передаются', async () => {
    db.rpc.mockImplementation(() => ok([]))
    await exportAnalytics(t.t, { period: 'p1', city: 'c1', brand: null }, [])
    expect(db.rpc).toHaveBeenCalledWith('analytics_export_answers', {
      period: 'p1',
      city: 'c1',
      brand: undefined,
    })
    expect(db.rpc).toHaveBeenCalledWith('analytics_locations', {
      period: 'p1',
      city: 'c1',
      brand: undefined,
    })
  })

  it('книга из ответа базы: numeric строкой становится числом', async () => {
    db.rpc.mockImplementation((name: string) =>
      name === 'analytics_locations'
        ? ok([
            {
              location_id: 'l1',
              brand_name: 'Нават',
              address: 'ул. Тестовая, 1',
              city_name: 'Бишкек',
              percent: '78.4000000000000000',
              points: '15.68',
              maximum: '20',
              reports: 2,
              previous: null,
              categories: { so: '80.0000' },
              place: 1,
            },
          ])
        : ok([
            {
              visited_at: '2026-02-28T18:00:00+00:00',
              city_name: 'Бишкек',
              brand_name: 'Нават',
              address: 'ул. Тестовая, 1',
              section_title: 'Обслуживание',
              category_code: 'СО',
              question_text: 'Подача меню',
              points: 3,
              maximum: 5,
              percent: '60.0000000000000000',
              note: null,
            },
          ]),
    )
    const r = await exportAnalytics(t.t, { period: 'p1' }, [{ id: 'so', code: 'СО' }])
    expect(r.error).toBeNull()
    const files = unzipSync(r.data!)
    const rating = strFromU8(files['xl/worksheets/sheet1.xml']!)
    expect(rating).toContain('<c r="E2" s="2"><v>0.784</v></c>')
    expect(rating).toContain('<c r="F2" s="2"><v>0.8</v></c>')
    const answers = strFromU8(files['xl/worksheets/sheet2.xml']!)
    expect(answers).toContain('<c r="A2" s="3"><v>46082</v></c>')
    expect(answers).toContain('<c r="J2" s="2"><v>0.6</v></c>')
  })

  it('нет прав на ответы — forbidden', async () => {
    db.rpc.mockImplementation((name: string) =>
      name === 'analytics_locations'
        ? ok([])
        : Promise.resolve({ data: null, error: { code: '42501', message: 'нет прав' } }),
    )
    expect(await exportAnalytics(t.t, { period: 'p1' }, [])).toEqual({
      data: null,
      error: 'forbidden',
    })
  })

  it('ошибка рейтинга передаётся как есть', async () => {
    db.rpc.mockImplementation((name: string) =>
      name === 'analytics_locations'
        ? Promise.resolve({ data: null, error: { code: '42501' } })
        : ok([]),
    )
    expect((await exportAnalytics(t.t, { period: 'p1' }, [])).error).toBe('forbidden')
  })

  it('обрыв сети при запросе — network', async () => {
    // Без шпиона: отклонённый промис из vi.fn Vitest засчитывает тесту как ошибку.
    db.plain = (name) =>
      name === 'analytics_locations' ? ok([]) : Promise.reject(new TypeError('Failed to fetch'))
    expect((await exportAnalytics(t.t, { period: 'p1' }, [])).error).toBe('network')
  })
})
