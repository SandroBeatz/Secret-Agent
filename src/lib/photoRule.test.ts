import { describe, expect, it } from 'vitest'
import type { FullQuestion, FullSection } from './questionnaires'
import { isLow } from './review'
import { lowScore, photoDue, photoReminders, type Answer } from './visit'

// Пометка «Нужно фото» (SPEC, раздел 4, «Фото»): «Никогда», «При низком балле» (выбран
// вариант ниже максимального; «Неприменимо» и пустой ответ не считаются), «Всегда».
// Шкалы — из того же раздела: 0–3, 0/3, 0/5, 0/1/3/5, по времени, без нуля, штраф.

type Scale = [name: string, points: number[]]

const SCALES: Scale[] = [
  ['0–3', [0, 1, 2, 3]],
  ['0/3', [0, 3]],
  ['0/5', [0, 5]],
  ['0/1/3/5', [0, 1, 3, 5]],
  // По времени: варианты идут от быстрого к медленному, максимум первый.
  ['по времени', [5, 3, 0]],
  ['без нуля', [1, 2, 3]],
  ['штраф', [0, -5]],
]

const question = (
  id: string,
  points: number[],
  patch: Partial<FullQuestion> = {},
): FullQuestion => ({
  id,
  section_id: 's1',
  category_id: 'k1',
  text: `Вопрос ${id}`,
  hints: [],
  not_applicable: 'max',
  photo: 'low_score',
  note_required_below: null,
  show_if_question_id: null,
  show_if_option_ids: null,
  position: 1,
  question_options: points.map((p, i) => ({
    id: `${id}-${i}`,
    points: p,
    label: String(p),
    position: i + 1,
  })),
  ...patch,
})

const pick = (option_id: string | null, extra: Partial<Answer> = {}): Answer => ({
  option_id,
  not_applicable: false,
  note: null,
  ...extra,
})

describe('низкий балл на всех шкалах', () => {
  it.each(SCALES)('%s: низкий — каждый вариант ниже максимального', (_name, points) => {
    const q = question('q', points)
    const max = Math.max(...points)
    for (const [i, p] of points.entries())
      expect(lowScore(q, pick(`q-${i}`)), `вариант ${p}`).toBe(p < max)
  })

  it.each(SCALES)('%s: «Неприменимо» и пустой ответ — не низкий балл', (_name, points) => {
    const q = question('q', points)
    expect(lowScore(q, undefined)).toBe(false)
    expect(lowScore(q, pick(null))).toBe(false)
    expect(lowScore(q, pick(null, { not_applicable: true }))).toBe(false)
    // Даже если вместе с «Неприменимо» остался id низкого варианта.
    const lowest = points.indexOf(Math.min(...points))
    expect(lowScore(q, pick(`q-${lowest}`, { not_applicable: true }))).toBe(false)
  })

  it('порядок вариантов не важен: максимум ищется по баллам, а не по позиции', () => {
    const q = question('q', [3, 5, 0, 1])
    expect(lowScore(q, pick('q-1'))).toBe(false)
    expect(lowScore(q, pick('q-0'))).toBe(true)
  })

  it('два варианта с максимумом: оба не низкие', () => {
    const q = question('q', [0, 3, 3])
    expect(lowScore(q, pick('q-1'))).toBe(false)
    expect(lowScore(q, pick('q-2'))).toBe(false)
    expect(lowScore(q, pick('q-0'))).toBe(true)
  })

  it('единственный вариант не бывает низким', () => {
    expect(lowScore(question('q', [3]), pick('q-0'))).toBe(false)
  })

  it.each(SCALES)(
    '%s: агент и куратор (фильтр «Низкие») считают низкий балл одинаково',
    (_name, points) => {
      const q = question('q', points)
      for (const i of points.keys())
        expect(lowScore(q, pick(`q-${i}`))).toBe(isLow(q, pick(`q-${i}`)))
    },
  )
})

describe('правило фото вопроса', () => {
  it('«Никогда»: пометки нет ни при каком ответе', () => {
    const q = question('q', [0, 3], { photo: 'none' })
    for (const a of [undefined, pick('q-0'), pick('q-1'), pick(null, { not_applicable: true })])
      expect(photoDue(q, a)).toBe(false)
  })

  it('«Всегда»: пометка ещё до ответа и при максимальном балле', () => {
    const q = question('q', [0, 3], { photo: 'required' })
    expect(photoDue(q, undefined)).toBe(true)
    expect(photoDue(q, pick('q-1'))).toBe(true)
    expect(photoDue(q, pick('q-0'))).toBe(true)
  })

  it('«При низком балле»: только когда балл уже низкий; «Неприменимо» — нет', () => {
    const q = question('q', [0, 1, 3, 5])
    expect(photoDue(q, undefined)).toBe(false)
    expect(photoDue(q, pick('q-3'))).toBe(false)
    expect(photoDue(q, pick('q-2'))).toBe(true)
    expect(photoDue(q, pick(null, { not_applicable: true }))).toBe(false)
  })
})

describe('напоминание на шаге «Чек и отзыв»', () => {
  const gate = question('gate', [0, 3], { photo: 'none' })
  // Условный вопрос: виден, только когда на gate ответили «3».
  const child = question('child', [0, 3], {
    photo: 'required',
    show_if_question_id: 'gate',
    show_if_option_ids: ['gate-1'],
  })
  const dish = question('dish', [0, 3, 5], { section_id: 's2' })
  const mirror = question('mirror', [0, 3], { section_id: 's2', not_applicable: 'exclude' })
  const sections: FullSection[] = [
    { id: 's1', title: 'Вход', position: 1, questions: [gate, child] },
    { id: 's2', title: 'Зал', position: 2, questions: [dish, mirror] },
  ]
  const ids = (answers: Record<string, Answer>) =>
    photoReminders(sections, answers).map((q) => q.id)

  it('пустой опросник: только видимые «Всегда»; скрытый условием вопрос не напоминает', () => {
    expect(ids({})).toEqual([])
    expect(ids({ gate: pick('gate-0') })).toEqual([])
    expect(ids({ gate: pick('gate-1') })).toEqual(['child'])
  })

  it('низкий балл добавляет вопрос, исправленный ответ — убирает', () => {
    expect(ids({ dish: pick('dish-1') })).toEqual(['dish'])
    expect(ids({ dish: pick('dish-2') })).toEqual([])
  })

  it('«Неприменимо» не напоминает', () => {
    expect(ids({ mirror: pick(null, { not_applicable: true }) })).toEqual([])
    expect(ids({ mirror: pick('mirror-0') })).toEqual(['mirror'])
  })

  it('порядок — как в опроснике: разделы, потом вопросы', () => {
    expect(ids({ gate: pick('gate-1'), dish: pick('dish-0'), mirror: pick('mirror-0') })).toEqual([
      'child',
      'dish',
      'mirror',
    ])
  })
})
