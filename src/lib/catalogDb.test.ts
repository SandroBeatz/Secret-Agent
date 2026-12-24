import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteRecord, loadCatalog, saveRecord } from './catalog'

// Запросы справочников к базе (#10): что уходит в Supabase и как читается ответ.
type Answer = { data?: unknown; error?: { code?: string; message?: string } | null }

const db = vi.hoisted(() => ({
  answers: {} as Record<string, Answer>,
  calls: [] as { table: string; op: string; args: unknown[] }[],
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from(table: string) {
      const answer = () => Promise.resolve({ data: null, error: null, ...db.answers[table] })
      const chain = (op: string, args: unknown[]) => {
        db.calls.push({ table, op, args })
        const result = answer()
        return Object.assign(result, {
          eq: (...eqArgs: unknown[]) => chain(`${op}.eq`, eqArgs),
          in: (...inArgs: unknown[]) => chain(`${op}.in`, inArgs),
          order: (...orderArgs: unknown[]) => chain(`${op}.order`, orderArgs),
          select: (...selectArgs: unknown[]) => chain(`${op}.select`, selectArgs),
        })
      }
      return {
        select: (...args: unknown[]) => chain('select', args),
        insert: (...args: unknown[]) => chain('insert', args),
        update: (...args: unknown[]) => chain('update', args),
        delete: (...args: unknown[]) => chain('delete', args),
      }
    },
  }),
}))

beforeEach(() => {
  db.answers = {}
  db.calls = []
})

describe('загрузка справочников', () => {
  it('число вопросов категории: из счётчика, без вопросов — 0', async () => {
    db.answers.categories = {
      data: [
        {
          id: 'k1',
          code: 'СО',
          name: 'О',
          description: null,
          is_active: true,
          questions: [{ count: 12 }],
        },
        { id: 'k2', code: 'СБ', name: 'Б', description: null, is_active: false, questions: [] },
        { id: 'k3', code: 'СВ', name: 'В', description: null, is_active: true, questions: null },
      ],
    }
    const { data } = await loadCatalog()
    // Порядок — как вернула база (по дате заведения), без пересортировки по коду.
    expect(data!.categories.map((c) => [c.code, c.questions, c.is_active])).toEqual([
      ['СО', 12, true],
      ['СБ', 0, false],
      ['СВ', 0, true],
    ])
    const order = db.calls.find((c) => c.table === 'categories' && c.op === 'select.order')
    expect(order?.args).toEqual(['created_at'])
  })

  it('у локации есть число заданий: с ними город и бренд не меняются', async () => {
    db.answers.locations = {
      data: [
        { id: 'l1', assignments: [{ count: 3 }] },
        { id: 'l2', assignments: [] },
      ],
    }
    const { data } = await loadCatalog()
    expect(data!.locations.map((l) => [l.id, l.tasks])).toEqual([
      ['l1', 3],
      ['l2', 0],
    ])
    expect(data!.locations[0]).not.toHaveProperty('assignments')
  })

  it('люди: только кураторы и агенты, админ не попадает в выбор куратора', async () => {
    await loadCatalog()
    const people = db.calls.filter((c) => c.table === 'profiles')
    expect(people.map((c) => c.op)).toEqual(['select', 'select.in'])
    expect(people[1]!.args).toEqual(['role', ['curator', 'agent']])
  })

  it('лимит локации null приходит как null, а не 0', async () => {
    db.answers.locations = {
      data: [
        { id: 'l1', check_limit: null },
        { id: 'l2', check_limit: 0 },
      ],
    }
    const { data } = await loadCatalog()
    expect(data!.locations.map((l) => l.check_limit)).toEqual([null, 0])
  })

  it('любая таблица не прочиталась — ошибка целиком, а не полупустой экран', async () => {
    db.answers.locations = { error: { code: '42501', message: 'permission denied' } }
    expect(await loadCatalog()).toEqual({ data: null, error: 'forbidden' })
    db.answers.locations = {}
    db.answers.questionnaires = { error: { message: 'TypeError: Failed to fetch' } }
    expect(await loadCatalog()).toEqual({ data: null, error: 'network' })
  })
})

describe('запись справочников', () => {
  it('без id — вставка, с id — правка именно этой записи', async () => {
    db.answers.cities = { data: [{ id: 'c1' }] }
    expect(await saveRecord('cities', null, { name: 'Каракол' })).toBeNull()
    expect(await saveRecord('cities', 'c1', { name: 'Бишкек' })).toBeNull()
    expect(db.calls).toEqual([
      { table: 'cities', op: 'insert', args: [{ name: 'Каракол' }] },
      { table: 'cities', op: 'update', args: [{ name: 'Бишкек' }] },
      { table: 'cities', op: 'update.eq', args: ['id', 'c1'] },
      { table: 'cities', op: 'update.eq.select', args: ['id'] },
    ])
  })

  it('удаление только по id', async () => {
    db.answers.locations = { error: { code: '23503', message: 'violates foreign key' } }
    expect(await deleteRecord('locations', 'l1')).toBe('in_use')
    expect(db.calls.map((c) => [c.op, c.args])).toEqual([
      ['delete', []],
      ['delete.eq', ['id', 'l1']],
      ['delete.eq.select', ['id']],
    ])
  })

  it('правка или удаление без единой строки — запись пропала или нет прав', async () => {
    db.answers.cities = { data: [] }
    expect(await saveRecord('cities', 'c1', { name: 'Бишкек' })).toBe('not_found')
    expect(await deleteRecord('cities', 'c1')).toBe('not_found')
    db.answers.cities = { data: [{ id: 'c1' }] }
    expect(await deleteRecord('cities', 'c1')).toBeNull()
  })

  it('отказы базы переводятся в понятные ошибки', async () => {
    db.answers.categories = { error: { code: '23505', message: 'duplicate key' } }
    expect(
      await saveRecord('categories', null, {
        code: 'СО',
        name: 'x',
        description: null,
        is_active: true,
      }),
    ).toBe('duplicate')
    db.answers.locations = { error: { code: '23514', message: 'curator' } }
    expect(
      await saveRecord('locations', 'l1', {
        city_id: 'c1',
        brand_id: 'b1',
        address: 'x',
        curator_id: 'p9',
        questionnaire_id: null,
        check_limit: null,
        manager_email: null,
        status: 'active',
      }),
    ).toBe('invalid')
    db.answers.brands = { error: { code: '42501', message: 'row-level security' } }
    expect(
      await saveRecord('brands', null, {
        name: 'x',
        questionnaire_id: null,
        check_limit: 2000,
        visit_requirements: [],
        logo_path: null,
      }),
    ).toBe('forbidden')
  })
})
