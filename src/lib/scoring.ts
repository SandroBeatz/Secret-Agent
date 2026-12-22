/**
 * Расчёт баллов отчёта (спецификация, раздел 4).
 *
 * Модуль без зависимостей: его же импортирует предпросмотр в конструкторе,
 * опросник агента и серверная проверка, поэтому результат везде одинаковый.
 * Итоговый балл, который попадает в отчёт, считает сервер.
 *
 * Правила:
 * - максимум вопроса — наибольший балл среди его вариантов (не ниже нуля);
 * - «Неприменимо» в режиме `max` даёт максимум вопроса и в сумму, и в максимум,
 *   в режиме `exclude` убирает вопрос из обоих, в режиме `forbidden` запрещено;
 * - скрытый условный вопрос не влияет ни на сумму, ни на максимум;
 * - вопрос без ответа даёт 0 в сумму и свой максимум в максимум;
 * - сумма может уйти ниже нуля из-за штрафов и показывается как есть,
 *   а процент не опускается ниже 0;
 * - если максимум 0 (применимых вопросов нет или в категории одни штрафы),
 *   процента нет: `null`;
 * - ответ неверной формы считается отсутствующим и попадает в `invalid`.
 */

export type NotApplicableRule = 'forbidden' | 'max' | 'exclude'

export interface ScoreOption {
  id: string
  points: number
}

export interface ScoreCondition {
  /** Вопрос, от ответа на который зависит показ. */
  questionId: string
  /** Вопрос показывается, если там выбран один из этих вариантов. */
  optionIds: readonly string[]
}

export interface ScoreQuestion {
  id: string
  sectionId: string
  categoryId: string
  options: readonly ScoreOption[]
  notApplicable: NotApplicableRule
  showIf?: ScoreCondition
}

export type ScoreAnswer = { optionId: string } | { notApplicable: true }

/** Ответы по id вопроса. С сервера приходит что угодно, поэтому значения не доверяем. */
export type Answers =
  Readonly<Record<string, ScoreAnswer | undefined>> | Readonly<Record<string, unknown>>

export interface Subtotal {
  points: number
  max: number
  /** 0–100, `null`, если применимых вопросов нет. */
  percent: number | null
}

export type InvalidReason = 'malformed' | 'unknown_option' | 'not_applicable_forbidden'

export interface ScoreResult {
  total: Subtotal
  byCategory: Record<string, Subtotal>
  bySection: Record<string, Subtotal>
  /** Видимые вопросы без ответа: отчёт с ними отправлять нельзя. */
  unanswered: string[]
  /** Ответы, которых не может быть. Считаются как отсутствующие. */
  invalid: { questionId: string; reason: InvalidReason }[]
  /** Вопросы, скрытые условием. */
  hidden: string[]
}

export function questionMax(question: Pick<ScoreQuestion, 'options'>): number {
  return question.options.reduce((max, option) => Math.max(max, option.points), 0)
}

export function percentOf(points: number, max: number): number | null {
  if (max <= 0) return null
  return Math.min(100, Math.max(0, (points / max) * 100))
}

function subtotal(points: number, max: number): Subtotal {
  return { points, max, percent: percentOf(points, max) }
}

export function isQuestionVisible(
  questions: readonly ScoreQuestion[],
  answers: Answers,
  questionId: string,
): boolean {
  const byId = new Map(questions.map((q) => [q.id, q]))
  return visible(byId, answers, questionId, new Set())
}

function visible(
  byId: ReadonlyMap<string, ScoreQuestion>,
  answers: Answers,
  questionId: string,
  seen: Set<string>,
): boolean {
  const question = byId.get(questionId)
  if (!question) return false
  const condition = question.showIf
  if (!condition) return true
  // Замкнутое условие — ошибка конструктора; такой вопрос не показываем.
  if (seen.has(questionId)) return false
  seen.add(questionId)
  if (!visible(byId, answers, condition.questionId, seen)) return false
  const answer = parseAnswer(answers[condition.questionId])
  if (!answer || answer === 'malformed' || answer.kind !== 'option') return false
  return condition.optionIds.includes(answer.optionId)
}

