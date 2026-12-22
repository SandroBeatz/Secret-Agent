import { describe, expect, it } from 'vitest'
import {
  isQuestionVisible,
  percentOf,
  questionMax,
  scoreReport,
  versionMaximums,
  type ScoreQuestion,
} from './scoring'

function scale(id: string, points: number[]): ScoreQuestion['options'] {
  return points.map((p) => ({ id: `${id}:${p}`, points: p }))
}

function q(
  id: string,
  points: number[],
  extra: Partial<Omit<ScoreQuestion, 'id' | 'options'>> = {},
): ScoreQuestion {
  return {
    id,
    sectionId: 'entrance',
    categoryId: 'SO',
    notApplicable: 'forbidden',
    options: scale(id, points),
    ...extra,
  }
}

const pick = (id: string, points: number) => ({ optionId: `${id}:${points}` })
const NA = { notApplicable: true } as const

describe('максимум вопроса по виду шкалы', () => {
  it.each([
    ['0–3', [0, 1, 2, 3], 3],
    ['да/нет 0/3', [0, 3], 3],
    ['да/нет 0/5', [0, 5], 5],
    ['неравномерная 0/1/3/5', [0, 1, 3, 5], 5],
    ['по времени 1/2/3', [1, 2, 3], 3],
    ['без нуля 3/4/5', [3, 4, 5], 5],
    ['без нуля 1–5', [1, 2, 3, 4, 5], 5],
    ['со штрафом 0/−5', [0, -5], 0],
    ['порядок вариантов не важен', [5, 0, 3], 5],
  ])('%s', (_, points, max) => {
    expect(questionMax(q('x', points))).toBe(max)
  })
})

describe('сумма и максимум', () => {
  it('складывает выбранные баллы и максимумы вопросов', () => {
    const questions = [
      q('clean', [0, 1, 2, 3]),
      q('menu', [0, 1, 3, 5]),
      q('food', [3, 4, 5]),
      q('time', [1, 2, 3]),
    ]
    const result = scoreReport(questions, {
      clean: pick('clean', 2),
      menu: pick('menu', 3),
      food: pick('food', 3),
      time: pick('time', 1),
    })
    expect(result.total).toEqual({ points: 9, max: 16, percent: 56.25 })
    expect(result.unanswered).toEqual([])
  })

  it('минимальный вариант шкалы без нуля не даёт ноль', () => {
    const result = scoreReport([q('food', [3, 4, 5])], { food: pick('food', 3) })
    expect(result.total).toEqual({ points: 3, max: 5, percent: 60 })
  })

  it('штраф вычитается из суммы, а максимум не меняет', () => {
    const questions = [q('greet', [0, 3]), q('menuLate', [0, -5])]
    const result = scoreReport(questions, {
      greet: pick('greet', 3),
      menuLate: pick('menuLate', -5),
    })
    expect(result.total.points).toBe(-2)
    expect(result.total.max).toBe(3)
  })

  it('сумма ниже нуля показывается как есть, процент — 0', () => {
    const questions = [q('greet', [0, 3]), q('menuLate', [0, -5])]
    const result = scoreReport(questions, {
      greet: pick('greet', 0),
      menuLate: pick('menuLate', -5),
    })
    expect(result.total).toEqual({ points: -5, max: 3, percent: 0 })
  })
})

describe('«Неприменимо»', () => {
  const mirror = (rule: ScoreQuestion['notApplicable']) => [
    q('mirror', [0, 1, 2, 3], { notApplicable: rule }),
    q('soap', [0, 3]),
  ]

  it('режим «ставить максимум» даёт максимум в сумму и в максимум', () => {
    const result = scoreReport(mirror('max'), { mirror: NA, soap: pick('soap', 3) })
    expect(result.total).toEqual({ points: 6, max: 6, percent: 100 })
  })

  it('режим «исключать» убирает вопрос и из суммы, и из максимума', () => {
    const result = scoreReport(mirror('exclude'), { mirror: NA, soap: pick('soap', 0) })
    expect(result.total).toEqual({ points: 0, max: 3, percent: 0 })
    expect(result.unanswered).toEqual([])
  })

  it('запрещённое «Неприменимо» считается ошибкой и ответом не засчитывается', () => {
    const result = scoreReport(mirror('forbidden'), { mirror: NA, soap: pick('soap', 3) })
    expect(result.invalid).toEqual([{ questionId: 'mirror', reason: 'not_applicable_forbidden' }])
    expect(result.unanswered).toEqual(['mirror'])
    expect(result.total).toEqual({ points: 3, max: 6, percent: 50 })
  })
})

