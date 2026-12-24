import { describe, expect, it } from 'vitest'
import {
  defaultTimer,
  draftMaximums,
  draftReducer,
  fromContent,
  newQuestion,
  penaltyOnlyCategories,
  presetOf,
  PRESETS,
  scaleSummary,
  timerProblems,
  toContent,
  toScoreQuestions,
  validateDraft,
  type Draft,
  type DraftQuestion,
} from './builder'
import type { FullSection } from './questionnaires'
import { isQuestionVisible } from './scoring'

const q = (id: string, patch: Partial<DraftQuestion> = {}): DraftQuestion => ({
  id,
  categoryId: 'co',
  text: `Вопрос ${id}`,
  hints: '',
  notApplicable: 'forbidden',
  photo: 'none',
  noteBelow: null,
  showIf: null,
  options: [
    { id: `${id}-a`, points: 3, label: 'Да' },
    { id: `${id}-b`, points: 0, label: 'Нет' },
  ],
  ...patch,
})

const DRAFT: Draft = [
  { id: 's1', title: 'Вход', questions: [q('q1'), q('q2', { categoryId: 'su' })] },
  {
    id: 's2',
    title: 'Зал',
    questions: [q('q3', { showIf: { questionId: 'q1', optionIds: ['q1-a'] } })],
  },
]

describe('fromContent и toContent', () => {
  const content: FullSection[] = [
    {
      id: 's1',
      title: 'Вход',
      position: 0,
      questions: [
        {
          id: 'q1',
          section_id: 's1',
          category_id: 'co',
          text: 'Есть детская?',
          hints: ['Первая', 'Вторая'],
          not_applicable: 'exclude',
          photo: 'low_score',
          note_required_below: 2,
          show_if_question_id: null,
          show_if_option_ids: ['gone'],
          position: 0,
          question_options: [{ id: 'o1', points: 3, label: 'Да', position: 0 }],
        },
      ],
    },
  ]

  it('подсказки — по строке, сломанное условие сохраняется', () => {
    const draft = fromContent(content)
    expect(draft[0]!.questions[0]).toMatchObject({
      hints: 'Первая\nВторая',
      notApplicable: 'exclude',
      photo: 'low_score',
      noteBelow: 2,
      showIf: { questionId: null, optionIds: ['gone'] },
    })
    const back = toContent(draft)[0]!.questions[0]!
    expect(back.hints).toEqual(['Первая', 'Вторая'])
    expect(back.show_if_question_id).toBeNull()
    expect(back.show_if_option_ids).toEqual(['gone'])
  })

  it('пустые строки подсказок отбрасываются, условие на удалённый вопрос уходит как сломанное', () => {
    const draft = draftReducer(
      draftReducer(DRAFT, {
        type: 'updateQuestion',
        questionId: 'q1',
        patch: { hints: '  Стандарт \n\n Время  \n' },
      }),
      { type: 'removeQuestion', questionId: 'q2' },
    )
    const removed = draftReducer(draft, { type: 'removeQuestion', questionId: 'q1' })
    const content = toContent(draft)
    expect(content[0]!.questions[0]!.hints).toEqual(['Стандарт', 'Время'])
    expect(content[1]!.questions[0]!.show_if_question_id).toBe('q1')
    const broken = toContent(removed)[1]!.questions[0]!
    expect(broken.show_if_question_id).toBeNull()
    expect(broken.show_if_option_ids).toEqual(['q1-a'])
  })
})

