import type { DbError } from './catalog'
import type { Json } from './database.types'
import { questionMax, versionMaximums, type ScoreQuestion } from './scoring'
import { getSupabase } from './supabase'
import { toTimer, type QuestionTimer } from './timeMarks'

/** Опросники (#13): список, версии, копия, черновик новой версии, назначение брендам. */

export type VersionStatus = 'draft' | 'published'
export type NotApplicable = 'forbidden' | 'max' | 'exclude'
export type PhotoRule = 'none' | 'low_score' | 'required'

export interface Version {
  id: string
  questionnaire_id: string
  number: number
  status: VersionStatus
  published_at: string | null
}

export interface BrandRef {
  id: string
  name: string
  questionnaire_id: string | null
  next_questionnaire_id: string | null
}

export interface VersionStats {
  sections: number
  questions: number
  max: number
}

export interface QuestionnaireSummary {
  id: string
  name: string
  /** Название опросника, с которого сделана копия. */
  copiedFrom: string | null
  /** Последняя опубликованная версия. */
  published: Version | null
  /** С какого дня действует опубликованная версия. */
  effectiveFrom: Date | null
  draft: Version | null
  /** Бренды, которые сейчас заполняют этот опросник. */
  brands: string[]
  /** Бренды, которые перейдут на него после первой публикации. */
  pendingBrands: string[]
  /** Опубликованной версии, а если её нет — черновика. */
  stats: VersionStats
}

export type QuestionnaireError =
  'forbidden' | 'not_found' | 'name_required' | 'published' | 'invalid' | 'network' | 'server'

export function questionnaireError(error: DbError): QuestionnaireError {
  if (error.code === '23514' && error.hint === 'name_required') return 'name_required'
  // Версию уже опубликовали (в другой вкладке): черновика больше нет.
  if (error.code === '23514' && error.hint === 'published') return 'published'
  // Проверка публикации в базе: интерфейс проверяет то же, сюда попадёт только гонка.
  if (error.code === '23514' && error.hint) return 'invalid'
  if (error.code === '42501') return 'forbidden'
  // 22P02 — в адресе не uuid: для человека это тот же «не найден».
  if (error.code === 'P0002' || error.code === 'PGRST116' || error.code === '22P02')
    return 'not_found'
  if (!error.code && /fetch|network|load failed/i.test(error.message ?? '')) return 'network'
  return 'server'
}

type Result<T> = { data: T; error: null } | { data: null; error: QuestionnaireError }

/** Адрес просмотра опросника; version — id версии, которую открыть. */
export const questionnairePath = (id: string, version?: string) =>
  `/admin/questionnaires/${id}${version ? `?v=${version}` : ''}`

const BISHKEK_OFFSET = 6 * 60 * 60 * 1000

/**
 * Начало периода, следующего за моментом публикации (периоды — половины месяца по Бишкеку).
 * Задание берёт версию, опубликованную до начала своего периода.
 */
export function nextPeriodStart(moment: string | Date): Date {
  // В UTC-полях сдвинутой даты — календарь Бишкека (UTC+6, без перехода на летнее время).
  const local = new Date(new Date(moment).getTime() + BISHKEK_OFFSET)
  const year = local.getUTCFullYear()
  const month = local.getUTCMonth()
  const start = local.getUTCDate() < 16 ? Date.UTC(year, month, 16) : Date.UTC(year, month + 1, 1)
  return new Date(start - BISHKEK_OFFSET)
}

/**
 * С какого дня действует версия. Первая опубликованная — сразу: заданиям без более ранней
 * версии достаётся она. Следующие — с начала следующего периода.
 */
export function effectiveFrom(version: Version, first: boolean): Date | null {
  if (!version.published_at) return null
  return first ? new Date(version.published_at) : nextPeriodStart(version.published_at)
}

interface QuestionRow {
  id: string
  version_id: string
  section_id: string
  category_id: string
  not_applicable: NotApplicable
  show_if_question_id: string | null
  show_if_option_ids: string[] | null
  question_options: { id: string; points: number }[]
}

export function toScoreQuestion(row: Omit<QuestionRow, 'version_id'>): ScoreQuestion {
  return {
    id: row.id,
    sectionId: row.section_id,
    categoryId: row.category_id,
    notApplicable: row.not_applicable,
    options: row.question_options,
    // Вопрос условия null при списке вариантов — условие на удалённый вопрос: вопрос скрыт.
    showIf: row.show_if_option_ids
      ? { questionId: row.show_if_question_id ?? '', optionIds: row.show_if_option_ids }
      : undefined,
  }
}