describe('условные вопросы', () => {
  const questions = [
    q('kidsRoom', [0, 1], { notApplicable: 'forbidden' }),
    q('kidsClean', [0, 1, 2, 3], { showIf: { questionId: 'kidsRoom', optionIds: ['kidsRoom:1'] } }),
    q('greet', [0, 3]),
  ]

  it('скрытый вопрос не влияет ни на сумму, ни на максимум и не требует ответа', () => {
    const result = scoreReport(questions, {
      kidsRoom: pick('kidsRoom', 0),
      greet: pick('greet', 3),
    })
    expect(result.hidden).toEqual(['kidsClean'])
    expect(result.unanswered).toEqual([])
    expect(result.total).toEqual({ points: 3, max: 4, percent: 75 })
  })

  it('ответ на скрытый вопрос игнорируется', () => {
    const result = scoreReport(questions, {
      kidsRoom: pick('kidsRoom', 0),
      kidsClean: pick('kidsClean', 3),
      greet: pick('greet', 3),
    })
    expect(result.total).toEqual({ points: 3, max: 4, percent: 75 })
  })

  it('показанный вопрос считается как обычный', () => {
    const result = scoreReport(questions, {
      kidsRoom: pick('kidsRoom', 1),
      kidsClean: pick('kidsClean', 2),
      greet: pick('greet', 3),
    })
    expect(result.hidden).toEqual([])
    expect(result.total).toEqual({ points: 6, max: 7, percent: (6 / 7) * 100 })
  })

  it('пока нет ответа на главный вопрос, условный скрыт', () => {
    expect(isQuestionVisible(questions, {}, 'kidsClean')).toBe(false)
  })

  it('«Неприменимо» на главном вопросе скрывает условный', () => {
    const [kidsRoom, kidsClean] = questions as [ScoreQuestion, ScoreQuestion]
    const withNa = [{ ...kidsRoom, notApplicable: 'exclude' as const }, kidsClean]
    expect(isQuestionVisible(withNa, { kidsRoom: NA }, 'kidsClean')).toBe(false)
  })

  it('цепочка: если скрыт главный вопрос, скрыт и зависящий от него', () => {
    const chain = [
      q('a', [0, 1]),
      q('b', [0, 1], { showIf: { questionId: 'a', optionIds: ['a:1'] } }),
      q('c', [0, 1], { showIf: { questionId: 'b', optionIds: ['b:1', 'b:0'] } }),
    ]
    // Ответ на b остался от прошлого выбора, но b сейчас скрыт.
    const result = scoreReport(chain, { a: pick('a', 0), b: pick('b', 1) })
    expect(result.hidden).toEqual(['b', 'c'])
    expect(result.total).toEqual({ points: 0, max: 1, percent: 0 })
  })

  it('замкнутое условие не зацикливается, такие вопросы скрыты', () => {
    const loop = [
      q('a', [0, 1], { showIf: { questionId: 'b', optionIds: ['b:1'] } }),
      q('b', [0, 1], { showIf: { questionId: 'a', optionIds: ['a:1'] } }),
    ]
    const result = scoreReport(loop, { a: pick('a', 1), b: pick('b', 1) })
    expect(result.hidden).toEqual(['a', 'b'])
  })
})

describe('итоги по категориям и разделам', () => {
  const questions = [
    q('greet', [0, 3], { categoryId: 'SO', sectionId: 'entrance' }),
    q('door', [0, 1, 2, 3], { categoryId: 'SU', sectionId: 'entrance' }),
    q('waiter', [1, 2, 3, 4, 5], { categoryId: 'SO', sectionId: 'service' }),
    q('exit', [0, 5], { categoryId: 'SB', sectionId: 'service', notApplicable: 'exclude' }),
  ]

  const result = scoreReport(questions, {
    greet: pick('greet', 3),
    door: pick('door', 1),
    waiter: pick('waiter', 4),
    exit: NA,
  })

  it('по категориям', () => {
    expect(result.byCategory.SO).toEqual({ points: 7, max: 8, percent: 87.5 })
    expect(result.byCategory.SU).toEqual({ points: 1, max: 3, percent: (1 / 3) * 100 })
  })

  it('по разделам', () => {
    expect(result.bySection.entrance).toEqual({ points: 4, max: 6, percent: (4 / 6) * 100 })
    expect(result.bySection.service).toEqual({ points: 4, max: 5, percent: 80 })
  })

  it('категория без применимых вопросов есть в итогах, но без процента', () => {
    expect(result.byCategory.SB).toEqual({ points: 0, max: 0, percent: null })
  })

  it('общий итог равен сумме категорий', () => {
    const sum = Object.values(result.byCategory).reduce(
      (acc, s) => ({ points: acc.points + s.points, max: acc.max + s.max }),
      { points: 0, max: 0 },
    )
    expect(sum).toEqual({ points: result.total.points, max: result.total.max })
  })
})

