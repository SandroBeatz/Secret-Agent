import { formatPoints } from './format'
import type { FullSection, NotApplicable, PhotoRule } from './questionnaires'
import { questionMax, versionMaximums, type ScoreQuestion } from './scoring'
import type { QuestionTimer } from './timeMarks'

/** Черновик опросника в конструкторе: разделы по порядку, в них вопросы, в них варианты. */
export interface DraftOption {
  id: string
  points: number
  label: string
}

export interface DraftCondition {
  /** null — вопрос условия удалён: условие сломано, публиковать нельзя. */
  questionId: string | null
  optionIds: string[]
}

export interface DraftQuestion {
  id: string
  categoryId: string
  text: string
  /** Подсказки как в поле ввода: по одной на строке. */
  hints: string
  notApplicable: NotApplicable
  photo: PhotoRule
  /** Примечание обязательно, если выбран балл ниже этого. */
  noteBelow: number | null
  showIf: DraftCondition | null
  options: DraftOption[]
  /** Вопрос на время: пара отметок и баллы по минутам (#43). Нет поля — связи нет. */
  timer?: QuestionTimer | null
}

export interface DraftSection {
  id: string
  title: string
  questions: DraftQuestion[]
}

export type Draft = DraftSection[]

export const newId = () => crypto.randomUUID()

export function fromContent(sections: readonly FullSection[]): Draft {
  return sections.map((s) => ({
    id: s.id,
    title: s.title,
    questions: s.questions.map((q) => ({
      id: q.id,
      categoryId: q.category_id,
      text: q.text,
      hints: q.hints.join('\n'),
      notApplicable: q.not_applicable,
      photo: q.photo,
      noteBelow: q.note_required_below,
      showIf: q.show_if_option_ids
        ? { questionId: q.show_if_question_id, optionIds: q.show_if_option_ids }
        : null,
      options: q.question_options.map((o) => ({ id: o.id, points: o.points, label: o.label })),
      timer: q.timer ?? null,
    })),
  }))
}

/** Черновик в виде, который принимает save_version_content. */
export function toContent(draft: Draft) {
  const ids = new Set(allQuestions(draft).map((q) => q.id))
  return draft.map((s) => ({
    id: s.id,
    title: s.title,
    questions: s.questions.map((q) => ({
      id: q.id,
      category_id: q.categoryId,
      text: q.text,
      hints: q.hints
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      not_applicable: q.notApplicable,
      photo: q.photo,
      note_required_below: q.noteBelow,
      // Вопрос условия, которого больше нет, база сохранит как сломанное условие.
      show_if_question_id:
        q.showIf?.questionId && ids.has(q.showIf.questionId) ? q.showIf.questionId : null,
      show_if_option_ids: q.showIf ? q.showIf.optionIds : null,
      options: q.options.map((o) => ({ id: o.id, points: o.points, label: o.label })),
      timer: q.timer
        ? {
            from: q.timer.from,
            to: q.timer.to,
            steps: q.timer.steps.map((step) => ({
              max_minutes: step.max_minutes,
              points: step.points,
            })),
          }
        : null,
    })),
  }))
}

export const allQuestions = (draft: Draft) => draft.flatMap((s) => s.questions)

// ─── Пресеты шкал ────────────────────────────────────────────────────────────

export const PRESETS = {
  zeroToThree: [
    { points: 3, label: '' },
    { points: 2, label: '' },
    { points: 1, label: '' },
    { points: 0, label: '' },
  ],
  yesNo: [
    { points: 3, label: 'Да' },
    { points: 0, label: 'Нет' },
  ],
  threeToFive: [
    { points: 5, label: '' },
    { points: 4, label: '' },
    { points: 3, label: '' },
  ],
  byTime: [
    { points: 3, label: '15–20 мин' },
    { points: 2, label: '20–25 мин' },
    { points: 1, label: '25–30 мин' },
  ],
} as const

export type PresetKey = keyof typeof PRESETS

