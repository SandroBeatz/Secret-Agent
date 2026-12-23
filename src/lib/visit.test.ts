import { describe, expect, it } from 'vitest'
import type { FullQuestion, FullSection } from './questionnaires'
import {
  bishkekTime,
  checkVisitForm,
  continueSection,
  needsNote,
  progress,
  scoreAnswers,
  timeOf,
  type AnswerMap,
} from './visit'

const question = (patch: Partial<FullQuestion> & { id: string }): FullQuestion => ({
  section_id: 's1',
  category_id: 'k1',
  text: patch.id,
  hints: [],
  not_applicable: 'forbidden',
  photo: 'none',
  note_required_below: null,
  show_if_question_id: null,
  show_if_option_ids: null,
  position: 1,
  question_options: [
    { id: `${patch.id}-0`, points: 0, label: 'Нет', position: 1 },
    { id: `${patch.id}-3`, points: 3, label: 'Да', position: 2 },
  ],
  ...patch,
})

const sections: FullSection[] = [
  {
    id: 's1',
    title: 'Вход',
    position: 1,
    questions: [
      question({ id: 'a', note_required_below: 3 }),
      question({ id: 'b', show_if_question_id: 'a', show_if_option_ids: ['a-3'] }),
    ],
  },
  {
    id: 's2',
    title: 'Зал',
    position: 2,
    questions: [
      question({ id: 'c', section_id: 's2', photo: 'required' }),
      question({ id: 'd', section_id: 's2', not_applicable: 'exclude' }),
    ],
  },
]

const answer = (option_id: string | null, extra: Partial<AnswerMap[string]> = {}) => ({
  option_id,
  not_applicable: false,
  note: null,
  ...extra,
})

describe('прогресс визита', () => {
  it('скрытый условный вопрос не считается', () => {
    const p = progress(sections, {})
    expect(p.bySection.get('s1')).toMatchObject({ total: 1, answered: 0, unanswered: ['a'] })
    expect(p.total).toBe(3)
  })

  it('условный вопрос появляется после нужного ответа', () => {
    const p = progress(sections, { a: answer('a-3') })
    expect(p.bySection.get('s1')).toMatchObject({ total: 2, answered: 1, unanswered: ['b'] })
    expect(p.total).toBe(4)
    expect(p.answered).toBe(1)
  })

  it('«Неприменимо» — это ответ, а одно примечание — нет', () => {
    const p = progress(sections, {
      c: answer(null, { note: 'Темно' }),
      d: answer(null, { not_applicable: true }),
    })
    expect(p.bySection.get('s2')).toMatchObject({ answered: 1, unanswered: ['c'] })
  })

  it('низкий балл без примечания попадает в пропуски', () => {
    expect(progress(sections, { a: answer('a-0') }).bySection.get('s1')!.notes).toEqual(['a'])
    expect(
      progress(sections, { a: answer('a-0', { note: 'Не встретили' }) }).bySection.get('s1')!.notes,
    ).toEqual([])
  })

  it('обязательное фото видно в пропусках', () => {
    expect(progress(sections, {}).bySection.get('s2')!.photos).toEqual(['c'])
  })

  it('балл раздела считает только видимые вопросы', () => {
    const { result } = progress(sections, { a: answer('a-3'), b: answer('b-3') })
    expect(result.bySection.s1).toMatchObject({ points: 6, max: 6 })
  })
})

describe('примечание к низкому баллу', () => {
  const q = question({ id: 'a', note_required_below: 3 })
  it('нужно, если балл ниже порога и примечания нет', () => {
    expect(needsNote(q, answer('a-0'))).toBe(true)
    expect(needsNote(q, answer('a-0', { note: '   ' }))).toBe(true)
  })
  it('не нужно при балле на пороге, без ответа и без порога', () => {
    expect(needsNote(q, answer('a-3'))).toBe(false)
    expect(needsNote(q, undefined)).toBe(false)
    expect(needsNote(question({ id: 'a' }), answer('a-0'))).toBe(false)
  })
})

describe('продолжить с раздела', () => {
  it('запомненный раздел, если в нём есть что заполнить', () => {
    const p = progress(sections, {})
    expect(continueSection(sections, p.bySection, 's2')?.id).toBe('s2')
  })
  it('иначе первый незаполненный', () => {
    const p = progress(sections, { a: answer('a-0', { note: 'x' }) })
    expect(continueSection(sections, p.bySection, 's1')?.id).toBe('s2')
    expect(continueSection(sections, p.bySection, 'нет такого')?.id).toBe('s2')
  })
  it('всё заполнено — продолжать нечего', () => {
    const all = {
      a: answer('a-0', { note: 'x' }),
      c: answer('c-3'),
      d: answer(null, { not_applicable: true }),
    }
    const p = progress(sections, all)
    expect(continueSection(sections, p.bySection, null)).toBeNull()
  })
})

describe('время визита', () => {
  it('время по Бишкеку превращается в момент и обратно', () => {
    const value = bishkekTime('2026-12-23', '13:05')
    expect(value).toBe('2026-12-23T07:05:00.000Z')
    expect(timeOf(value)).toBe('13:05')
    expect(timeOf('2026-12-23T18:30:00Z')).toBe('00:30')
    expect(timeOf(null)).toBe('')
    expect(bishkekTime('2026-12-23', '1:05')).toBeNull()
  })
  it('уход раньше прихода — ошибка, пустое время — нет', () => {
    const form = { waiterName: '', guests: null }
    expect(checkVisitForm({ ...form, startedAt: '13:05', endedAt: '12:00' })).toBe('time_order')
    expect(checkVisitForm({ ...form, startedAt: '13:05', endedAt: '13:05' })).toBeNull()
    expect(checkVisitForm({ ...form, startedAt: '', endedAt: '12:00' })).toBeNull()
  })
})

it('ответы для расчёта: вариант, «Неприменимо», а примечание без ответа пропускается', () => {
  expect(
    scoreAnswers({
      a: answer('a-3'),
      b: answer(null, { not_applicable: true }),
      c: answer(null, { note: 'x' }),
    }),
  ).toEqual({ a: { optionId: 'a-3' }, b: { notApplicable: true } })
})