/** Все опросники с версиями, брендами и числами для карточек. */
export async function loadQuestionnaires(): Promise<
  Result<{ list: QuestionnaireSummary[]; brands: BrandRef[] }>
> {
  const db = getSupabase()
  const [questionnaires, versions, brands] = await Promise.all([
    db.from('questionnaires').select('id, name, copied_from_id, created_at').order('created_at'),
    db.from('questionnaire_versions').select('id, questionnaire_id, number, status, published_at'),
    db.from('brands').select('id, name, questionnaire_id, next_questionnaire_id').order('name'),
  ])
  const failed = questionnaires.error ?? versions.error ?? brands.error
  if (failed) return { data: null, error: questionnaireError(failed) }

  const all = (versions.data ?? []) as Version[]
  const byQuestionnaire = new Map<string, Version[]>()
  for (const v of all) {
    byQuestionnaire.set(v.questionnaire_id, [...(byQuestionnaire.get(v.questionnaire_id) ?? []), v])
  }
  const shown = new Map<string, Version>()
  for (const [id, list] of byQuestionnaire) {
    const published = list.filter((v) => v.status === 'published')
    const pick = published.length
      ? published.reduce((a, b) => (b.number > a.number ? b : a))
      : list.find((v) => v.status === 'draft')
    if (pick) shown.set(id, pick)
  }

  const ids = [...shown.values()].map((v) => v.id)
  const [sections, questions] = ids.length
    ? await Promise.all([
        db.from('sections').select('id, version_id').in('version_id', ids),
        db
          .from('questions')
          .select(
            'id, version_id, section_id, category_id, not_applicable, show_if_question_id, show_if_option_ids, question_options(id, points)',
          )
          .in('version_id', ids),
      ])
    : [
        { data: [], error: null },
        { data: [], error: null },
      ]
  const contentFailed = sections.error ?? questions.error
  if (contentFailed) return { data: null, error: questionnaireError(contentFailed) }

  const names = new Map((questionnaires.data ?? []).map((q) => [q.id, q.name]))
  const brandList = (brands.data ?? []) as BrandRef[]
  const list = (questionnaires.data ?? []).map((q): QuestionnaireSummary => {
    const versionsOf = byQuestionnaire.get(q.id) ?? []
    const publishedList = versionsOf.filter((v) => v.status === 'published')
    const published = publishedList.length
      ? publishedList.reduce((a, b) => (b.number > a.number ? b : a))
      : null
    const version = shown.get(q.id)
    const rows = ((questions.data ?? []) as QuestionRow[]).filter(
      (row) => row.version_id === version?.id,
    )
    return {
      id: q.id,
      name: q.name,
      copiedFrom: q.copied_from_id ? (names.get(q.copied_from_id) ?? null) : null,
      published,
      effectiveFrom: published ? effectiveFrom(published, publishedList.length === 1) : null,
      draft: versionsOf.find((v) => v.status === 'draft') ?? null,
      brands: brandList.filter((b) => b.questionnaire_id === q.id).map((b) => b.name),
      pendingBrands: brandList.filter((b) => b.next_questionnaire_id === q.id).map((b) => b.name),
      stats: {
        sections: (sections.data ?? []).filter((s) => s.version_id === version?.id).length,
        questions: rows.length,
        max: versionMaximums(rows.map(toScoreQuestion)).total,
      },
    }
  })
  return { data: { list, brands: brandList }, error: null }
}

export interface FullOption {
  id: string
  points: number
  label: string
  position: number
}

export interface FullQuestion {
  id: string
  section_id: string
  category_id: string
  text: string
  hints: string[]
  not_applicable: NotApplicable
  photo: PhotoRule
  note_required_below: number | null
  show_if_question_id: string | null
  show_if_option_ids: string[] | null
  position: number
  question_options: FullOption[]
  /** Вопрос на время: пара отметок и баллы по минутам (#43). В старом кеше поля нет. */
  timer?: QuestionTimer | null
}

export interface FullSection {
  id: string
  title: string
  position: number
  questions: FullQuestion[]
}

export interface CategoryRef {
  id: string
  code: string
  name: string
  /** Неактивную категорию не предлагают новым вопросам. */
  is_active?: boolean
}

export interface QuestionnaireDetail {
  id: string
  name: string
  versions: Version[]
  brands: string[]
  pendingBrands: string[]
  categories: CategoryRef[]
}

