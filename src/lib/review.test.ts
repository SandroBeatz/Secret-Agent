import { describe, expect, it } from 'vitest'
import type { FullQuestion } from './questionnaires'
import {
  answerPoints,
  changedSince,
  isLow,
  overLimit,
  percentOf,
  queueGroup,
  resubmitted,
  type ReportReturn,
} from './review'

const question: FullQuestion = {
  id: 'q1',
  section_id: 's1',
  category_id: 'c1',
  text: 'Приветствие',
  hints: [],
  not_applicable: 'forbidden',
  photo: 'none',
  note_required_below: null,
  show_if_question_id: null,
  show_if_option_ids: null,
  position: 1,
  question_options: [
    { id: 'o3', points: 3, label: 'Полностью', position: 1 },
    { id: 'o1', points: 1, label: 'Частично', position: 2 },
    { id: 'o-5', points: -5, label: 'Штраф', position: 3 },
  ],
}

const back = (patch: Partial<ReportReturn> = {}): ReportReturn => ({
  id: 'r1',
  comment: 'Поправьте',
  question_ids: [],
  answers: { q1: { option_id: 'o1', not_applicable: false, note: null } },
  photo_ids: ['p1'],
  returned_by: null,
  created_at: '2026-02-08T04:15:00Z',
  ...patch,
})

describe('очередь проверки', () => {
  it('раскладывает статусы по вкладкам', () => {
    expect(queueGroup('curator_review')).toBe('waiting')
    expect(queueGroup('admin_review')).toBe('admin')
    expect(queueGroup('returned')).toBe('returned')
  })

  it('чек выше лимита — только строго больше', () => {
    expect(overLimit({ receipt_amount: 2000, check_limit: 2000 })).toBe(false)
    expect(overLimit({ receipt_amount: 2001, check_limit: 2000 })).toBe(true)
    expect(overLimit({ receipt_amount: null, check_limit: 2000 })).toBe(false)
  })

  it('исправлен — у куратора после хотя бы одного возврата', () => {
    expect(resubmitted({ status: 'curator_review', returns: 1 })).toBe(true)
    expect(resubmitted({ status: 'curator_review', returns: 0 })).toBe(false)
    expect(resubmitted({ status: 'returned', returns: 1 })).toBe(false)
  })

  it('процент балла', () => {
    expect(percentOf({ score_points: 168, score_max: 200 })).toBe(84)
    expect(percentOf({ score_points: null, score_max: 200 })).toBeNull()
    expect(percentOf({ score_points: 0, score_max: 0 })).toBeNull()
  })
})

describe('ответы на проверке', () => {
  it('балл ответа и максимум вопроса', () => {
    const answer = { option_id: 'o1', not_applicable: false, note: null }
    expect(answerPoints(question, answer)).toMatchObject({ points: 1, max: 3 })
    expect(answerPoints(question, { ...answer, option_id: null, not_applicable: true })).toBeNull()
    expect(answerPoints(question, undefined)).toBeNull()
  })

  it('низкий — меньше максимума, включая штраф; полный балл и «Неприменимо» — нет', () => {
    const on = (option_id: string | null, not_applicable = false) => ({
      option_id,
      not_applicable,
      note: null,
    })
    expect(isLow(question, on('o3'))).toBe(false)
    expect(isLow(question, on('o1'))).toBe(true)
    expect(isLow(question, on('o-5'))).toBe(true)
    expect(isLow(question, on(null, true))).toBe(false)
  })
})

describe('что изменилось после возврата', () => {
  it('без возврата ничего не отмечено', () => {
    expect(changedSince(null, {}, []).size).toBe(0)
  })

  it('тот же ответ и пробелы в примечании — без изменений', () => {
    const answers = { q1: { option_id: 'o1', not_applicable: false, note: '  ' } }
    expect(
      changedSince(back(), answers, [{ id: 'p1', question_id: 'q1', storage_path: 'x' }]).size,
    ).toBe(0)
  })

  it('другой вариант, новое примечание, новый ответ, новое фото', () => {
    const answers = {
      q1: { option_id: 'o3', not_applicable: false, note: null },
      q2: { option_id: 'x', not_applicable: false, note: null },
    }
    const photos = [
      { id: 'p1', question_id: 'q1', storage_path: 'a' },
      { id: 'p2', question_id: 'q3', storage_path: 'b' },
    ]
    expect([...changedSince(back(), answers, photos)].sort()).toEqual(['q1', 'q2', 'q3'])
    const noted = { q1: { option_id: 'o1', not_applicable: false, note: 'Уточнил' } }
    expect([...changedSince(back(), noted, [])]).toEqual(['q1'])
  })
})
