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

// Дополнительные границы (#43, раздел 5 «Как устроено»): ожидания — из SPEC.md.
describe('minutesBetween: границы', () => {
  it('ровно минута — 1, на миллисекунду меньше — 0', () => {
    const seated = '2026-12-24T08:00:00.000Z'
    expect(minutesBetween({ seated, menu: '2026-12-24T08:01:00.000Z' }, 'seated', 'menu')).toBe(1)
    expect(minutesBetween({ seated, menu: '2026-12-24T08:00:59.999Z' }, 'seated', 'menu')).toBe(0)
  })

  it('отметки в одно мгновение — 0, а не подсказка', () => {
    const at = '2026-12-24T08:00:00.000Z'
    expect(minutesBetween({ seated: at, menu: at }, 'seated', 'menu')).toBe(0)
  })

  it('«до» раньше «от» даже на секунду — null', () => {
    const marks = { seated: '2026-12-24T08:00:01.000Z', menu: '2026-12-24T08:00:00.000Z' }
    expect(minutesBetween(marks, 'seated', 'menu')).toBeNull()
  })

  it('нет только «от» — null', () => {
    expect(minutesBetween({ menu: '2026-12-24T08:00:00.000Z' }, 'seated', 'menu')).toBeNull()
  })

  it('полночь по Бишкеку, конец месяца и года, февраль', () => {
    // 31 декабря 23:50 → 1 января 00:10 по Бишкеку.
    const nye = { seated: '2026-12-31T17:50:00.000Z', bill: '2026-12-31T18:10:00.000Z' }
    expect(minutesBetween(nye, 'seated', 'bill')).toBe(20)
    // 28 февраля 23:55 → 1 марта 00:05 (2027 не високосный).
    const feb = { seated: '2027-02-28T17:55:00.000Z', bill: '2027-02-28T18:05:00.000Z' }
    expect(minutesBetween(feb, 'seated', 'bill')).toBe(10)
  })

  it('отметки с другим поясом в строке считаются как моменты', () => {
    const marks = { seated: '2026-12-24T14:02:00+06:00', menu: '2026-12-24T08:09:00Z' }
    expect(minutesBetween(marks, 'seated', 'menu')).toBe(7)
  })
})

describe('suggestedOption: границы', () => {
  const steps: QuestionTimer = {
    from: 'seated',
    to: 'menu',
    steps: [
      { max_minutes: 5, points: 3 },
      { max_minutes: 10, points: 2 },
    ],
  }

  it('минуты равны границе — балл этого шага, на минуту больше — следующий', () => {
    expect(suggestedOption(steps, 5, options)?.points).toBe(3)
    expect(suggestedOption(steps, 6, options)?.points).toBe(2)
    expect(suggestedOption(steps, 10, options)?.points).toBe(2)
  })

  it('дольше последнего шага — наименьший балл, где бы он ни стоял в списке', () => {
    const shuffled = [
      { id: 'x', points: 2 },
      { id: 'low', points: 0 },
      { id: 'y', points: 3 },
    ]
    expect(suggestedOption(steps, 11, shuffled)?.id).toBe('low')
  })

  it('дольше всех шагов — наименьший балл, даже если он отрицательный (штраф)', () => {
    const penalty = [
      { id: 'no', points: 0 },
      { id: 'yes', points: -5 },
    ]
    const timer: QuestionTimer = {
      from: 'seated',
      to: 'menu',
      steps: [{ max_minutes: 10, points: 0 }],
    }
    expect(suggestedOption(timer, 10, penalty)?.id).toBe('no')
    expect(suggestedOption(timer, 11, penalty)?.id).toBe('yes')
  })

  it('балла шага нет среди вариантов — нечего предлагать, хотя дальше есть подходящий шаг', () => {
    const broken: QuestionTimer = {
      from: 'seated',
      to: 'menu',
      steps: [
        { max_minutes: 5, points: 7 },
        { max_minutes: 10, points: 2 },
      ],
    }
    expect(suggestedOption(broken, 3, options)).toBeNull()
    expect(suggestedOption(broken, 8, options)?.points).toBe(2)
  })

  it('не меняет порядок шагов в самом вопросе', () => {
    const before = timer.steps.map((s) => s.max_minutes)
    suggestedOption(timer, 7, options)
    expect(timer.steps.map((s) => s.max_minutes)).toEqual(before)
  })
})