describe('неполные и неверные ответы', () => {
  it('вопрос без ответа даёт 0 в сумму и свой максимум в максимум', () => {
    const result = scoreReport([q('a', [0, 3]), q('b', [0, 5])], { a: pick('a', 3) })
    expect(result.unanswered).toEqual(['b'])
    expect(result.total).toEqual({ points: 3, max: 8, percent: 37.5 })
  })

  it('вариант из чужого вопроса не засчитывается', () => {
    const result = scoreReport([q('a', [0, 3]), q('b', [0, 5])], {
      a: pick('b', 5),
      b: pick('b', 5),
    })
    expect(result.invalid).toEqual([{ questionId: 'a', reason: 'unknown_option' }])
    expect(result.total).toEqual({ points: 5, max: 8, percent: 62.5 })
  })

  it('пустой опросник', () => {
    const result = scoreReport([], {})
    expect(result.total).toEqual({ points: 0, max: 0, percent: null })
  })
})

describe('percentOf', () => {
  it('держит процент в пределах 0–100', () => {
    expect(percentOf(-4, 10)).toBe(0)
    expect(percentOf(10, 10)).toBe(100)
    expect(percentOf(0, 0)).toBeNull()
  })
})

describe('максимумы версии для конструктора', () => {
  it('считаются по вопросам, условные не входят', () => {
    const questions = [
      q('greet', [0, 3], { categoryId: 'SO' }),
      q('menuLate', [0, -5], { categoryId: 'SO' }),
      q('door', [0, 1, 2, 3], { categoryId: 'SU' }),
      q('kids', [0, 3], { categoryId: 'SU', showIf: { questionId: 'door', optionIds: [] } }),
    ]
    expect(versionMaximums(questions)).toEqual({ total: 6, byCategory: { SO: 3, SU: 3 } })
  })
})

describe('каждый вариант каждой шкалы из раздела 4', () => {
  const scales: [string, number[]][] = [
    ['0–3', [0, 1, 2, 3]],
    ['да/нет 0/3', [0, 3]],
    ['да/нет 0/5', [0, 5]],
    ['неравномерная 0/1/3/5', [0, 1, 3, 5]],
    ['по времени 1/2/3', [1, 2, 3]],
    ['без нуля 3/4/5', [3, 4, 5]],
    ['без нуля 1–5', [1, 2, 3, 4, 5]],
  ]
  const cases = scales.flatMap(([name, points]) =>
    points.map((p) => [name, points, p, Math.max(...points)] as const),
  )

  it.each(cases)('%s: выбран %s → балл %s из %s', (_, points, chosen, max) => {
    const result = scoreReport([q('x', points)], { x: pick('x', chosen) })
    expect(result.total).toEqual({ points: chosen, max, percent: (chosen / max) * 100 })
  })

  it.each(scales)('%s: «Неприменимо» в режиме «максимум» даёт 100%%', (_, points) => {
    const max = Math.max(...points)
    const result = scoreReport([q('x', points, { notApplicable: 'max' })], { x: NA })
    expect(result.total).toEqual({ points: max, max, percent: 100 })
  })

  it.each(scales)('%s: «Неприменимо» в режиме «исключать» убирает вопрос', (_, points) => {
    const result = scoreReport([q('x', points, { notApplicable: 'exclude' }), q('y', [0, 3])], {
      x: NA,
      y: pick('y', 3),
    })
    expect(result.total).toEqual({ points: 3, max: 3, percent: 100 })
  })
})

