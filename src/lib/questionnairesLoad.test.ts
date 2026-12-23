import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadQuestionnaires } from './questionnaires'

// Сводка опросников: какая версия показывается, максимум по scoring.ts, бренды, «действует с».

const db = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  inCalls: [] as { table: string; column: string; values: string[] }[],
}))

function query(table: string) {
  let rows = db.tables[table] ?? []
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    in: (column: string, values: string[]) => {
      db.inCalls.push({ table, column, values })
      rows = rows.filter((r) => values.includes(String((r as Record<string, unknown>)[column])))
      return chain
    },
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
      resolve({ data: rows, error: null }),
  }
  return chain
}

vi.mock('./supabase', () => ({ getSupabase: () => ({ from: query }) }))

const option = (id: string, points: number) => ({ id, points })
const question = (
  id: string,
  version: string,
  options: { id: string; points: number }[],
  extra: Partial<{ not_applicable: string; show_if_question_id: string; category_id: string }> = {},
) => ({
  id,
  version_id: version,
  section_id: `s-${version}`,
  category_id: extra.category_id ?? 'c1',
  not_applicable: extra.not_applicable ?? 'forbidden',
  show_if_question_id: extra.show_if_question_id ?? null,
  show_if_option_ids: extra.show_if_question_id ? ['o'] : null,
  question_options: options,
})

beforeEach(() => {
  db.inCalls = []
  db.tables = {
    questionnaires: [
      { id: 'q1', name: 'Основной', copied_from_id: null },
      { id: 'q2', name: 'Копия', copied_from_id: 'q1' },
      { id: 'q3', name: 'Без версий', copied_from_id: null },
    ],
    questionnaire_versions: [
      {
        id: 'q1v1',
        questionnaire_id: 'q1',
        number: 1,
        status: 'published',
        published_at: '2027-01-02T04:00:00Z',
      },
      // Опубликована 15-го в 23:59:59 по Бишкеку — действует с 16-го.
      {
        id: 'q1v2',
        questionnaire_id: 'q1',
        number: 2,
        status: 'published',
        published_at: '2027-03-15T17:59:59Z',
      },
      { id: 'q1v3', questionnaire_id: 'q1', number: 3, status: 'draft', published_at: null },
      { id: 'q2v1', questionnaire_id: 'q2', number: 1, status: 'draft', published_at: null },
    ],
    brands: [
      { id: 'b1', name: 'Нават', questionnaire_id: 'q1', next_questionnaire_id: null },
      { id: 'b2', name: 'Скайберри', questionnaire_id: 'q1', next_questionnaire_id: 'q2' },
    ],
    sections: [
      { id: 's1', version_id: 'q1v1' },
      { id: 's2', version_id: 'q1v2' },
      { id: 's3', version_id: 'q1v2' },
      { id: 's4', version_id: 'q1v3' },
      { id: 's5', version_id: 'q2v1' },
    ],
    questions: [
      // v1 и черновик v3 не должны попасть в сводку q1.
      question('a1', 'q1v1', [option('x', 100)]),
      question('c1', 'q1v3', [option('y', 50)]),
      // v2: 0–3, 0/5, «Неприменимо — максимум» и «исключать» входят в максимум.
      question('b1', 'q1v2', [option('b1-0', 0), option('b1-3', 3)]),
      question('b2', 'q1v2', [option('b2-0', 0), option('b2-5', 5)], { not_applicable: 'max' }),
      question('b3', 'q1v2', [option('b3-0', 0), option('b3-1', 1)], {
        not_applicable: 'exclude',
        category_id: 'c2',
      }),
      // Только штраф: максимум вопроса 0, не отрицательный.
      question('b4', 'q1v2', [option('b4-0', 0), option('b4-5', -5)]),
      // Условный вопрос в максимум версии не входит.
      question('b5', 'q1v2', [option('b5-3', 3)], { show_if_question_id: 'b1' }),
      // Черновик копии.
      question('d1', 'q2v1', [option('d1-1', 1), option('d1-2', 2)]),
    ],
  }
})

describe('loadQuestionnaires', () => {
  it('у опубликованного — последняя опубликованная версия, черновик отдельно', async () => {
    const { data, error } = await loadQuestionnaires()
    expect(error).toBeNull()
    const q1 = data!.list.find((q) => q.id === 'q1')!
    expect(q1.published?.id).toBe('q1v2')
    expect(q1.draft?.id).toBe('q1v3')
    expect(q1.stats).toEqual({ sections: 2, questions: 5, max: 3 + 5 + 1 + 0 })
  })

  it('вторая опубликованная версия действует со следующего полумесяца по Бишкеку', async () => {
    const q1 = (await loadQuestionnaires()).data!.list.find((q) => q.id === 'q1')!
    expect(q1.effectiveFrom?.toISOString()).toBe('2027-03-15T18:00:00.000Z')
  })

  it('без публикаций — числа черновика, «действует с» нет', async () => {
    const q2 = (await loadQuestionnaires()).data!.list.find((q) => q.id === 'q2')!
    expect(q2.published).toBeNull()
    expect(q2.effectiveFrom).toBeNull()
    expect(q2.draft?.id).toBe('q2v1')
    expect(q2.copiedFrom).toBe('Основной')
    expect(q2.stats).toEqual({ sections: 1, questions: 1, max: 2 })
  })

  it('опросник без версий — нули', async () => {
    const q3 = (await loadQuestionnaires()).data!.list.find((q) => q.id === 'q3')!
    expect(q3.published).toBeNull()
    expect(q3.draft).toBeNull()
    expect(q3.stats).toEqual({ sections: 0, questions: 0, max: 0 })
  })

  it('бренды: текущие и ждущие публикации', async () => {
    const list = (await loadQuestionnaires()).data!.list
    expect(list.find((q) => q.id === 'q1')!.brands).toEqual(['Нават', 'Скайберри'])
    expect(list.find((q) => q.id === 'q1')!.pendingBrands).toEqual([])
    expect(list.find((q) => q.id === 'q2')!.pendingBrands).toEqual(['Скайберри'])
  })

  it('содержимое запрашивается только для показываемых версий', async () => {
    await loadQuestionnaires()
    for (const call of db.inCalls) expect([...call.values].sort()).toEqual(['q1v2', 'q2v1'])
  })

  it('первая опубликованная версия действует с момента публикации', async () => {
    db.tables.questionnaire_versions = (db.tables.questionnaire_versions ?? []).filter(
      (v) => (v as { id: string }).id !== 'q1v1',
    )
    const q1 = (await loadQuestionnaires()).data!.list.find((q) => q.id === 'q1')!
    expect(q1.effectiveFrom?.toISOString()).toBe('2027-03-15T17:59:59.000Z')
  })
})