describe('markAt: пояс Бишкека и полночь', () => {
  it('не зависит от пояса устройства', () => {
    const saved = process.env.TZ
    try {
      for (const zone of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
        process.env.TZ = zone
        expect(markAt('14:09', '2026-12-24T08:00:00.000Z')).toBe('2026-12-24T08:09:00.000Z')
        // Пришли в 23:30 по Бишкеку, в Лос-Анджелесе ещё утро 24-го.
        expect(markAt('00:20', '2026-12-24T17:30:00.000Z')).toBe('2026-12-24T18:20:00.000Z')
      }
    } finally {
      process.env.TZ = saved
    }
  })

  it('приход после полуночи по Бишкеку, когда в UTC ещё прошлый день', () => {
    // 25 декабря 00:10 по Бишкеку = 24 декабря 18:10 UTC. День — 25-е.
    expect(markAt('00:40', '2026-12-24T18:10:00.000Z')).toBe('2026-12-24T18:40:00.000Z')
  })

  it('через полночь в конце месяца, года и февраля', () => {
    // 31 декабря 23:40 → счёт 00:15 1 января.
    expect(markAt('00:15', '2026-12-31T17:40:00.000Z')).toBe('2026-12-31T18:15:00.000Z')
    // 28 февраля 2027 23:40 → 1 марта.
    expect(markAt('00:15', '2027-02-28T17:40:00.000Z')).toBe('2027-02-28T18:15:00.000Z')
    // Високосный 2028: 28 февраля → 29 февраля.
    expect(markAt('00:15', '2028-02-28T17:40:00.000Z')).toBe('2028-02-28T18:15:00.000Z')
  })

  it('берётся день, ближайший к приходу, в обе стороны от полуночи', () => {
    // Приход 15:00 по Бишкеку: 11:59 того же дня ближе, чем завтра.
    expect(markAt('11:59', '2026-12-24T09:00:00.000Z')).toBe('2026-12-24T05:59:00.000Z')
    // Приход 00:05 25-го: 23:58 — это вчера, за семь минут до прихода.
    expect(markAt('23:58', '2026-12-24T18:05:00.000Z')).toBe('2026-12-24T17:58:00.000Z')
    // Приход 23:50: 00:20 — уже следующий день.
    expect(markAt('00:20', '2026-12-24T17:50:00.000Z')).toBe('2026-12-24T18:20:00.000Z')
  })

  it('время намного раньше прихода — следующий день (SPEC, раздел 5, #43)', () => {
    // Приход 15:00 по Бишкеку, ввели 02:59 — это ночь после визита, а не утро до него.
    expect(markAt('02:59', '2026-12-24T09:00:00.000Z')).toBe('2026-12-24T20:59:00.000Z')
  })

  it('без прихода — сегодня по Бишкеку, даже если на устройстве другой день', () => {
    const saved = process.env.TZ
    try {
      process.env.TZ = 'America/New_York'
      // 16 декабря 02:00 в Бишкеке = 15 декабря 20:00 UTC = 15 декабря 15:00 в Нью-Йорке.
      const now = new Date('2026-12-15T20:00:00.000Z')
      expect(markAt('01:30', null, now)).toBe('2026-12-15T19:30:00.000Z')
    } finally {
      process.env.TZ = saved
    }
  })

  it('невозможное время — null', () => {
    expect(markAt('25:00', '2026-12-24T08:00:00.000Z')).toBeNull()
    expect(markAt('12:60', '2026-12-24T08:00:00.000Z')).toBeNull()
    expect(markAt('14:09:30', '2026-12-24T08:00:00.000Z')).toBeNull()
  })
})
