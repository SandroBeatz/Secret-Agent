import { describe, expect, it } from 'vitest'
import {
  markAt,
  minutesBetween,
  suggestedOption,
  toTimeMarks,
  toTimer,
  type QuestionTimer,
} from './timeMarks'

const options = [
  { id: 'a', points: 3 },
  { id: 'b', points: 2 },
  { id: 'c', points: 1 },
  { id: 'd', points: 0 },
]
const timer: QuestionTimer = {
  from: 'seated',
  to: 'menu',
  // Не по порядку: сортировка — дело расчёта.
  steps: [
    { max_minutes: 10, points: 2 },
    { max_minutes: 5, points: 3 },
    { max_minutes: 15, points: 1 },
  ],
}

describe('minutesBetween', () => {
  it('считает целые минуты, округляя вниз', () => {
    const marks = { seated: '2026-12-24T08:02:00.000Z', menu: '2026-12-24T08:09:59.000Z' }
    expect(minutesBetween(marks, 'seated', 'menu')).toBe(7)
  })

  it('ноль минут, если отметки в одну минуту', () => {
    const marks = { seated: '2026-12-24T08:02:00.000Z', menu: '2026-12-24T08:02:30.000Z' }
    expect(minutesBetween(marks, 'seated', 'menu')).toBe(0)
  })

  it('нет отметки — null', () => {
    expect(minutesBetween({ seated: '2026-12-24T08:02:00.000Z' }, 'seated', 'menu')).toBeNull()
    expect(minutesBetween({}, 'seated', 'menu')).toBeNull()
  })

  it('«до» раньше «от» — null', () => {
    const marks = { seated: '2026-12-24T08:10:00.000Z', menu: '2026-12-24T08:02:00.000Z' }
    expect(minutesBetween(marks, 'seated', 'menu')).toBeNull()
  })

  it('через полночь', () => {
    const marks = { seated: '2026-12-24T17:55:00.000Z', bill: '2026-12-24T18:20:00.000Z' }
    expect(minutesBetween(marks, 'seated', 'bill')).toBe(25)
  })
})

describe('suggestedOption', () => {
  it('первый шаг, куда укладываются минуты', () => {
    expect(suggestedOption(timer, 0, options)?.id).toBe('a')
    expect(suggestedOption(timer, 5, options)?.id).toBe('a')
    expect(suggestedOption(timer, 6, options)?.id).toBe('b')
    expect(suggestedOption(timer, 10, options)?.id).toBe('b')
    expect(suggestedOption(timer, 15, options)?.id).toBe('c')
  })

  it('дольше всех шагов — наименьший балл', () => {
    expect(suggestedOption(timer, 16, options)?.id).toBe('d')
    const penalty = [...options, { id: 'e', points: -5 }]
    expect(suggestedOption(timer, 90, penalty)?.id).toBe('e')
  })

  it('без шагов — наименьший балл', () => {
    expect(suggestedOption({ ...timer, steps: [] }, 3, options)?.id).toBe('d')
  })

  it('варианта с баллом шага нет — предлагать нечего', () => {
    expect(suggestedOption(timer, 3, [{ id: 'x', points: 7 }])).toBeNull()
    expect(suggestedOption(timer, 3, [])).toBeNull()
  })
})

describe('toTimeMarks и toTimer', () => {
  it('оставляют только известные отметки со временем', () => {
    expect(
      toTimeMarks({ seated: '2026-12-24T08:00:00Z', lunch: '2026-12-24T08:00:00Z', menu: 5 }),
    ).toEqual({ seated: '2026-12-24T08:00:00Z' })
    expect(toTimeMarks(null)).toEqual({})
    expect(toTimeMarks([])).toEqual({})
    expect(toTimeMarks({ menu: 'вчера' })).toEqual({})
  })

  it('читают связь вопроса и отбрасывают сломанную', () => {
    expect(toTimer({ from: 'seated', to: 'menu', steps: [{ max_minutes: 5, points: 3 }] })).toEqual(
      {
        from: 'seated',
        to: 'menu',
        steps: [{ max_minutes: 5, points: 3 }],
      },
    )
    expect(toTimer(null)).toBeNull()
    expect(toTimer({ from: 'menu', to: 'menu', steps: [] })).toBeNull()
    expect(toTimer({ from: 'lunch', to: 'menu', steps: [] })).toBeNull()
    expect(toTimer({ from: 'seated', to: 'menu' })).toBeNull()
  })
})

describe('markAt', () => {
  it('время в день прихода по Бишкеку', () => {
    expect(markAt('14:09', '2026-12-24T08:00:00.000Z')).toBe('2026-12-24T08:09:00.000Z')
  })

  it('без прихода — сегодня по Бишкеку', () => {
    const now = new Date('2026-12-24T20:00:00.000Z') // 25 декабря, 02:00 в Бишкеке
    expect(markAt('01:30', null, now)).toBe('2026-12-24T19:30:00.000Z')
  })

  it('после полуночи — следующий день', () => {
    // Пришли в 23:30 по Бишкеку, счёт в 00:20.
    expect(markAt('00:20', '2026-12-24T17:30:00.000Z')).toBe('2026-12-24T18:20:00.000Z')
  })

  it('немного раньше прихода — тот же день', () => {
    expect(markAt('13:50', '2026-12-24T08:00:00.000Z')).toBe('2026-12-24T07:50:00.000Z')
  })

  it('неверное время — null', () => {
    expect(markAt('', null)).toBeNull()
    expect(markAt('1:5', null)).toBeNull()
  })
})
