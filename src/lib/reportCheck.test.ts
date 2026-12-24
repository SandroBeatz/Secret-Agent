import { describe, expect, it } from 'vitest'
import {
  compensation,
  isComplete,
  missingParts,
  noteMissing,
  parseAmount,
  type CheckInput,
  type CheckQuestion,
} from './reportCheck'

const q = (patch: Partial<CheckQuestion> & { id: string }): CheckQuestion => ({
  note_required_below: null,
  options: [
    { id: `${patch.id}-0`, points: 0 },
    { id: `${patch.id}-3`, points: 3 },
  ],
  ...patch,
})

const full: CheckInput = {
  questions: [q({ id: 'a', note_required_below: 3 }), q({ id: 'b' })],
  answers: {
    a: { option_id: 'a-0', not_applicable: false, note: 'Долго ждали' },
    b: { option_id: 'b-3', not_applicable: false, note: null },
  },
  hidden: [],
  unanswered: [],
  report: {
    waiter_name: 'Айбек',
    visit_started_at: '2026-12-20T07:00:00Z',
    visit_ended_at: '2026-12-20T08:00:00Z',
    guests: 2,
    review: 'Хорошо',
    receipt_amount: 1800,
    receipt_path: 't/a/r.jpg',
  },
}

describe('полнота отчёта (#23)', () => {
  it('всё заполнено — можно отправлять', () => {
    expect(isComplete(missingParts(full))).toBe(true)
  })

  it('чек, сумма, отзыв и данные визита обязательны', () => {
    const missing = missingParts({
      ...full,
      report: {
        ...full.report,
        waiter_name: '  ',
        review: ' ',
        receipt_amount: 0,
        receipt_path: null,
      },
    })
    expect(missing).toMatchObject({
      visit: true,
      review: true,
      receiptAmount: true,
      receiptPhoto: true,
    })
    expect(isComplete(missing)).toBe(false)
  })

  it('чек на телефоне засчитывается: он уйдёт до отправки', () => {
    const missing = missingParts({
      ...full,
      report: { ...full.report, receipt_path: null },
      receiptPending: true,
    })
    expect(missing.receiptPhoto).toBe(false)
  })

  it('примечание к низкому баллу — только у видимых вопросов', () => {
    const input: CheckInput = {
      ...full,
      answers: { ...full.answers, a: { option_id: 'a-0', not_applicable: false, note: ' ' } },
    }
    expect(missingParts(input)).toMatchObject({ notes: ['a'] })
    expect(missingParts({ ...input, hidden: ['a', 'b'] })).toMatchObject({ notes: [] })
  })

  it('фото отправку не задерживают: в списке недостающего их нет', () => {
    const missing = missingParts(full)
    expect(missing).not.toHaveProperty('photos')
    expect(isComplete(missing)).toBe(true)
  })

  it('порог примечания: на пороге и выше не нужно, «Неприменимо» — не нужно', () => {
    const question = q({ id: 'a', note_required_below: 3 })
    expect(noteMissing(question, { option_id: 'a-3', not_applicable: false, note: null })).toBe(
      false,
    )
    expect(noteMissing(question, { option_id: null, not_applicable: true, note: null })).toBe(false)
    expect(noteMissing(question, { option_id: 'a-0', not_applicable: false, note: null })).toBe(
      true,
    )
  })
})

describe('компенсация чека', () => {
  it('меньшее из суммы и лимита, сверх лимита — за счёт агента', () => {
    expect(compensation(2340, 2000)).toEqual({ paid: 2000, over: 340 })
    expect(compensation(1800, 2000)).toEqual({ paid: 1800, over: 0 })
    expect(compensation(2000, 2000)).toEqual({ paid: 2000, over: 0 })
    expect(compensation(null, 2000)).toEqual({ paid: 0, over: 0 })
  })

  it('сумма из поля: пробелы между разрядами, только цифры', () => {
    expect(parseAmount('2 340')).toBe(2340)
    expect(parseAmount('2 340')).toBe(2340)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('2,5')).toBeNull()
    expect(parseAmount('-5')).toBeNull()
    expect(parseAmount('10000000')).toBeNull()
  })
})