describe('draftReducer', () => {
  it('переставляет разделы и вопросы, переносит вопрос в другой раздел', () => {
    const moved = draftReducer(DRAFT, { type: 'moveSection', sectionId: 's2', to: 0 })
    expect(moved.map((s) => s.id)).toEqual(['s2', 's1'])
    const reordered = draftReducer(DRAFT, {
      type: 'moveQuestion',
      questionId: 'q2',
      sectionId: 's1',
      to: 0,
    })
    expect(reordered[0]!.questions.map((x) => x.id)).toEqual(['q2', 'q1'])
    const across = draftReducer(DRAFT, {
      type: 'moveQuestion',
      questionId: 'q1',
      sectionId: 's2',
      to: 99,
    })
    expect(across[0]!.questions.map((x) => x.id)).toEqual(['q2'])
    expect(across[1]!.questions.map((x) => x.id)).toEqual(['q3', 'q1'])
  })

  it('неизвестные id ничего не меняют', () => {
    expect(draftReducer(DRAFT, { type: 'moveSection', sectionId: 'x', to: 0 })).toBe(DRAFT)
    expect(
      draftReducer(DRAFT, { type: 'moveQuestion', questionId: 'q1', sectionId: 'x', to: 0 }),
    ).toBe(DRAFT)
  })

  it('варианты: добавить, изменить, переставить, удалить, пресет', () => {
    let draft = draftReducer(DRAFT, {
      type: 'addOption',
      questionId: 'q1',
      option: { id: 'q1-c', points: -5, label: 'Штраф' },
    })
    draft = draftReducer(draft, {
      type: 'updateOption',
      questionId: 'q1',
      optionId: 'q1-b',
      patch: { points: 1 },
    })
    draft = draftReducer(draft, { type: 'moveOption', questionId: 'q1', optionId: 'q1-c', to: 0 })
    expect(draft[0]!.questions[0]!.options.map((o) => `${o.id}:${o.points}`)).toEqual([
      'q1-c:-5',
      'q1-a:3',
      'q1-b:1',
    ])
    draft = draftReducer(draft, { type: 'removeOption', questionId: 'q1', optionId: 'q1-a' })
    expect(draft[0]!.questions[0]!.options).toHaveLength(2)
    draft = draftReducer(draft, { type: 'applyPreset', questionId: 'q1', preset: 'yesNo' })
    expect(presetOf(draft[0]!.questions[0]!.options)).toBe('yesNo')
    // Другой вопрос не тронут.
    expect(draft[0]!.questions[1]).toBe(DRAFT[0]!.questions[1])
  })

  it('новый вопрос — шкала 0–3, без условия', () => {
    const question = newQuestion('co')
    expect(presetOf(question.options)).toBe('zeroToThree')
    expect(question).toMatchObject({ text: '', notApplicable: 'forbidden', showIf: null })
    // Фото по умолчанию — напоминание при низком балле.
    expect(question.photo).toBe('low_score')
  })
})

describe('подсчёт', () => {
  it('максимумы без условных вопросов, по разделам и категориям', () => {
    const draft = draftReducer(DRAFT, {
      type: 'addOption',
      questionId: 'q2',
      option: { id: 'q2-c', points: -5, label: '' },
    })
    expect(draftMaximums(draft)).toEqual({
      total: 6,
      byCategory: { co: 3, su: 3 },
      bySection: { s1: 6, s2: 0 },
    })
  })

  it('сломанное условие скрывает вопрос, как в отчёте', () => {
    const removed = draftReducer(DRAFT, { type: 'removeQuestion', questionId: 'q1' })
    const questions = toScoreQuestions(removed)
    expect(isQuestionVisible(questions, {}, 'q3')).toBe(false)
  })

  it('категория из одних штрафов', () => {
    const draft = draftReducer(DRAFT, {
      type: 'updateQuestion',
      questionId: 'q2',
      patch: {
        options: [
          { id: 'p0', points: 0, label: '' },
          { id: 'p5', points: -5, label: '' },
        ],
      },
    })
    expect(penaltyOnlyCategories(draft)).toEqual(['su'])
    expect(penaltyOnlyCategories(DRAFT)).toEqual([])
  })

  it.each([
    [PRESETS.zeroToThree, '0–3'],
    [
      [
        { points: 5, label: 'Да' },
        { points: 0, label: 'Нет' },
      ],
      'Да 5 / Нет 0',
    ],
    [
      [
        { points: -5, label: '' },
        { points: 0, label: 'Нет' },
      ],
      '· −5 / Нет 0',
    ],
    [[], ''],
  ])('сводка шкалы %#', (options, expected) => {
    expect(scaleSummary(options.map((o, i) => ({ ...o, id: String(i) })))).toBe(expected)
  })
})