/** Пресет, которому соответствуют варианты вопроса, чтобы подсветить его кнопку. */
export function presetOf(options: readonly DraftOption[]): PresetKey | null {
  for (const key of Object.keys(PRESETS) as PresetKey[]) {
    const preset = PRESETS[key]
    if (
      preset.length === options.length &&
      preset.every((p, i) => p.points === options[i]!.points && p.label === options[i]!.label)
    ) {
      return key
    }
  }
  return null
}

// ─── Правка ──────────────────────────────────────────────────────────────────

export function newQuestion(categoryId: string): DraftQuestion {
  return {
    id: newId(),
    categoryId,
    text: '',
    hints: '',
    notApplicable: 'forbidden',
    photo: 'low_score',
    noteBelow: null,
    showIf: null,
    options: PRESETS.zeroToThree.map((p) => ({ ...p, id: newId() })),
    timer: null,
  }
}

/**
 * Связь с отметками по умолчанию: «Сел за стол» → «Принесли меню», по шагу на каждый
 * вариант, кроме наименьшего (он — «дольше всех»): до 5, 10, 15… минут.
 */
export function defaultTimer(options: readonly DraftOption[]): QuestionTimer {
  const points = [...new Set(options.map((o) => o.points))].sort((a, b) => b - a)
  return {
    from: 'seated',
    to: 'menu',
    steps: points.slice(0, -1).map((p, i) => ({ max_minutes: (i + 1) * 5, points: p })),
  }
}

export type DraftAction =
  | { type: 'addSection'; section: DraftSection }
  | { type: 'renameSection'; sectionId: string; title: string }
  | { type: 'removeSection'; sectionId: string }
  | { type: 'moveSection'; sectionId: string; to: number }
  | { type: 'addQuestion'; sectionId: string; question: DraftQuestion }
  | { type: 'updateQuestion'; questionId: string; patch: Partial<Omit<DraftQuestion, 'id'>> }
  | { type: 'removeQuestion'; questionId: string }
  | { type: 'moveQuestion'; questionId: string; sectionId: string; to: number }
  | { type: 'addOption'; questionId: string; option: DraftOption }
  | { type: 'updateOption'; questionId: string; optionId: string; patch: Partial<DraftOption> }
  | { type: 'removeOption'; questionId: string; optionId: string }
  | { type: 'moveOption'; questionId: string; optionId: string; to: number }
  | { type: 'applyPreset'; questionId: string; preset: PresetKey }

function move<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item!)
  return next
}

function mapQuestion(draft: Draft, id: string, change: (q: DraftQuestion) => DraftQuestion) {
  return draft.map((s) =>
    s.questions.some((q) => q.id === id)
      ? { ...s, questions: s.questions.map((q) => (q.id === id ? change(q) : q)) }
      : s,
  )
}

/**
 * Убирает из условий варианты, которых у вопроса-условия больше нет (удалили вариант,
 * сменили шкалу). Иначе условие осталось бы со скрытым удалённым вариантом, и снять
 * его на экране было бы нельзя. Условие на удалённый вопрос не трогаем: оно сломано.
 */
function pruneConditions(draft: Draft): Draft {
  const options = new Map(
    allQuestions(draft).map((q) => [q.id, new Set(q.options.map((o) => o.id))]),
  )
  let changed = false
  const next = draft.map((s) => {
    let touched = false
    const questions = s.questions.map((q) => {
      const target = q.showIf?.questionId ? options.get(q.showIf.questionId) : undefined
      if (!q.showIf || !target || q.showIf.optionIds.every((id) => target.has(id))) return q
      touched = true
      return {
        ...q,
        showIf: { ...q.showIf, optionIds: q.showIf.optionIds.filter((id) => target.has(id)) },
      }
    })
    if (!touched) return s
    changed = true
    return { ...s, questions }
  })
  return changed ? next : draft
}

export function draftReducer(draft: Draft, action: DraftAction): Draft {
  const next = reduce(draft, action)
  return action.type === 'removeOption' ||
    action.type === 'applyPreset' ||
    (action.type === 'updateQuestion' && action.patch.options)
    ? pruneConditions(next)
    : next
}

