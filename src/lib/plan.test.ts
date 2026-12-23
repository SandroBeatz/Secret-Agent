import { describe, expect, it } from 'vitest'
import { formatDayShort, formatPeriod } from './format'
import {
  byCity,
  deadlineDay,
  effective,
  lastScore,
  locks,
  planError,
  problemsOf,
  savedChoice,
  summarize,
  type PlanChoice,
  type PlanRow,
} from './plan'

function row(patch: Partial<PlanRow> = {}): PlanRow {
  return {
    location_id: 'l1',
    city_id: 'c1',
    city_name: 'Бишкек',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    location_active: true,
    location_curator_id: 'k1',
    has_questionnaire: true,
    check_limit: 2000,
    template: ['Горячее', 'Десерт'],
    item_included: null,
    item_curator_id: null,
    item_requirements: null,
    item_changed: null,
    assignment_id: null,
    assignment_status: null,
    assignment_curator_id: null,
    assignment_requirements: null,
    last_visit_at: null,
    last_score_points: null,
    last_score_max: null,
    ...patch,
  }
}

const curators = [
  { id: 'k1', full_name: 'Айгерим', city_id: 'c1' },
  { id: 'k2', full_name: 'Нурлан', city_id: 'c2' },
]

describe('план: что выбрано', () => {
  it('по умолчанию: активная локация в плане, куратор и требования по умолчанию', () => {
    expect(savedChoice(row())).toEqual({ included: true, curatorId: null, requirements: null })
    expect(effective(row(), savedChoice(row()))).toEqual({
      included: true,
      curatorId: 'k1',
      requirements: ['Горячее', 'Десерт'],
      fromTemplate: true,
    })
  })

  it('приостановленная локация по умолчанию не в плане', () => {
    expect(savedChoice(row({ location_active: false })).included).toBe(false)
  })

  it('черновик поверх значений по умолчанию', () => {
    const r = row({
      item_included: true,
      item_curator_id: 'k3',
      item_requirements: ['Картой'],
      item_changed: true,
    })
    expect(effective(r, savedChoice(r))).toMatchObject({
      curatorId: 'k3',
      requirements: ['Картой'],
      fromTemplate: false,
    })
  })

  it('отправленное задание без правок после отправки — то, что получил куратор', () => {
    const r = row({
      item_included: true,
      item_changed: false,
      assignment_id: 'a1',
      assignment_status: 'assigned',
      assignment_curator_id: 'k1',
      assignment_requirements: ['Горячее', 'Десерт', 'От куратора'],
    })
    expect(savedChoice(r)).toEqual({
      included: true,
      curatorId: null,
      requirements: ['Горячее', 'Десерт', 'От куратора'],
    })
  })

  it('отправленное задание с шаблоном — «из шаблона бренда»', () => {
    const r = row({
      assignment_id: 'a1',
      assignment_status: 'planned',
      assignment_curator_id: 'k2',
      assignment_requirements: ['Горячее', 'Десерт'],
    })
    expect(savedChoice(r)).toEqual({ included: true, curatorId: 'k2', requirements: null })
  })

  it('правка после отправки важнее задания', () => {
    const r = row({
      item_included: false,
      item_changed: true,
      assignment_id: 'a1',
      assignment_status: 'planned',
      assignment_curator_id: 'k1',
      assignment_requirements: [],
    })
    expect(savedChoice(r).included).toBe(false)
  })
})

describe('план: запреты и проблемы', () => {
  it.each([
    [null, false, false, false],
    ['planned', false, false, false],
    ['assigned', true, true, false],
    ['accepted', true, true, true],
  ] as const)('задание %s', (status, inclusion, curator, requirements) => {
    expect(locks(row({ assignment_status: status }))).toEqual({ inclusion, curator, requirements })
  })

  it('нет куратора и опросника — только у локаций в плане', () => {
    const r = row({ location_curator_id: null, has_questionnaire: false })
    expect(problemsOf(r, savedChoice(r))).toEqual(['no_curator', 'no_questionnaire'])
    expect(problemsOf(r, { included: false, curatorId: null, requirements: null })).toEqual([])
    expect(problemsOf(r, { included: true, curatorId: 'k1', requirements: null })).toEqual([
      'no_questionnaire',
    ])
  })

  it('задание уже отправлено — опросник не проверяем', () => {
    const r = row({
      has_questionnaire: false,
      assignment_id: 'a1',
      assignment_status: 'planned',
      assignment_curator_id: 'k1',
      assignment_requirements: [],
    })
    expect(problemsOf(r, savedChoice(r))).toEqual([])
  })
})

describe('план: итоги', () => {
  const rows = [
    row(),
    row({ location_id: 'l2', check_limit: 2500 }),
    row({ location_id: 'l3', city_id: 'c2', city_name: 'Ош', location_curator_id: 'k2' }),
    row({ location_id: 'l4', location_active: false }),
  ]

  it('локации, компенсации, кураторы', () => {
    const choices = new Map<string, PlanChoice>([
      ['l2', { included: false, curatorId: null, requirements: null }],
    ])
    expect(summarize(rows, choices, curators)).toEqual({
      included: 2,
      total: 4,
      compensation: 4000,
      curators: [
        { id: 'k1', name: 'Айгерим', city: 'Бишкек', count: 1 },
        { id: 'k2', name: 'Нурлан', city: 'Ош', count: 1 },
      ],
    })
  })

  it('по городам', () => {
    expect(byCity(rows).map((g) => [g.name, g.rows.length])).toEqual([
      ['Бишкек', 3],
      ['Ош', 1],
    ])
  })

  it('балл прошлого визита в процентах', () => {
    expect(lastScore(row({ last_score_points: 33, last_score_max: 40 }))).toBe(83)
    expect(lastScore(row())).toBeNull()
    expect(lastScore(row({ last_score_points: 0, last_score_max: 0 }))).toBeNull()
  })
})

describe('план: даты и ошибки', () => {
  it('дедлайн — день по Бишкеку', () => {
    expect(deadlineDay('2026-12-31T18:00:00Z')).toBe('2026-12-31')
    expect(formatDayShort('2026-02-28')).toBe('28 февр')
  })

  it('период', () => {
    expect(formatPeriod('2026-12-16', '2026-12-31')).toBe('16–31 декабря')
    expect(formatPeriod('2026-12-30', '2027-01-14')).toBe('30 декабря – 14 января')
  })

  it.each([
    [{ code: '23514', hint: 'no_curator' }, 'no_curator'],
    [{ code: '23514', hint: 'assignment_started' }, 'assignment_started'],
    [{ code: '23514', hint: 'other' }, 'invalid'],
    [{ code: '42501' }, 'forbidden'],
    [{ code: 'P0002' }, 'not_found'],
    [{ message: 'TypeError: Failed to fetch' }, 'network'],
    [{ code: 'XX000' }, 'server'],
  ])('ошибка %o', (error, expected) => {
    expect(planError(error)).toBe(expected)
  })
})