type ParsedAnswer = { kind: 'option'; optionId: string } | { kind: 'notApplicable' } | 'malformed'

/**
 * На сервер ответы приходят от клиента как JSON, тип им ничего не гарантирует.
 * Поэтому форму проверяем по значениям, а не по наличию полей.
 */
function parseAnswer(answer: unknown): ParsedAnswer | undefined {
  if (answer === undefined || answer === null) return undefined
  if (typeof answer !== 'object') return 'malformed'
  const { optionId, notApplicable } = answer as Record<string, unknown>
  const hasOption = typeof optionId === 'string'
  const isNa = notApplicable === true
  if (hasOption === isNa) return 'malformed'
  if (notApplicable !== undefined && typeof notApplicable !== 'boolean') return 'malformed'
  return hasOption ? { kind: 'option', optionId: optionId as string } : { kind: 'notApplicable' }
}

type Counted = { points: number; max: number } | 'excluded' | 'unanswered'

function countAnswer(
  question: ScoreQuestion,
  raw: unknown,
  invalid: ScoreResult['invalid'],
): Counted {
  const answer = parseAnswer(raw)
  if (!answer) return 'unanswered'
  if (answer === 'malformed') {
    invalid.push({ questionId: question.id, reason: 'malformed' })
    return 'unanswered'
  }
  const max = questionMax(question)
  if (answer.kind === 'notApplicable') {
    if (question.notApplicable === 'max') return { points: max, max }
    if (question.notApplicable === 'exclude') return 'excluded'
    invalid.push({ questionId: question.id, reason: 'not_applicable_forbidden' })
    return 'unanswered'
  }
  const option = question.options.find((o) => o.id === answer.optionId)
  if (!option) {
    invalid.push({ questionId: question.id, reason: 'unknown_option' })
    return 'unanswered'
  }
  return { points: option.points, max }
}

export function scoreReport(questions: readonly ScoreQuestion[], answers: Answers): ScoreResult {
  const byId = new Map(questions.map((q) => [q.id, q]))
  const total = { points: 0, max: 0 }
  const categories = new Map<string, { points: number; max: number }>()
  const sections = new Map<string, { points: number; max: number }>()
  const unanswered: string[] = []
  const invalid: ScoreResult['invalid'] = []
  const hidden: string[] = []

  const add = (map: Map<string, { points: number; max: number }>, key: string) => {
    if (!map.has(key)) map.set(key, { points: 0, max: 0 })
    return map.get(key)!
  }

  for (const question of questions) {
    // Категория и раздел есть в итогах, даже если в них нечего считать.
    const category = add(categories, question.categoryId)
    const section = add(sections, question.sectionId)

    if (!visible(byId, answers, question.id, new Set())) {
      hidden.push(question.id)
      continue
    }

    let counted = countAnswer(question, answers[question.id], invalid)
    if (counted === 'excluded') continue
    if (counted === 'unanswered') {
      unanswered.push(question.id)
      counted = { points: 0, max: questionMax(question) }
    }

    for (const sum of [total, category, section]) {
      sum.points += counted.points
      sum.max += counted.max
    }
  }

  const finish = (map: Map<string, { points: number; max: number }>) =>
    Object.fromEntries([...map].map(([key, sum]) => [key, subtotal(sum.points, sum.max)]))

  return {
    total: subtotal(total.points, total.max),
    byCategory: finish(categories),
    bySection: finish(sections),
    unanswered,
    invalid,
    hidden,
  }
}

/** Максимумы по категориям и общий для версии опросника, как в шапке конструктора. */
export function versionMaximums(questions: readonly ScoreQuestion[]): {
  total: number
  byCategory: Record<string, number>
} {
  const byCategory: Record<string, number> = {}
  let total = 0
  for (const question of questions) {
    // Категория есть в итогах, даже если в ней одни условные вопросы, как в scoreReport.
    // Условные вопросы показываются не всегда, в максимум версии они не входят.
    const max = question.showIf ? 0 : questionMax(question)
    byCategory[question.categoryId] = (byCategory[question.categoryId] ?? 0) + max
    total += max
  }
  return { total, byCategory }
}