describe('validateDraft', () => {
  it('готовый черновик можно публиковать', () => {
    expect(validateDraft(DRAFT)).toEqual([])
  })

  it('пустой черновик', () => {
    expect(validateDraft([])).toEqual([{ kind: 'no_questions' }])
  })

  it('пустые тексты, раздел без вопросов, вопрос без вариантов', () => {
    const draft: Draft = [
      { id: 's1', title: '  ', questions: [q('q1', { text: ' ', options: [] })] },
      { id: 's2', title: 'Пусто', questions: [] },
    ]
    expect(validateDraft(draft)).toEqual([
      { kind: 'section_title', sectionId: 's1' },
      { kind: 'question_text', sectionId: 's1', questionId: 'q1' },
      { kind: 'no_options', sectionId: 's1', questionId: 'q1' },
      { kind: 'section_empty', sectionId: 's2' },
    ])
  })

  it.each<[string, DraftQuestion['showIf']]>([
    ['удалённый вопрос', { questionId: null, optionIds: ['x'] }],
    ['вопрос, которого нет', { questionId: 'nope', optionIds: ['x'] }],
    ['чужой вариант', { questionId: 'q1', optionIds: ['q2-a'] }],
  ])('сломанное условие: %s', (_, showIf) => {
    const draft = draftReducer(DRAFT, {
      type: 'updateQuestion',
      questionId: 'q3',
      patch: { showIf },
    })
    expect(validateDraft(draft)).toEqual([
      { kind: 'condition_broken', sectionId: 's2', questionId: 'q3' },
    ])
  })

  it('условие без выбранных вариантов — своя ошибка, а не «удалён»', () => {
    const draft = draftReducer(DRAFT, {
      type: 'updateQuestion',
      questionId: 'q3',
      patch: { showIf: { questionId: 'q1', optionIds: [] } },
    })
    expect(validateDraft(draft)).toEqual([
      { kind: 'condition_empty', sectionId: 's2', questionId: 'q3' },
    ])
  })

  it('удалённый вариант снимается с условия; пустое условие — ошибка', () => {
    const draft = draftReducer(DRAFT, { type: 'removeOption', questionId: 'q1', optionId: 'q1-a' })
    expect(draft[1]!.questions[0]!.showIf).toEqual({ questionId: 'q1', optionIds: [] })
    expect(validateDraft(draft).map((p) => p.kind)).toEqual(['condition_empty'])
  })

  it('смена шкалы снимает старые варианты с условия, оставшиеся не трогает', () => {
    let draft = draftReducer(DRAFT, {
      type: 'updateQuestion',
      questionId: 'q3',
      patch: { showIf: { questionId: 'q1', optionIds: ['q1-a', 'q1-b'] } },
    })
    draft = draftReducer(draft, { type: 'removeOption', questionId: 'q1', optionId: 'q1-b' })
    expect(draft[1]!.questions[0]!.showIf!.optionIds).toEqual(['q1-a'])
    draft = draftReducer(draft, { type: 'applyPreset', questionId: 'q1', preset: 'threeToFive' })
    expect(draft[1]!.questions[0]!.showIf!.optionIds).toEqual([])
    // Условие на удалённый вопрос остаётся сломанным, а не исчезает.
    const removed = draftReducer(DRAFT, { type: 'removeQuestion', questionId: 'q1' })
    expect(removed[1]!.questions[0]!.showIf).toEqual({ questionId: 'q1', optionIds: ['q1-a'] })
  })

  it('условия по кругу', () => {
    let draft = draftReducer(DRAFT, {
      type: 'updateQuestion',
      questionId: 'q1',
      patch: { showIf: { questionId: 'q2', optionIds: ['q2-a'] } },
    })
    draft = draftReducer(draft, {
      type: 'updateQuestion',
      questionId: 'q2',
      patch: { showIf: { questionId: 'q3', optionIds: ['q3-a'] } },
    })
    expect(validateDraft(draft).map((p) => `${p.kind}:${p.questionId}`)).toEqual([
      'condition_cycle:q1',
      'condition_cycle:q2',
      'condition_cycle:q3',
    ])
  })

  it('цепочка без круга — не ошибка', () => {
    const draft = draftReducer(DRAFT, {
      type: 'updateQuestion',
      questionId: 'q2',
      patch: { showIf: { questionId: 'q1', optionIds: ['q1-b'] } },
    })
    expect(validateDraft(draft)).toEqual([])
  })
})

// ─── Граничные случаи (#14) ──────────────────────────────────────────────────

/** Условие «показывать, если в вопросе target выбран вариант target-a». */
const on = (target: string) => ({ showIf: { questionId: target, optionIds: [`${target}-a`] } })

/** Четыре вопроса в двух разделах; условия задаёт тест. */
function chain(conditions: Record<string, string>): Draft {
  const make = (id: string) => q(id, conditions[id] ? on(conditions[id]) : {})
  return [
    { id: 's1', title: 'Вход', questions: [make('q1'), make('q2')] },
    { id: 's2', title: 'Зал', questions: [make('q3'), make('q4')] },
  ]
}

const kinds = (draft: Draft) => validateDraft(draft).map((p) => `${p.kind}:${p.questionId}`)

