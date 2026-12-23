/**
 * Полнота отчёта перед отправкой (#23).
 *
 * Модуль без зависимостей: его импортирует экран «Чек и отзыв» и функция submit-report,
 * поэтому агент видит ровно то, что потом проверит сервер. Видимость вопросов и ответы
 * без ответа берутся из расчёта баллов (src/lib/scoring.ts).
 */

export interface CheckQuestion {
  id: string
  photo: 'none' | 'optional' | 'required'
  note_required_below: number | null
  options: readonly { id: string; points: number }[]
}

export interface CheckAnswer {
  option_id: string | null
  not_applicable: boolean
  note: string | null
}

export interface CheckReport {
  waiter_name: string | null
  visit_started_at: string | null
  visit_ended_at: string | null
  guests: number | null
  review: string | null
  receipt_amount: number | null
  receipt_path: string | null
}

export interface CheckInput {
  questions: readonly CheckQuestion[]
  answers: Readonly<Record<string, CheckAnswer | undefined>>
  /** Из расчёта баллов: скрытые условием вопросы и видимые без ответа. */
  hidden: readonly string[]
  unanswered: readonly string[]
  /** Вопросы, к которым есть хотя бы одно фото. */
  withPhotos: ReadonlySet<string>
  report: CheckReport
  /** Чек на телефоне, ещё не отправлен: для полноты он уже есть. */
  receiptPending?: boolean
}

export interface Missing {
  visit: boolean
  answers: string[]
  notes: string[]
  photos: string[]
  receiptPhoto: boolean
  receiptAmount: boolean
  review: boolean
}

/** Выбран вариант ниже порога, а примечания нет. */
export function noteMissing(question: CheckQuestion, answer: CheckAnswer | undefined): boolean {
  if (question.note_required_below === null || !answer?.option_id) return false
  const option = question.options.find((o) => o.id === answer.option_id)
  return !!option && option.points < question.note_required_below && !answer.note?.trim()
}

/** Чего не хватает для отправки. Пустой результат — см. isComplete. */
export function missingParts(input: CheckInput): Missing {
  const hidden = new Set(input.hidden)
  const shown = input.questions.filter((q) => !hidden.has(q.id))
  const r = input.report
  return {
    visit: !r.waiter_name?.trim() || !r.visit_started_at || !r.visit_ended_at || !r.guests,
    answers: [...input.unanswered],
    notes: shown.filter((q) => noteMissing(q, input.answers[q.id])).map((q) => q.id),
    photos: shown
      .filter((q) => q.photo === 'required' && !input.withPhotos.has(q.id))
      .map((q) => q.id),
    receiptPhoto: !r.receipt_path && !input.receiptPending,
    receiptAmount: r.receipt_amount === null || r.receipt_amount <= 0,
    review: !r.review?.trim(),
  }
}

export function isComplete(missing: Missing): boolean {
  return (
    !missing.visit &&
    missing.answers.length === 0 &&
    missing.notes.length === 0 &&
    missing.photos.length === 0 &&
    !missing.receiptPhoto &&
    !missing.receiptAmount &&
    !missing.review
  )
}

/** Компенсация: меньшее из суммы чека и лимита. Сверх лимита — за счёт агента. */
export function compensation(amount: number | null, limit: number) {
  const sum = amount && amount > 0 ? amount : 0
  return { paid: Math.min(sum, limit), over: Math.max(0, sum - limit) }
}

/** Самый большой чек, который принимает форма (защита от лишнего нуля). */
export const MAX_RECEIPT = 1_000_000

/** Сумма из поля: «2 340» → 2340. Пусто или не число — null. */
export function parseAmount(text: string): number | null {
  const digits = text.replace(/\s/g, '')
  if (!/^\d+$/.test(digits)) return null
  const value = Number(digits)
  return value > MAX_RECEIPT ? null : value
}