function reduce(draft: Draft, action: DraftAction): Draft {
  switch (action.type) {
    case 'addSection':
      return [...draft, action.section]
    case 'renameSection':
      return draft.map((s) => (s.id === action.sectionId ? { ...s, title: action.title } : s))
    case 'removeSection':
      // Условия на вопросы удалённого раздела остаются сломанными: их покажет проверка.
      return draft.filter((s) => s.id !== action.sectionId)
    case 'moveSection': {
      const from = draft.findIndex((s) => s.id === action.sectionId)
      return from < 0 ? draft : move(draft, from, action.to)
    }
    case 'addQuestion':
      return draft.map((s) =>
        s.id === action.sectionId ? { ...s, questions: [...s.questions, action.question] } : s,
      )
    case 'updateQuestion':
      return mapQuestion(draft, action.questionId, (q) => ({ ...q, ...action.patch }))
    case 'removeQuestion':
      return draft.map((s) => ({
        ...s,
        questions: s.questions.filter((q) => q.id !== action.questionId),
      }))
    case 'moveQuestion': {
      const question = allQuestions(draft).find((q) => q.id === action.questionId)
      if (!question || !draft.some((s) => s.id === action.sectionId)) return draft
      const without = draft.map((s) => ({
        ...s,
        questions: s.questions.filter((q) => q.id !== action.questionId),
      }))
      return without.map((s) => {
        if (s.id !== action.sectionId) return s
        const questions = [...s.questions]
        questions.splice(Math.max(0, Math.min(action.to, questions.length)), 0, question)
        return { ...s, questions }
      })
    }
    case 'addOption':
      return mapQuestion(draft, action.questionId, (q) => ({
        ...q,
        options: [...q.options, action.option],
      }))
    case 'updateOption':
      return mapQuestion(draft, action.questionId, (q) => ({
        ...q,
        options: q.options.map((o) => (o.id === action.optionId ? { ...o, ...action.patch } : o)),
      }))
    case 'removeOption':
      return mapQuestion(draft, action.questionId, (q) => ({
        ...q,
        options: q.options.filter((o) => o.id !== action.optionId),
      }))
    case 'moveOption':
      return mapQuestion(draft, action.questionId, (q) => {
        const from = q.options.findIndex((o) => o.id === action.optionId)
        return from < 0 ? q : { ...q, options: move(q.options, from, action.to) }
      })
    case 'applyPreset':
      return mapQuestion(draft, action.questionId, (q) => ({
        ...q,
        options: PRESETS[action.preset].map((p) => ({ ...p, id: newId() })),
      }))
  }
}

// ─── Подсчёт ─────────────────────────────────────────────────────────────────

/** Вопросы черновика для scoring.ts. Сломанное условие скрывает вопрос, как в отчёте. */
export function toScoreQuestions(draft: Draft): ScoreQuestion[] {
  return draft.flatMap((s) =>
    s.questions.map((q) => ({
      id: q.id,
      sectionId: s.id,
      categoryId: q.categoryId,
      notApplicable: q.notApplicable,
      options: q.options,
      showIf: q.showIf
        ? { questionId: q.showIf.questionId ?? '', optionIds: q.showIf.optionIds }
        : undefined,
    })),
  )
}

/** Максимумы версии: общий, по категориям и по разделам (условные вопросы не входят). */
export function draftMaximums(draft: Draft) {
  const questions = toScoreQuestions(draft)
  const { total, byCategory } = versionMaximums(questions)
  const bySection: Record<string, number> = {}
  for (const s of draft) {
    bySection[s.id] = s.questions.reduce((sum, q) => sum + (q.showIf ? 0 : questionMax(q)), 0)
  }
  return { total, byCategory, bySection }
}

/** Категории, где есть вопросы, но все они — штрафы (максимум 0): процента у них не будет. */
export function penaltyOnlyCategories(draft: Draft): string[] {
  const seen = new Map<string, boolean>()
  for (const q of allQuestions(draft)) {
    if (q.options.length === 0) continue
    seen.set(q.categoryId, (seen.get(q.categoryId) ?? false) || questionMax(q) > 0)
  }
  return [...seen].filter(([, positive]) => !positive).map(([id]) => id)
}