describe('validateDraft: круги и ссылки', () => {
  it('круг из четырёх вопросов через два раздела', () => {
    expect(kinds(chain({ q1: 'q4', q2: 'q1', q3: 'q2', q4: 'q3' }))).toEqual([
      'condition_cycle:q1',
      'condition_cycle:q2',
      'condition_cycle:q3',
      'condition_cycle:q4',
    ])
  })

  it('хвост, ведущий в круг: публиковать нельзя, вопрос хвоста сам не в круге', () => {
    // q1 → q2 → q3 → q2
    expect(kinds(chain({ q1: 'q2', q2: 'q3', q3: 'q2' }))).toEqual([
      'condition_cycle:q2',
      'condition_cycle:q3',
    ])
  })

  it('самоссылка — сломанное условие, а не зависание', () => {
    expect(kinds(chain({ q2: 'q2' }))).toEqual(['condition_broken:q2'])
  })

  it('цепочка из четырёх и «ромб» без круга — можно публиковать', () => {
    expect(validateDraft(chain({ q1: 'q4', q4: 'q3', q3: 'q2' }))).toEqual([])
    expect(validateDraft(chain({ q2: 'q1', q3: 'q1', q4: 'q2' }))).toEqual([])
  })

  it('условие на вопрос из другого раздела, в том числе стоящий ниже', () => {
    expect(validateDraft(chain({ q1: 'q4', q3: 'q2' }))).toEqual([])
  })

  it('вопрос условия переехал в другой раздел — условие цело', () => {
    const draft = draftReducer(chain({ q3: 'q1' }), {
      type: 'moveQuestion',
      questionId: 'q1',
      sectionId: 's2',
      to: 2,
    })
    expect(validateDraft(draft)).toEqual([])
    expect(toContent(draft)[1]!.questions[0]!.show_if_question_id).toBe('q1')
  })

  it('удалили раздел с вопросом условия — условие сломано, и в проверке, и в сохранении', () => {
    const draft = draftReducer(chain({ q3: 'q1', q4: 'q3' }), {
      type: 'removeSection',
      sectionId: 's1',
    })
    expect(kinds(draft)).toEqual(['condition_broken:q3'])
    const saved = toContent(draft)[0]!.questions[0]!
    expect(saved.show_if_question_id).toBeNull()
    expect(saved.show_if_option_ids).toEqual(['q1-a'])
    // Скрыт и он, и зависящий от него: ни сумма, ни максимум их не видят.
    const questions = toScoreQuestions(draft)
    expect(isQuestionVisible(questions, { q3: { optionId: 'q3-a' } }, 'q3')).toBe(false)
    expect(isQuestionVisible(questions, { q3: { optionId: 'q3-a' } }, 'q4')).toBe(false)
  })

  it('сломанное условие переживает загрузку и сохранение без изменений', () => {
    const draft = draftReducer(chain({ q3: 'q1' }), { type: 'removeQuestion', questionId: 'q1' })
    const content = toContent(draft)
    const reloaded = fromContent(
      content.map((s, si) => ({
        id: s.id,
        title: s.title,
        position: si,
        questions: s.questions.map((x, qi) => ({
          ...x,
          section_id: s.id,
          position: qi,
          question_options: x.options.map((o, oi) => ({ ...o, position: oi })),
        })),
      })),
    )
    // В черновике на экране id удалённого вопроса ещё висит, после загрузки — null.
    expect(reloaded[1]!.questions[0]!.showIf).toEqual({ questionId: null, optionIds: ['q1-a'] })
    expect(toContent(reloaded)).toEqual(content)
    expect(kinds(reloaded)).toEqual(['condition_broken:q3'])
  })
})