describe('штрафы: дополнительные случаи', () => {
  it('штраф не выбран — сумма не меняется', () => {
    const result = scoreReport([q('greet', [0, 3]), q('menuLate', [0, -5])], {
      greet: pick('greet', 3),
      menuLate: pick('menuLate', 0),
    })
    expect(result.total).toEqual({ points: 3, max: 3, percent: 100 })
  })

  it('два штрафа складываются', () => {
    const result = scoreReport(
      [q('greet', [0, 3]), q('menuLate', [0, -5]), q('drinksLate', [0, -5])],
      {
        greet: pick('greet', 3),
        menuLate: pick('menuLate', -5),
        drinksLate: pick('drinksLate', -5),
      },
    )
    expect(result.total).toEqual({ points: -7, max: 3, percent: 0 })
  })

  it('пример из спецификации: −2 из 20 показывается как есть, процент 0', () => {
    const result = scoreReport(
      [q('a', [0, 5]), q('b', [0, 5]), q('c', [0, 5]), q('d', [0, 5]), q('pen', [0, -2])],
      { a: pick('a', 0), b: pick('b', 0), c: pick('c', 0), d: pick('d', 0), pen: pick('pen', -2) },
    )
    expect(result.total).toEqual({ points: -2, max: 20, percent: 0 })
  })

  it('штраф уходит в свою категорию и свой раздел', () => {
    const result = scoreReport(
      [
        q('greet', [0, 3], { categoryId: 'SO', sectionId: 'entrance' }),
        q('menuLate', [0, -5], { categoryId: 'SO', sectionId: 'service' }),
        q('door', [0, 3], { categoryId: 'SU', sectionId: 'service' }),
      ],
      { greet: pick('greet', 3), menuLate: pick('menuLate', -5), door: pick('door', 3) },
    )
    expect(result.byCategory.SO).toEqual({ points: -2, max: 3, percent: 0 })
    expect(result.byCategory.SU).toEqual({ points: 3, max: 3, percent: 100 })
    expect(result.bySection.entrance).toEqual({ points: 3, max: 3, percent: 100 })
    expect(result.bySection.service).toEqual({ points: -2, max: 3, percent: 0 })
  })

  it('«Неприменимо» в режиме «максимум» на штрафе даёт 0 и не меняет максимум', () => {
    const result = scoreReport(
      [q('greet', [0, 3]), q('menuLate', [0, -5], { notApplicable: 'max' })],
      { greet: pick('greet', 3), menuLate: NA },
    )
    expect(result.total).toEqual({ points: 3, max: 3, percent: 100 })
  })
})

describe('«Неприменимо»: дополнительные случаи', () => {
  it('режим «максимум» отражается в итогах категории и раздела', () => {
    const result = scoreReport(
      [
        q('mirror', [0, 1, 2, 3], { categoryId: 'SU', sectionId: 'wc', notApplicable: 'max' }),
        q('soap', [0, 3], { categoryId: 'SU', sectionId: 'wc' }),
      ],
      { mirror: NA, soap: pick('soap', 0) },
    )
    expect(result.byCategory.SU).toEqual({ points: 3, max: 6, percent: 50 })
    expect(result.bySection.wc).toEqual({ points: 3, max: 6, percent: 50 })
  })

  it('режим «исключать» не делает вопрос неотвеченным и не даёт ошибки', () => {
    const result = scoreReport([q('seat', [0, 3], { notApplicable: 'exclude' })], { seat: NA })
    expect(result.unanswered).toEqual([])
    expect(result.invalid).toEqual([])
    expect(result.total).toEqual({ points: 0, max: 0, percent: null })
  })

  it('в режиме «максимум» и «исключать» обычный ответ считается как обычно', () => {
    for (const rule of ['max', 'exclude'] as const) {
      const result = scoreReport([q('x', [0, 1, 2, 3], { notApplicable: rule })], {
        x: pick('x', 1),
      })
      expect(result.total).toEqual({ points: 1, max: 3, percent: (1 / 3) * 100 })
    }
  })

  it('показанный условный вопрос с «Неприменимо» считается по своему режиму', () => {
    const cond = { questionId: 'pay', optionIds: ['pay:1'] }
    const questions = [
      q('pay', [0, 1]),
      q('terminal', [0, 3], { showIf: cond, notApplicable: 'max' }),
      q('receipt', [0, 5], { showIf: cond, notApplicable: 'exclude' }),
    ]
    const result = scoreReport(questions, { pay: pick('pay', 1), terminal: NA, receipt: NA })
    expect(result.hidden).toEqual([])
    expect(result.total).toEqual({ points: 4, max: 4, percent: 100 })
  })

  it('«Неприменимо» на скрытом вопросе с запретом не считается ошибкой', () => {
    const questions = [
      q('kidsRoom', [0, 1]),
      q('kidsClean', [0, 3], { showIf: { questionId: 'kidsRoom', optionIds: ['kidsRoom:1'] } }),
    ]
    const result = scoreReport(questions, { kidsRoom: pick('kidsRoom', 0), kidsClean: NA })
    expect(result.invalid).toEqual([])
    expect(result.total).toEqual({ points: 0, max: 1, percent: 0 })
  })
})

