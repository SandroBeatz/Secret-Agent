import { describe, expect, it } from 'vitest'
import {
  draftMaximums,
  draftReducer,
  fromContent,
  newQuestion,
  penaltyOnlyCategories,
  presetOf,
  PRESETS,
  scaleSummary,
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
          photo: 'optional',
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
      photo: 'optional',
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
    ['не выбран вариант', { questionId: 'q1', optionIds: [] }],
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

  it('удалённый вариант условия ломает условие', () => {
    const draft = draftReducer(DRAFT, { type: 'removeOption', questionId: 'q1', optionId: 'q1-a' })
    expect(validateDraft(draft).map((p) => p.kind)).toEqual(['condition_broken'])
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