/** Опросник для просмотра: все версии, бренды и категории. */
export async function loadQuestionnaire(id: string): Promise<Result<QuestionnaireDetail>> {
  const db = getSupabase()
  const [questionnaire, versions, brands, categories] = await Promise.all([
    db.from('questionnaires').select('id, name').eq('id', id).maybeSingle(),
    db
      .from('questionnaire_versions')
      .select('id, questionnaire_id, number, status, published_at')
      .eq('questionnaire_id', id)
      .order('number', { ascending: false }),
    db.from('brands').select('name, questionnaire_id, next_questionnaire_id').order('name'),
    db.from('categories').select('id, code, name, is_active').order('code'),
  ])
  const failed = questionnaire.error ?? versions.error ?? brands.error ?? categories.error
  if (failed) return { data: null, error: questionnaireError(failed) }
  if (!questionnaire.data) return { data: null, error: 'not_found' }
  return {
    data: {
      ...questionnaire.data,
      versions: (versions.data ?? []) as Version[],
      brands: (brands.data ?? []).filter((b) => b.questionnaire_id === id).map((b) => b.name),
      pendingBrands: (brands.data ?? [])
        .filter((b) => b.next_questionnaire_id === id)
        .map((b) => b.name),
      categories: categories.data ?? [],
    },
    error: null,
  }
}

/** Содержимое версии: разделы по порядку, в них вопросы с вариантами. */
export async function loadVersionContent(versionId: string): Promise<Result<FullSection[]>> {
  const db = getSupabase()
  const [sections, questions] = await Promise.all([
    db.from('sections').select('id, title, position').eq('version_id', versionId).order('position'),
    db
      .from('questions')
      .select(
        'id, section_id, category_id, text, hints, not_applicable, photo, note_required_below, show_if_question_id, show_if_option_ids, position, timer, question_options(id, points, label, position)',
      )
      .eq('version_id', versionId)
      .order('position'),
  ])
  const failed = sections.error ?? questions.error
  if (failed) return { data: null, error: questionnaireError(failed) }
  const rows = (questions.data ?? []) as (Omit<FullQuestion, 'timer'> & { timer?: unknown })[]
  return {
    data: (sections.data ?? []).map((s) => ({
      ...s,
      questions: rows
        .filter((q) => q.section_id === s.id)
        .map((q) => ({
          ...q,
          timer: toTimer(q.timer),
          question_options: [...q.question_options].sort((a, b) => a.position - b.position),
        })),
    })),
    error: null,
  }
}

/** Максимум вопроса для подписи «до N баллов». */
export const maxOf = (question: Pick<FullQuestion, 'question_options'>) =>
  questionMax({ options: question.question_options })

/** Новый опросник: пустой или копия версии. Возвращает id. */
export async function createQuestionnaire(input: {
  name: string
  sourceVersion?: string
  brandIds: string[]
}): Promise<Result<string>> {
  const { data, error } = await getSupabase().rpc('create_questionnaire', {
    name: input.name,
    source_version: input.sourceVersion,
    brand_ids: input.brandIds,
  })
  return error ? { data: null, error: questionnaireError(error) } : { data, error: null }
}

/** Открыть опросник на правку: черновик есть — он, нет — новая версия. Возвращает id черновика. */
export async function editQuestionnaire(id: string): Promise<Result<string>> {
  const { data, error } = await getSupabase().rpc('edit_questionnaire', { questionnaire: id })
  return error ? { data: null, error: questionnaireError(error) } : { data, error: null }
}

export async function assignBrands(
  questionnaire: string,
  brandIds: string[],
): Promise<QuestionnaireError | null> {
  const { error } = await getSupabase().rpc('assign_questionnaire', {
    questionnaire,
    brand_ids: brandIds,
  })
  return error ? questionnaireError(error) : null
}

/** Сохранить черновик целиком (автосохранение конструктора). */
export async function saveVersionContent(
  versionId: string,
  content: Json,
): Promise<QuestionnaireError | null> {
  const { error } = await getSupabase().rpc('save_version_content', {
    version: versionId,
    content,
  })
  return error ? questionnaireError(error) : null
}

/** Опубликовать черновик. Проверки повторяет база. */
export async function publishVersion(versionId: string): Promise<QuestionnaireError | null> {
  const { error } = await getSupabase()
    .from('questionnaire_versions')
    .update({ status: 'published' })
    .eq('id', versionId)
  return error ? questionnaireError(error) : null
}

/** Удалить черновик со всем содержимым («Отменить» в конструкторе). */
export async function discardDraft(versionId: string): Promise<QuestionnaireError | null> {
  const { data, error } = await getSupabase()
    .from('questionnaire_versions')
    .delete()
    .eq('id', versionId)
    .eq('status', 'draft')
    .select('id')
  if (error) return questionnaireError(error)
  // Ничего не удалилось — черновик уже опубликовали.
  return data.length ? null : 'published'
}

/** Адрес конструктора опросника. */
export const builderPath = (id: string) => `/admin/questionnaires/${id}/edit`