/** Короткая сводка шкалы для свёрнутого вопроса: «0–3» или «Да 5 / Нет 0». */
export function scaleSummary(options: readonly DraftOption[]): string {
  if (options.length === 0) return ''
  if (options.every((o) => !o.label.trim())) {
    const points = options.map((o) => o.points)
    return `${formatPoints(Math.min(...points))}–${formatPoints(Math.max(...points))}`
  }
  return options.map((o) => `${o.label.trim() || '·'} ${formatPoints(o.points)}`).join(' / ')
}

// ─── Проверка перед публикацией ──────────────────────────────────────────────

export type ProblemKind =
  | 'no_questions'
  | 'section_title'
  | 'section_empty'
  | 'question_text'
  | 'no_options'
  | 'condition_broken'
  | 'condition_empty'
  | 'condition_cycle'
  | 'timer_marks'
  | 'timer_steps'
  | 'timer_points'

export interface Problem {
  kind: ProblemKind
  sectionId?: string
  questionId?: string
}

/** Причины, по которым версию нельзя опубликовать. Пустой список — можно. */
export function validateDraft(draft: Draft): Problem[] {
  const problems: Problem[] = []
  const questions = new Map(draft.flatMap((s) => s.questions.map((q) => [q.id, q] as const)))
  if (questions.size === 0) problems.push({ kind: 'no_questions' })
  for (const s of draft) {
    if (!s.title.trim()) problems.push({ kind: 'section_title', sectionId: s.id })
    if (s.questions.length === 0) problems.push({ kind: 'section_empty', sectionId: s.id })
    for (const q of s.questions) {
      const at = { sectionId: s.id, questionId: q.id }
      if (!q.text.trim()) problems.push({ kind: 'question_text', ...at })
      if (q.options.length === 0) problems.push({ kind: 'no_options', ...at })
      if (q.showIf) {
        const target = q.showIf.questionId ? questions.get(q.showIf.questionId) : undefined
        const options = new Set(target?.options.map((o) => o.id))
        if (target && target.id !== q.id && q.showIf.optionIds.length === 0) {
          problems.push({ kind: 'condition_empty', ...at })
        } else if (
          !target ||
          target.id === q.id ||
          q.showIf.optionIds.some((id) => !options.has(id))
        ) {
          problems.push({ kind: 'condition_broken', ...at })
        } else if (inCycle(questions, q.id)) {
          problems.push({ kind: 'condition_cycle', ...at })
        }
      }
      if (q.timer) problems.push(...timerProblems(q).map((kind) => ({ kind, ...at })))
    }
  }
  return problems
}

/**
 * Вопрос на время: разные отметки «от» и «до», хотя бы один шаг, минуты — целые и строго
 * по возрастанию, балл каждого шага есть среди вариантов вопроса.
 */
export function timerProblems(q: Pick<DraftQuestion, 'timer' | 'options'>): ProblemKind[] {
  const timer = q.timer
  if (!timer) return []
  const problems: ProblemKind[] = []
  if (timer.from === timer.to) problems.push('timer_marks')
  const steps = timer.steps
  if (
    steps.length === 0 ||
    steps.some(
      (s, i) =>
        !Number.isInteger(s.max_minutes) ||
        s.max_minutes < 0 ||
        (i > 0 && s.max_minutes <= steps[i - 1]!.max_minutes),
    )
  )
    problems.push('timer_steps')
  const points = new Set(q.options.map((o) => o.points))
  if (steps.some((s) => !points.has(s.points))) problems.push('timer_points')
  return problems
}

function inCycle(questions: ReadonlyMap<string, DraftQuestion>, start: string): boolean {
  const seen = new Set<string>()
  let current = questions.get(start)?.showIf?.questionId
  while (current) {
    if (current === start) return true
    if (seen.has(current)) return false
    seen.add(current)
    current = questions.get(current)?.showIf?.questionId ?? null
  }
  return false
}

/** Вопросы, от которых можно сделать зависимым этот: все, кроме него самого. */
export function conditionTargets(draft: Draft, questionId: string) {
  // Номера сквозные, как в строках вопросов и в списке проблем.
  return draft
    .flatMap((s) => s.questions.map((question) => ({ question, section: s })))
    .map((x, i) => ({ ...x, number: i + 1 }))
    .filter(({ question }) => question.id !== questionId)
}
