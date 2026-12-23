import { describe, expect, it } from 'vitest'
import { delta, fewData, MIN_REPORTS, roundPercent } from './analytics'
import { scoreReport, type NotApplicableRule, type ScoreQuestion } from './scoring'

describe('показатели аналитики', () => {
  it('изменение к прошлому периоду — в процентных пунктах, без прошлого — нет', () => {
    expect(delta(78, 74)).toBe(4)
    expect(delta(60, 66.5)).toBe(-7)
    expect(delta(78.4, 77.6)).toBe(0)
    expect(delta(78, null)).toBeNull()
    expect(delta(null, 50)).toBeNull()
  })

  it('мало данных — меньше трёх отчётов', () => {
    expect(MIN_REPORTS).toBe(3)
    expect(fewData(0)).toBe(true)
    expect(fewData(2)).toBe(true)
    expect(fewData(3)).toBe(false)
  })

  it('процент округляется только при показе', () => {
    expect(roundPercent(52.941176)).toBe(53)
    expect(roundPercent(44.5)).toBe(45)
    expect(roundPercent(null)).toBeNull()
    expect(roundPercent(Number.NaN)).toBeNull()
  })
})

// Тот же опросник и те же ответы, что во втором блоке supabase/tests/analytics.test.sql:
// итоги отчётов там записаны вручную, здесь они сверяются со scoring.ts.
describe('итоги отчётов для аналитики совпадают со scoring.ts', () => {
  const SU = 'СУ'
  const SO = 'СО'
  const SB = 'СБ'
  const opts = (id: string, points: number[]) =>
    points.map((p) => ({ id: `${id}:${p}`, points: p }))
  const question = (
    id: string,
    categoryId: string,
    points: number[],
    notApplicable: NotApplicableRule = 'forbidden',
    showIf?: { questionId: string; optionIds: string[] },
  ): ScoreQuestion => ({
    id,
    sectionId: 's',
    categoryId,
    notApplicable,
    options: opts(id, points),
    ...(showIf ? { showIf } : {}),
  })
  const v1: ScoreQuestion[] = [
    question('QA', SU, [3, 2, 1, 0]),
    question('QB', SO, [5, 0], 'max'),
    question('QC', SO, [0, 1, 3, 5], 'exclude'),
    question('QD', SO, [0, -3], 'max'),
    question('QH', SU, [-2, 0, 2]),
    question('QE', SB, [3, 0]),
    question('QF', SB, [3, 0], 'forbidden', { questionId: 'QE', optionIds: ['QE:3'] }),
    question('QG', SB, [3, 2, 1], 'exclude', { questionId: 'QF', optionIds: ['QF:3'] }),
  ]
  const v2 = [...v1, question('QN', SO, [3, 0])]

  type Given = Record<string, number | 'na'>
  const answers = (given: Given) =>
    Object.fromEntries(
      Object.entries(given).map(([id, v]) => [
        id,
        v === 'na' ? { notApplicable: true as const } : { optionId: `${id}:${v}` },
      ]),
    )
  const percents = (given: Given, questions = v1) => {
    const r = scoreReport(questions, answers(given))
    expect(r.unanswered).toEqual([])
    expect(r.invalid).toEqual([])
    return {
      points: r.total.points,
      max: r.total.max,
      [SU]: r.byCategory[SU]!.percent,
      [SO]: r.byCategory[SO]!.percent,
      [SB]: r.byCategory[SB]!.percent,
    }
  }

  it('R1: «Неприменимо» обоих видов, штраф, вариант ниже нуля, цепочка условий', () => {
    const r = percents({ QA: 2, QB: 'na', QC: 'na', QD: -3, QH: -2, QE: 3, QF: 3, QG: 1 })
    expect(r).toMatchObject({ points: 9, max: 19, [SU]: 0, [SO]: 40 })
    expect(r[SB]).toBeCloseTo(700 / 9)
  })

  it('R2: ответы на скрытые вопросы цепочки не считаются', () => {
    expect(percents({ QA: 3, QB: 0, QC: 5, QD: 0, QH: 2, QE: 0, QF: 3, QG: 3 })).toEqual({
      points: 10,
      max: 18,
      [SU]: 100,
      [SO]: 50,
      [SB]: 0,
    })
  })

  it('R3: сумма ниже нуля — процент 0', () => {
    const r = scoreReport(v1, answers({ QA: 0, QB: 0, QC: 0, QD: -3, QH: -2, QE: 0 }))
    expect(r.total).toEqual({ points: -5, max: 18, percent: 0 })
    expect(r.byCategory[SU]).toEqual({ points: -2, max: 5, percent: 0 })
    expect(r.byCategory[SO]).toEqual({ points: -3, max: 10, percent: 0 })
  })

  it('R5 (v2) и R6 (копия): новый вопрос, «Неприменимо: максимум» при максимуме 0', () => {
    const r5 = percents({ QA: 1, QN: 3, QB: 5, QC: 3, QD: 0, QH: 0, QE: 0 }, v2)
    expect(r5).toMatchObject({ points: 12, max: 21, [SU]: 20, [SB]: 0 })
    expect(r5[SO]).toBeCloseTo(1100 / 13)
    expect(
      percents({ QA: 3, QN: 0, QB: 5, QC: 'na', QD: 'na', QH: 2, QE: 3, QF: 0, QG: 3 }, v2),
    ).toEqual({ points: 13, max: 19, [SU]: 100, [SO]: 62.5, [SB]: 50 })
  })

  it('R7 и сломанное условие R8', () => {
    expect(percents({ QA: 3, QB: 5, QC: 5, QD: 0, QH: 2, QE: 0 })).toEqual({
      points: 15,
      max: 18,
      [SU]: 100,
      [SO]: 100,
      [SB]: 0,
    })
    // Так условие без вопроса передаёт scoring.ts функция submit-report.
    const broken = v1.map((q) =>
      q.id === 'QF' ? { ...q, showIf: { questionId: '', optionIds: ['QE:3'] } } : q,
    )
    const r8 = scoreReport(broken, answers({ QA: 3, QE: 3, QF: 0, QG: 3 }))
    expect(r8.hidden.sort()).toEqual(['QF', 'QG'])
  })
})
