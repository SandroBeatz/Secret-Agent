import { describe, expect, it } from 'vitest'
import type { FullQuestion } from './questionnaires'
import {
  adminGroup,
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

describe('tester: края очереди и баллов', () => {
  it('лимит чека: 1 999, 2 000, 2 001, 0 и другой лимит локации', () => {
    expect(overLimit({ receipt_amount: 1999, check_limit: 2000 })).toBe(false)
    expect(overLimit({ receipt_amount: 0, check_limit: 2000 })).toBe(false)
    expect(overLimit({ receipt_amount: 2001, check_limit: 2500 })).toBe(false)
    expect(overLimit({ receipt_amount: 2501, check_limit: 2500 })).toBe(true)
  })

  it('процент округляется по-обычному', () => {
    expect(percentOf({ score_points: 1, score_max: 3 })).toBe(33)
    expect(percentOf({ score_points: 2, score_max: 3 })).toBe(67)
    expect(percentOf({ score_points: 0, score_max: 10 })).toBe(0)
    expect(percentOf({ score_points: 10, score_max: null })).toBeNull()
  })

  it('штрафы увели сумму ниже нуля — процент 0, не отрицательный (раздел 4)', () => {
    expect(percentOf({ score_points: -2, score_max: 20 })).toBe(0)
  })

  it('принятые и прочие статусы — не на вкладке «Возвращены» и не «у админа»', () => {
    expect(queueGroup('curator_review')).toBe('waiting')
    expect(resubmitted({ status: 'admin_review', returns: 2 })).toBe(false)
    expect(resubmitted({ status: 'curator_review', returns: 2 })).toBe(true)
  })
})

describe('tester: низкие ответы на разных шкалах (решение #82, п. 1)', () => {
  const scale = (...points: number[]): FullQuestion => ({
    ...question,
    question_options: points.map((p, i) => ({
      id: `o${p}`,
      points: p,
      label: String(p),
      position: i,
    })),
  })
  const pick = (points: number) => ({ option_id: `o${points}`, not_applicable: false, note: null })

  it.each([
    ['0–3', [0, 1, 2, 3], 2, true],
    ['0–3', [0, 1, 2, 3], 3, false],
    ['0/3', [0, 3], 0, true],
    ['0/5', [0, 5], 5, false],
    ['0/1/3/5', [0, 1, 3, 5], 3, true],
    ['без нуля 1–3', [1, 2, 3], 1, true],
    ['без нуля 1–3', [1, 2, 3], 3, false],
    ['только штраф', [0, -5], 0, false],
    ['только штраф', [0, -5], -5, true],
  ] as const)('шкала %s, ответ %#', (_, points, chosen, low) => {
    expect(isLow(scale(...points), pick(chosen))).toBe(low)
  })

  it('максимум штрафного вопроса — 0, не отрицательный (раздел 4)', () => {
    expect(answerPoints(scale(0, -5), pick(-5))).toMatchObject({ points: -5, max: 0 })
    expect(answerPoints(scale(-5, -2), pick(-2))).toMatchObject({ points: -2, max: 0 })
    expect(isLow(scale(-5, -2), pick(-2))).toBe(true)
  })

  it('вариант не из этого вопроса (другая версия) — балла нет, не низкий', () => {
    const foreign = { option_id: 'other-version', not_applicable: false, note: null }
    expect(answerPoints(question, foreign)).toBeNull()
    expect(isLow(question, foreign)).toBe(false)
  })
})

describe('tester: что изменилось — края', () => {
  const a = (option_id: string | null, note: string | null = null, not_applicable = false) => ({
    option_id,
    not_applicable,
    note,
  })

  it('ответ стёрт после возврата — изменён', () => {
    expect([...changedSince(back(), {}, [])]).toEqual(['q1'])
  })

  it('возврат до первого ответа: каждый новый ответ — изменён', () => {
    expect(
      [...changedSince(back({ answers: {} }), { q1: a('o1'), q2: a('o3') }, [])].sort(),
    ).toEqual(['q1', 'q2'])
  })

  it('ответ сменили на «Неприменимо» — изменён', () => {
    expect([...changedSince(back(), { q1: a(null, null, true) }, [])]).toEqual(['q1'])
    // Только отметка «Неприменимо» без варианта: строка ответа была, вариант не выбран.
    const blank = back({ answers: { q1: a(null, 'Зеркал нет') } })
    expect([...changedSince(blank, { q1: a(null, 'Зеркал нет', true) }, [])]).toEqual(['q1'])
  })

  it('примечание: null, пустое и пробелы — одно и то же; пробелы вокруг текста не считаются', () => {
    const before = back({ answers: { q1: a('o1', ' Уточнил ') } })
    expect(changedSince(before, { q1: a('o1', 'Уточнил') }, []).size).toBe(0)
    expect(changedSince(back(), { q1: a('o1', '') }, []).size).toBe(0)
    expect([...changedSince(before, { q1: a('o1', 'Уточнил время') }, [])]).toEqual(['q1'])
  })

  it('удалённое фото не отмечается (решение #82, п. 2), фото без вопроса — тоже', () => {
    const before = back({ photo_ids: ['p1', 'p2'] })
    expect(changedSince(before, { q1: a('o1') }, []).size).toBe(0)
    expect(
      changedSince(before, { q1: a('o1') }, [{ id: 'p9', question_id: null, storage_path: 'x' }])
        .size,
    ).toBe(0)
  })

  it('снимок из базы: поле note отсутствует — как null', () => {
    const before = back({ answers: { q1: { option_id: 'o1', not_applicable: false } as never } })
    expect(changedSince(before, { q1: a('o1') }, []).size).toBe(0)
  })
})

describe('очередь админа (#25)', () => {
  it('ждут, приняты, возвращены куратору; остальное у кураторов', () => {
    expect(adminGroup({ status: 'admin_review' })).toBe('waiting')
    expect(adminGroup({ status: 'approved' })).toBe('approved')
    expect(adminGroup({ status: 'curator_review', admin_returned: true })).toBe('returned')
    expect(adminGroup({ status: 'curator_review', admin_returned: false })).toBeNull()
    expect(adminGroup({ status: 'returned' })).toBeNull()
  })

  it('возвращённый админом не считается исправленным агентом', () => {
    expect(resubmitted({ status: 'curator_review', returns: 1, admin_returned: true })).toBe(false)
  })
})
