// Загрузка архивного отчёта из разобранной анкеты (#36). Запуск (Node 23+, без сборки):
//
//   SUPABASE_URL=… SUPABASE_KEY=<публичный ключ> ADMIN_EMAIL=… ADMIN_PASSWORD=… \
//   node scripts/excel/import_archive.ts <разбор.json> <id локации> [--version <id>] [--dry-run]
//
// Вход под админом: права проверяет база (archive_import). Опросник — опубликованная версия
// опросника локации (или бренда), по умолчанию последняя. Балл считает src/lib/scoring.ts,
// как сервер при отправке, и сверяет с итогом из файла. Если что-то непонятно, отчёт
// не загружается, а список для ручной проверки печатается. Имя и телефон агента из шапки
// не переносятся: архивный отчёт — без агента.
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { scoreReport } from '../../src/lib/scoring.ts'
import {
  matchForm,
  parseDate,
  parseGuests,
  parseVisitTime,
  type Form,
  type VersionQuestion,
} from '../../src/lib/archiveImport.ts'

const args = process.argv.slice(2)
const [file, locationId] = args
const dry = args.includes('--dry-run')
const versionArg = args.includes('--version') ? args[args.indexOf('--version') + 1] : undefined
if (!file || !locationId) {
  console.error(
    'node scripts/excel/import_archive.ts <разбор.json> <id локации> [--version <id>] [--dry-run]',
  )
  process.exit(2)
}

const env = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`Не задана переменная ${name}`)
  return value
}

const db = createClient(env('SUPABASE_URL'), env('SUPABASE_KEY'), {
  auth: { persistSession: false },
})
const must = <T>({ data, error }: { data: T; error: unknown }): T => {
  if (error) throw new Error(JSON.stringify(error))
  return data
}

must(
  await db.auth.signInWithPassword({ email: env('ADMIN_EMAIL'), password: env('ADMIN_PASSWORD') }),
)
const form = JSON.parse(readFileSync(file, 'utf8')) as Form

const location = must(
  await db
    .from('locations')
    .select('id, questionnaire_id, brands(questionnaire_id)')
    .eq('id', locationId)
    .single(),
) as unknown as { questionnaire_id: string | null; brands: { questionnaire_id: string | null } }
const questionnaire = location.questionnaire_id ?? location.brands.questionnaire_id
const versions = must(
  await db
    .from('questionnaire_versions')
    .select('id, number')
    .eq('questionnaire_id', questionnaire ?? '')
    .eq('status', 'published')
    .order('number', { ascending: false }),
) as { id: string }[]
const version = versionArg ?? versions[0]?.id
if (!version) throw new Error('У локации нет опубликованного опросника')

const rows = must(
  await db
    .from('questions')
    .select(
      'id, text, section_id, category_id, not_applicable, show_if_question_id, show_if_option_ids, sections(title), categories(code), question_options(id, points)',
    )
    .eq('version_id', version)
    .order('position'),
) as unknown as {
  id: string
  text: string
  section_id: string
  category_id: string
  not_applicable: 'forbidden' | 'max' | 'exclude'
  show_if_question_id: string | null
  show_if_option_ids: string[] | null
  sections: { title: string }
  categories: { code: string }
  question_options: { id: string; points: number }[]
}[]

const questions: VersionQuestion[] = rows.map((q) => ({
  id: q.id,
  text: q.text,
  section: q.sections.title,
  category: q.categories.code,
  options: q.question_options,
}))
const match = matchForm(form, questions)
const score = scoreReport(
  rows.map((q) => ({
    id: q.id,
    sectionId: q.section_id,
    categoryId: q.category_id,
    notApplicable: q.not_applicable,
    options: q.question_options,
    showIf: q.show_if_option_ids
      ? { questionId: q.show_if_question_id ?? '', optionIds: q.show_if_option_ids }
      : undefined,
  })),
  match.scoreAnswers,
)
const review = [...match.review]
if (form.totals.file_total !== null && form.totals.file_total !== score.total.points) {
  review.push(`Итог в файле ${form.totals.file_total}, по ответам ${score.total.points}`)
}
const date = parseDate(form.header.date)
if (!date) review.push('Не разобрана дата визита')

console.log(
  `Ответов: ${match.answers.length} из ${questions.length}, балл ${score.total.points} из ${score.total.max}`,
)
if (review.length > 0) {
  console.log('Проверить руками, отчёт не загружен:')
  for (const line of review) console.log(`- ${line}`)
  process.exit(1)
}
if (dry) {
  console.log('Проверка без загрузки: всё сходится')
  process.exit(0)
}

const time = parseVisitTime(date!, form.header.visit_time)
const report = must(
  await db.rpc('archive_import', {
    location: locationId,
    version,
    visited_on: date!,
    started_at: time.started,
    ended_at: time.ended,
    guests: parseGuests(form.header.guests),
    waiter: form.header.waiter_name ?? null,
    answers: match.answers,
    points: score.total.points,
    maximum: score.total.max,
    details: { byCategory: score.byCategory, bySection: score.bySection },
  }),
)
console.log(`Загружен архивный отчёт ${String(report)}`)
