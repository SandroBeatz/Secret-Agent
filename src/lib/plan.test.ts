import { beforeEach, describe, expect, it, vi } from 'vitest'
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
  sentChoice,
  savePlan,
  summarize,
  type PlanChoice,
  type PlanRow,
} from './plan'

const db = vi.hoisted(() => {
  const upsert = vi.fn()
  const from = vi.fn(() => ({ upsert }))
  return { upsert, from }
})
vi.mock('./supabase', () => ({ getSupabase: () => ({ from: db.from }) }))

beforeEach(() => {
  db.upsert.mockReset()
  db.from.mockClear()
})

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
    cancelled: false,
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
    // null — «не менял»: требования задания с добавкой куратора не попадают в черновик.
    expect(savedChoice(r)).toEqual({ included: true, curatorId: null, requirements: null })
    expect(effective(r, savedChoice(r)).requirements).toEqual(['Горячее', 'Десерт', 'От куратора'])
  })

  it('отменённое задание само в план не возвращается', () => {
    const r = row({ item_included: true, item_changed: false, cancelled: true })
    expect(savedChoice(r).included).toBe(false)
    expect(savedChoice({ ...r, item_changed: true }).included).toBe(true)
  })

  it('правку опередил агент — проблема, которую можно отменить', () => {
    const r = row({
      item_included: false,
      item_changed: true,
      assignment_id: 'a1',
      assignment_status: 'assigned',
      assignment_curator_id: 'k1',
      assignment_requirements: [],
    })
    expect(problemsOf(r, savedChoice(r))).toEqual(['assignment_started'])
    expect(problemsOf(r, sentChoice(r))).toEqual([])
  })

  it('куратор черновика отключён или из другого города', () => {
    const r = row({ item_included: true, item_curator_id: 'k2', item_changed: true })
    expect(problemsOf(r, savedChoice(r), curators)).toEqual(['curator_inactive'])
    expect(problemsOf(r, savedChoice(r))).toEqual([])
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

describe('план: запреты по всем статусам (решение 3 в #67, как send_plan)', () => {
  // Убрать локацию и сменить куратора — только пока агент не назначен (planned).
  // Требования — пока агент не взялся (planned, assigned). Отказ и отмена в план не попадают.
  it.each([
    ['planned', false, false],
    ['assigned', true, false],
    ['accepted', true, true],
    ['in_progress', true, true],
    ['curator_review', true, true],
    ['admin_review', true, true],
    ['approved', true, true],
    ['returned', true, true],
    ['overdue', true, true],
  ] as const)('%s', (status, assigned, started) => {
    expect(locks(row({ assignment_id: 'a1', assignment_status: status }))).toEqual({
      inclusion: assigned,
      curator: assigned,
      requirements: started,
    })
  })
})

describe('план: приостановленные и снятые локации', () => {
  it('приостановленную можно включить черновиком', () => {
    const r = row({ location_active: false, item_included: true, item_changed: true })
    expect(savedChoice(r).included).toBe(true)
    expect(problemsOf(r, savedChoice(r))).toEqual([])
  })

  it('приостановленная вне плана — без предупреждений, даже без куратора и опросника', () => {
    const r = row({ location_active: false, location_curator_id: null, has_questionnaire: false })
    expect(problemsOf(r, savedChoice(r))).toEqual([])
  })

  it('задание сняли (в строке его нет) — решает черновик, отправленный ранее', () => {
    const r = row({ item_included: true, item_changed: false, item_requirements: ['Своё'] })
    expect(savedChoice(r)).toEqual({ included: true, curatorId: null, requirements: ['Своё'] })
  })

  it('куратор на период закрывает «нет куратора» у локации', () => {
    const r = row({ location_curator_id: null })
    expect(problemsOf(r, { included: true, curatorId: 'k2', requirements: null })).toEqual([])
  })

  it('куратор задания сменился в справочнике — на экране остаётся куратор задания', () => {
    const r = row({
      location_curator_id: 'k2',
      assignment_id: 'a1',
      assignment_status: 'planned',
      assignment_curator_id: 'k1',
      assignment_requirements: ['Горячее', 'Десерт'],
    })
    expect(effective(r, savedChoice(r)).curatorId).toBe('k1')
  })
})

describe('план: итоги с правками', () => {
  it('приостановленная включена, другой куратор, лимит локации', () => {
    const rows = [
      row(),
      row({ location_id: 'l2', location_active: false, check_limit: 1500 }),
      row({ location_id: 'l3', check_limit: 2500 }),
    ]
    const choices = new Map<string, PlanChoice>([
      ['l2', { included: true, curatorId: 'k2', requirements: null }],
      ['l3', { included: false, curatorId: null, requirements: null }],
    ])
    const summary = summarize(rows, choices, curators)
    expect(summary).toMatchObject({ included: 2, total: 3, compensation: 3500 })
    expect(summary.curators.map((c) => [c.id, c.count])).toEqual([
      ['k1', 1],
      ['k2', 1],
    ])
  })

  it('локация без куратора не попадает в разбивку по кураторам', () => {
    const rows = [row({ location_curator_id: null }), row({ location_id: 'l2' })]
    expect(summarize(rows, new Map(), curators)).toMatchObject({
      included: 2,
      curators: [{ id: 'k1', count: 1 }],
    })
  })
})

describe('план: даты на стыке месяцев', () => {
  it.each([
    // Дедлайн хранится как полночь по Бишкеку после последнего дня сдачи.
    ['2027-02-28T18:00:00Z', '2027-02-28'],
    ['2028-02-29T18:00:00Z', '2028-02-29'],
    ['2027-01-15T18:00:00Z', '2027-01-15'],
    ['2026-12-31T18:00:00Z', '2026-12-31'],
    ['2027-03-01T00:00:00+06:00', '2027-02-28'],
  ])('дедлайн %s — последний день %s', (deadline, day) => {
    expect(deadlineDay(deadline)).toBe(day)
  })

  it('периоды февраля', () => {
    expect(formatPeriod('2027-02-16', '2027-02-28')).toBe('16–28 февраля')
    expect(formatPeriod('2028-02-16', '2028-02-29')).toBe('16–29 февраля')
    expect(formatPeriod('2027-02-01', '2027-02-15')).toBe('1–15 февраля')
  })

  it.each([
    [{ code: '23514', hint: 'deadline_early' }, 'deadline_early'],
    [{ code: '23514', hint: 'no_questionnaire' }, 'no_questionnaire'],
    // Неактивный или чужой куратор в черновике: база отвечает проверкой без подсказки.
    [{ code: '23514', hint: null }, 'invalid'],
    [{ code: '23502' }, 'invalid'],
    [{ code: '22P02' }, 'invalid'],
    [{ message: 'TypeError: Load failed' }, 'network'],
    [{ code: '42501', hint: 'no_curator' }, 'forbidden'],
  ])('ошибка %o', (error, expected) => {
    expect(planError(error)).toBe(expected)
  })
})

describe('план: сохранение черновика', () => {
  const rows = [
    row(),
    row({ location_id: 'l2' }),
    row({
      location_id: 'l3',
      assignment_id: 'a3',
      assignment_status: 'assigned',
      assignment_curator_id: 'k1',
      assignment_requirements: ['Горячее', 'Десерт', 'От куратора'],
    }),
  ]

  it('без правок не пишет в базу', async () => {
    const same = new Map<string, PlanChoice>([['l1', savedChoice(rows[0]!)]])
    expect(await savePlan('p1', rows, same)).toBeNull()
    expect(db.from).not.toHaveBeenCalled()
  })

  it('пишет только изменённые строки', async () => {
    db.upsert.mockResolvedValue({ error: null })
    const choices = new Map<string, PlanChoice>([
      ['l1', { included: true, curatorId: null, requirements: null }],
      ['l2', { included: false, curatorId: null, requirements: null }],
      [
        'l3',
        { included: true, curatorId: 'k2', requirements: ['Горячее', 'Десерт', 'От куратора'] },
      ],
    ])
    expect(await savePlan('p1', rows, choices)).toBeNull()
    expect(db.from).toHaveBeenCalledWith('plan_items')
    expect(db.upsert).toHaveBeenCalledWith([
      expect.objectContaining({
        period_id: 'p1',
        location_id: 'l2',
        included: false,
        curator_id: null,
      }),
      // Смена куратора не стирает требование, которое добавил куратор (решение 4).
      {
        period_id: 'p1',
        location_id: 'l3',
        included: true,
        curator_id: 'k2',
        requirements: ['Горячее', 'Десерт', 'От куратора'],
      },
    ])
  })

  it('ошибка базы — код для экрана', async () => {
    db.upsert.mockResolvedValue({ error: { code: '42501' } })
    const choices = new Map<string, PlanChoice>([
      ['l1', { included: false, curatorId: null, requirements: null }],
    ])
    expect(await savePlan('p1', rows, choices)).toBe('forbidden')
  })
})