describe('условные вопросы: дополнительные случаи', () => {
  const questions = [
    q('pay', [0, 1, 2]),
    q('terminal', [0, 3], { showIf: { questionId: 'pay', optionIds: ['pay:1', 'pay:2'] } }),
  ]

  it.each([
    [1, true],
    [2, true],
    [0, false],
  ])('условие с несколькими вариантами: выбран %s → показан %s', (chosen, shown) => {
    expect(isQuestionVisible(questions, { pay: pick('pay', chosen) }, 'terminal')).toBe(shown)
  })

  it('скрытый вопрос не попадает ни в сумму, ни в максимум своей категории и раздела', () => {
    const qs = [
      q('kidsRoom', [0, 1], { categoryId: 'SO', sectionId: 'hall' }),
      q('kidsClean', [0, 3], {
        categoryId: 'SU',
        sectionId: 'kids',
        showIf: { questionId: 'kidsRoom', optionIds: ['kidsRoom:1'] },
      }),
      q('floor', [0, 1, 2, 3], { categoryId: 'SU', sectionId: 'hall' }),
    ]
    const result = scoreReport(qs, {
      kidsRoom: pick('kidsRoom', 0),
      kidsClean: pick('kidsClean', 3),
      floor: pick('floor', 2),
    })
    expect(result.byCategory.SU).toEqual({ points: 2, max: 3, percent: (2 / 3) * 100 })
    expect(result.bySection.kids).toEqual({ points: 0, max: 0, percent: null })
  })

  it('скрытый штрафной вопрос не снижает сумму', () => {
    const qs = [
      q('pay', [0, 1]),
      q('cardFee', [0, -5], { showIf: { questionId: 'pay', optionIds: ['pay:1'] } }),
    ]
    const result = scoreReport(qs, { pay: pick('pay', 0), cardFee: pick('cardFee', -5) })
    expect(result.total).toEqual({ points: 0, max: 1, percent: 0 })
  })

  it('результат не зависит от порядка вопросов в списке', () => {
    const reversed = [...questions].reverse()
    const answers = { pay: pick('pay', 2), terminal: pick('terminal', 3) }
    expect(scoreReport(reversed, answers).total).toEqual(scoreReport(questions, answers).total)
    expect(scoreReport(reversed, answers).total).toEqual({ points: 5, max: 5, percent: 100 })
  })
})

describe('категория без применимых вопросов', () => {
  it('все вопросы категории исключены через «Неприменимо» — процента нет', () => {
    const result = scoreReport(
      [
        q('seat', [0, 3], { categoryId: 'SV', notApplicable: 'exclude' }),
        q('greet', [0, 3], { categoryId: 'SO' }),
      ],
      { seat: NA, greet: pick('greet', 3) },
    )
    expect(result.byCategory.SV).toEqual({ points: 0, max: 0, percent: null })
    expect(result.total).toEqual({ points: 3, max: 3, percent: 100 })
  })

  it('все вопросы категории скрыты условием — процента нет', () => {
    const result = scoreReport(
      [
        q('kidsRoom', [0, 1], { categoryId: 'SO' }),
        q('kidsSafe', [0, 5], {
          categoryId: 'SB',
          showIf: { questionId: 'kidsRoom', optionIds: ['kidsRoom:1'] },
        }),
      ],
      { kidsRoom: pick('kidsRoom', 0) },
    )
    expect(result.byCategory.SB).toEqual({ points: 0, max: 0, percent: null })
  })

  it('все вопросы опросника исключены — общий процент тоже прочерк', () => {
    const result = scoreReport([q('a', [0, 3], { notApplicable: 'exclude' })], { a: NA })
    expect(result.total.percent).toBeNull()
  })
})