describe('подсчёт: шкалы раздела 4', () => {
  const single = (options: [number, string][], patch: Partial<DraftQuestion> = {}): Draft => [
    {
      id: 's1',
      title: 'Раздел',
      questions: [
        q('x', {
          options: options.map(([points, label], i) => ({ id: `x${i}`, points, label })),
          ...patch,
        }),
      ],
    },
  ]

  it.each<[string, [number, string][], number, string]>([
    ['0–3', PRESETS.zeroToThree.map((p) => [p.points, p.label]), 3, '0–3'],
    [
      'да/нет 0/3',
      [
        [3, 'Да'],
        [0, 'Нет'],
      ],
      3,
      'Да 3 / Нет 0',
    ],
    [
      'да/нет 0/5',
      [
        [5, 'Да'],
        [0, 'Нет'],
      ],
      5,
      'Да 5 / Нет 0',
    ],
    [
      'неравномерная 0/1/3/5',
      [
        [0, ''],
        [1, ''],
        [3, ''],
        [5, ''],
      ],
      5,
      '0–5',
    ],
    [
      'по времени',
      PRESETS.byTime.map((p) => [p.points, p.label]),
      3,
      '15–20 мин 3 / 20–25 мин 2 / 25–30 мин 1',
    ],
    ['без нуля 3/4/5', PRESETS.threeToFive.map((p) => [p.points, p.label]), 5, '3–5'],
    [
      'штраф 0/−5',
      [
        [0, ''],
        [-5, ''],
      ],
      0,
      '−5–0',
    ],
  ])('%s: максимум и сводка', (_, options, max, summary) => {
    const draft = single(options)
    expect(draftMaximums(draft).total).toBe(max)
    expect(scaleSummary(draft[0]!.questions[0]!.options)).toBe(summary)
  })

  // Раздел 4: «Максимум версии в конструкторе считается без условных вопросов,
  // а вопросы с «Неприменимо» в него входят».
  it.each(['max', 'exclude'] as const)('«Неприменимо» (%s) входит в максимум версии', (rule) => {
    expect(
      draftMaximums(
        single(
          [
            [5, 'Да'],
            [0, 'Нет'],
          ],
          { notApplicable: rule },
        ),
      ).total,
    ).toBe(5)
  })

  it('условный вопрос со сломанным условием в максимум не входит', () => {
    const draft = single([[5, '']], { showIf: { questionId: null, optionIds: ['gone'] } })
    expect(draftMaximums(draft)).toEqual({ total: 0, byCategory: { co: 0 }, bySection: { s1: 0 } })
  })

  it('категория из одних штрафов — с предупреждением; вопрос без вариантов не в счёт', () => {
    const draft: Draft = [
      {
        id: 's1',
        title: 'Раздел',
        questions: [
          q('p1', { categoryId: 'sb', options: [{ id: 'p1-a', points: -5, label: '' }] }),
          q('p2', { categoryId: 'sb', options: [{ id: 'p2-a', points: 0, label: '' }] }),
          q('e1', { categoryId: 'sv', options: [] }),
          q('ok', { categoryId: 'co' }),
        ],
      },
    ]
    expect(penaltyOnlyCategories(draft)).toEqual(['sb'])
    expect(draftMaximums(draft).byCategory.sb).toBe(0)
  })
})

describe('вопрос на время (#43)', () => {
  const options = [
    { id: 'a', points: 3, label: '' },
    { id: 'b', points: 2, label: '' },
    { id: 'c', points: 0, label: '' },
  ]

  it('по умолчанию — шаг на каждый вариант, кроме наименьшего', () => {
    expect(defaultTimer(options)).toEqual({
      from: 'seated',
      to: 'menu',
      steps: [
        { max_minutes: 5, points: 3 },
        { max_minutes: 10, points: 2 },
      ],
    })
  })

  it('проверка: отметки, шаги по возрастанию, баллы из вариантов', () => {
    const ok = { from: 'seated', to: 'menu', steps: [{ max_minutes: 5, points: 3 }] } as const
    const check = (timer: Parameters<typeof timerProblems>[0]['timer']) =>
      timerProblems({ timer, options })
    expect(check(null)).toEqual([])
    expect(check({ ...ok, steps: [...ok.steps] })).toEqual([])
    expect(check({ ...ok, to: 'seated', steps: [...ok.steps] })).toEqual(['timer_marks'])
    expect(check({ ...ok, steps: [] })).toEqual(['timer_steps'])
    expect(
      check({
        ...ok,
        steps: [
          { max_minutes: 10, points: 3 },
          { max_minutes: 10, points: 2 },
        ],
      }),
    ).toEqual(['timer_steps'])
    expect(check({ ...ok, steps: [{ max_minutes: 2.5, points: 3 }] })).toEqual(['timer_steps'])
    expect(check({ ...ok, steps: [{ max_minutes: 5, points: 7 }] })).toEqual(['timer_points'])
  })

  it('проблема попадает в проверку перед публикацией, связь уходит в content', () => {
    const timer = { from: 'menu', to: 'menu', steps: [] } as const
    const draft: Draft = [
      { id: 's1', title: 'Раздел', questions: [q('t1', { timer: { ...timer, steps: [] } })] },
    ]
    expect(validateDraft(draft).map((p) => p.kind)).toEqual(['timer_marks', 'timer_steps'])
    expect(toContent(draft)[0]!.questions[0]!.timer).toEqual({
      from: 'menu',
      to: 'menu',
      steps: [],
    })
    expect(toContent([{ ...draft[0]!, questions: [q('t2')] }])[0]!.questions[0]!.timer).toBeNull()
  })
})
