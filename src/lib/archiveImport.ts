// Загрузка архивных отчётов из Excel (#36): сопоставление разобранной анкеты
// (scripts/excel/parse_form.py) с версией опросника и шапка визита. Чистые функции:
// скрипт scripts/excel/import_archive.ts берёт данные из базы и считает балл scoring.ts.
// Здесь только типы из scoring: файл запускается и в Node без сборки.
import type { ScoreAnswer } from './scoring'

/** Вопрос анкеты после parse_form.py. */
export interface FormQuestion {
  row: number
  category: string
  text: string
  answer: { points: number[]; note: string | null }
}

export interface FormSection {
  title: string
  questions: FormQuestion[]
}

export interface Form {
  header: Record<string, string | undefined>
  sections: FormSection[]
  totals: { file_total: number | null }
}

/** Вопрос версии опросника из базы. */
export interface VersionQuestion {
  id: string
  text: string
  section: string
  category: string
  options: { id: string; points: number }[]
}

export interface MatchedAnswer {
  question_id: string
  option_id: string
  note: string | null
}

export interface Match {
  answers: MatchedAnswer[]
  scoreAnswers: Record<string, ScoreAnswer>
  /** Что проверить руками: без этого отчёт не загружается. */
  review: string[]
}

/** Текст для сравнения: регистр, ё, пробелы, знаки препинания не важны. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Каждому вопросу анкеты — вопрос версии с тем же текстом (при совпадении текста в
 * нескольких разделах — из раздела с тем же названием) и вариант с выбранным баллом.
 */
export function matchForm(form: Form, questions: readonly VersionQuestion[]): Match {
  const review: string[] = []
  const answers: MatchedAnswer[] = []
  const scoreAnswers: Record<string, ScoreAnswer> = {}
  const used = new Set<string>()
  const byText = new Map<string, VersionQuestion[]>()
  for (const q of questions) {
    const key = normalize(q.text)
    byText.set(key, [...(byText.get(key) ?? []), q])
  }

  for (const section of form.sections) {
    for (const item of section.questions) {
      const candidates = (byText.get(normalize(item.text)) ?? []).filter((q) => !used.has(q.id))
      const sameSection = candidates.filter(
        (q) => normalize(q.section) === normalize(section.title),
      )
      const pool = sameSection.length > 0 ? sameSection : candidates
      if (pool.length === 0) {
        review.push(`Строка ${item.row}: вопроса нет в версии опросника`)
        continue
      }
      // Несколько вопросов с тем же текстом и без однозначного раздела — не угадываем.
      if (pool.length > 1) {
        review.push(`Строка ${item.row}: вопрос с таким текстом встречается несколько раз`)
        continue
      }
      const question = pool[0]!
      used.add(question.id)
      if (question.category !== item.category) {
        review.push(
          `Строка ${item.row}: категория ${item.category}, в опроснике ${question.category}`,
        )
      }
      if (item.answer.points.length !== 1) {
        review.push(`Строка ${item.row}: выбрано вариантов — ${item.answer.points.length}`)
        continue
      }
      const points = item.answer.points[0]
      const options = question.options.filter((o) => o.points === points)
      if (options.length !== 1) {
        review.push(`Строка ${item.row}: в опроснике нет однозначного варианта на ${points} балл.`)
        continue
      }
      answers.push({ question_id: question.id, option_id: options[0]!.id, note: item.answer.note })
      scoreAnswers[question.id] = { optionId: options[0]!.id }
    }
  }
  for (const q of questions) {
    if (!used.has(q.id)) review.push(`В анкете нет вопроса «${q.text}»`)
  }
  return { answers, scoreAnswers, review }
}

/** Дата «21.12.2025» или «20.12.25» → «2025-12-21». */
export function parseDate(value: string | undefined): string | null {
  const m = value?.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/)
  if (!m) return null
  const year = m[3]!.length === 2 ? `20${m[3]}` : m[3]!
  const [y, mo, d] = [Number(year), Number(m[2]), Number(m[1])]
  // 31.02 и 29.02 невисокосного года не существуют: Date перенёс бы их на март.
  const check = new Date(Date.UTC(y, mo - 1, d))
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null
  return `${year}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
}

/** «15:25 - 16:40» в день визита → начало и конец по Бишкеку. */
export function parseVisitTime(
  date: string,
  value: string | undefined,
): { started: string | null; ended: string | null } {
  const m = value?.match(/(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/)
  if (!m) return { started: null, ended: null }
  const at = (day: string, h: string, min: string) => `${day}T${h.padStart(2, '0')}:${min}:00+06:00`
  const started = at(date, m[1]!, m[2]!)
  let ended = at(date, m[3]!, m[4]!)
  // Визит через полночь: конец — на следующий день.
  if (Date.parse(ended) < Date.parse(started)) {
    const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    ended = at(next, m[3]!, m[4]!)
  }
  return { started, ended }
}

/** Число гостей; не число — null. */
export function parseGuests(value: string | undefined): number | null {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isInteger(n) && n > 0 ? n : null
}