describe('максимумы версии: дополнительные случаи', () => {
  it('вопросы с «Неприменимо» входят в максимум версии, все виды шкал считаются', () => {
    const questions = [
      q('clean', [0, 1, 2, 3], { categoryId: 'SU' }),
      q('yes3', [0, 3], { categoryId: 'SO' }),
      q('yes5', [0, 5], { categoryId: 'SO', notApplicable: 'exclude' }),
      q('menu', [0, 1, 3, 5], { categoryId: 'SO' }),
      q('time', [1, 2, 3], { categoryId: 'SO' }),
      q('food', [3, 4, 5], { categoryId: 'SO', notApplicable: 'max' }),
    ]
    expect(versionMaximums(questions)).toEqual({ total: 24, byCategory: { SU: 3, SO: 21 } })
  })

  it('максимум версии совпадает с максимумом отчёта без условных и без «Неприменимо»', () => {
    const questions = [
      q('a', [0, 3], { categoryId: 'SO' }),
      q('b', [3, 4, 5], { categoryId: 'SU' }),
      q('pen', [0, -5], { categoryId: 'SO' }),
    ]
    const report = scoreReport(questions, { a: pick('a', 0), b: pick('b', 3), pen: pick('pen', 0) })
    const version = versionMaximums(questions)
    expect(report.total.max).toBe(version.total)
    expect(report.byCategory.SO?.max).toBe(version.byCategory.SO)
    expect(report.byCategory.SU?.max).toBe(version.byCategory.SU)
  })
})

describe('ответы неверной формы (с сервера приходит произвольный JSON)', () => {
  const mirror = (rule: ScoreQuestion['notApplicable']) => q('m', [0, 3], { notApplicable: rule })

  it.each(['max', 'exclude'] as const)(
    'notApplicable: false рядом с вариантом — это обычный ответ (режим %s)',
    (rule) => {
      const result = scoreReport([mirror(rule)], { m: { optionId: 'm:0', notApplicable: false } })
      expect(result.total).toEqual({ points: 0, max: 3, percent: 0 })
      expect(result.invalid).toEqual([])
    },
  )

  it.each([
    ['число', 5],
    ['строка', 'm:3'],
    ['пустой объект', {}],
    ['и вариант, и «Неприменимо»', { optionId: 'm:3', notApplicable: true }],
    ['вариант не строкой', { optionId: 3 }],
    ['«Неприменимо» не булевым', { notApplicable: 'yes' }],
  ])('%s — ошибка, ответ не засчитан, расчёт не падает', (_, answer) => {
    const result = scoreReport([mirror('max')], { m: answer })
    expect(result.invalid).toEqual([{ questionId: 'm', reason: 'malformed' }])
    expect(result.unanswered).toEqual(['m'])
    expect(result.total).toEqual({ points: 0, max: 3, percent: 0 })
  })

  it('null считается отсутствующим ответом, а не ошибкой', () => {
    const result = scoreReport([mirror('max')], { m: null })
    expect(result.invalid).toEqual([])
    expect(result.unanswered).toEqual(['m'])
  })

  it('условие не срабатывает на ответ неверной формы', () => {
    const questions = [
      q('a', [0, 1]),
      q('b', [0, 1], { showIf: { questionId: 'a', optionIds: ['a:1'] } }),
    ]
    const result = scoreReport(questions, { a: { optionId: 'a:1', notApplicable: true } })
    expect(result.hidden).toEqual(['b'])
  })
})

describe('категория из одних штрафов', () => {
  it('сумма учтена, а процента нет: максимум 0', () => {
    const result = scoreReport([q('late', [0, -5], { categoryId: 'SV' })], {
      late: pick('late', -5),
    })
    expect(result.byCategory.SV).toEqual({ points: -5, max: 0, percent: null })
  })
})

describe('набор категорий в максимумах версии и в отчёте совпадает', () => {
  it('категория из одних условных вопросов есть в обоих с максимумом 0', () => {
    const questions = [
      q('a', [0, 1], { categoryId: 'SO' }),
      q('b', [0, 3], { categoryId: 'KK', showIf: { questionId: 'a', optionIds: ['a:1'] } }),
    ]
    expect(versionMaximums(questions).byCategory).toEqual({ SO: 1, KK: 0 })
    expect(Object.keys(scoreReport(questions, {}).byCategory).sort()).toEqual(['KK', 'SO'])
  })
})
