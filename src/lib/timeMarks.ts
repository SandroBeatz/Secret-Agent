import { bishkekDay } from './format'

// Отметки времени во время визита (#43): агент нажимает кнопку в момент события, приложение
// считает минуты между парой отметок и предлагает вариант вопроса на время.

/** Отметки по порядку визита. Тот же список проверяет база (valid_time_marks). */
export const MARKS = ['seated', 'menu', 'order', 'drinks', 'bill'] as const

export type Mark = (typeof MARKS)[number]

/** Отметки отчёта: момент ISO по каждой поставленной. */
export type TimeMarks = Partial<Record<Mark, string>>

/** Шаг вопроса на время: не дольше max_minutes — вариант с баллом points. */
export interface TimerStep {
  max_minutes: number
  points: number
}

/** Вопрос на время: между какими отметками считать и какие баллы за сколько минут. */
export interface QuestionTimer {
  from: Mark
  to: Mark
  steps: TimerStep[]
}

export const isMark = (value: unknown): value is Mark =>
  typeof value === 'string' && (MARKS as readonly string[]).includes(value)

/** Отметки из базы или кеша: лишнее и не строки отбрасываются. */
export function toTimeMarks(value: unknown): TimeMarks {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const marks: TimeMarks = {}
  for (const [key, at] of Object.entries(value as Record<string, unknown>)) {
    if (isMark(key) && typeof at === 'string' && !Number.isNaN(Date.parse(at))) marks[key] = at
  }
  return marks
}

/** Связь вопроса с отметками из базы: null, если её нет или она не читается. */
export function toTimer(value: unknown): QuestionTimer | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { from, to, steps } = value as Record<string, unknown>
  if (!isMark(from) || !isMark(to) || from === to || !Array.isArray(steps)) return null
  return {
    from,
    to,
    steps: steps
      .filter(
        (s): s is TimerStep =>
          !!s &&
          typeof s === 'object' &&
          typeof (s as TimerStep).max_minutes === 'number' &&
          typeof (s as TimerStep).points === 'number',
      )
      .map((s) => ({ max_minutes: s.max_minutes, points: s.points })),
  }
}

/** Целые минуты между отметками (вниз). Нет отметки или «до» раньше «от» — null. */
export function minutesBetween(marks: TimeMarks, from: Mark, to: Mark): number | null {
  const start = marks[from]
  const end = marks[to]
  if (!start || !end) return null
  const length = Date.parse(end) - Date.parse(start)
  if (Number.isNaN(length) || length < 0) return null
  return Math.floor(length / 60_000)
}

interface PointsOption {
  id: string
  points: number
}

/**
 * Вариант, который предложить по минутам. Шаги — по возрастанию минут: первый, куда минуты
 * укладываются, даёт балл; дольше всех шагов — вариант с наименьшим баллом. Если варианта
 * с баллом шага нет, предлагать нечего.
 */
export function suggestedOption<T extends PointsOption>(
  timer: QuestionTimer,
  minutes: number,
  options: readonly T[],
): T | null {
  if (options.length === 0) return null
  const steps = [...timer.steps].sort((a, b) => a.max_minutes - b.max_minutes)
  const step = steps.find((s) => minutes <= s.max_minutes)
  if (step) return options.find((o) => o.points === step.points) ?? null
  return options.reduce((low, o) => (o.points < low.points ? o : low))
}

/** Насколько отметка может быть раньше прихода: вписали приход позже, чем сели. */
const BEFORE_START_MINUTES = 3 * 60

/**
 * Момент отметки из времени «14:09», введённого вручную. День — день прихода по Бишкеку
 * (без прихода — сегодня); если время сильно раньше прихода, визит перешёл за полночь.
 */
export function markAt(
  time: string,
  visitStartedAt: string | null,
  now = new Date(),
): string | null {
  if (!/^\d{2}:\d{2}$/.test(time)) return null
  const day = bishkekDay(visitStartedAt ?? now)
  let at = new Date(`${day}T${time}:00+06:00`)
  if (Number.isNaN(at.getTime())) return null
  if (visitStartedAt) {
    const start = Date.parse(visitStartedAt)
    if (start - at.getTime() > BEFORE_START_MINUTES * 60_000)
      at = new Date(at.getTime() + 24 * 60 * 60_000)
  }
  return at.toISOString()
}
