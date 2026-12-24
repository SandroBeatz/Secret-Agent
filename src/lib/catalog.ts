import { logoPath, removeLogo, uploadLogo, type LogoChange } from './brandLogos'
import { getSupabase } from './supabase'

// Справочники (#10): города, бренды, локации, категории. Пишет только тот, у кого право
// catalog.manage (админ), это проверяет RLS. Удалить запись, на которую ссылаются другие
// (локацию с заданиями, бренд с локациями, категорию с вопросами), не даёт сама база.

export interface City {
  id: string
  name: string
}

export interface Brand {
  id: string
  name: string
  questionnaire_id: string | null
  check_limit: number
  visit_requirements: string[]
  /** Логотип для отчёта заведению (хранилище brand-logos); null — название текстом. */
  logo_path: string | null
}

export type LocationStatus = 'active' | 'paused'

export interface Location {
  id: string
  city_id: string
  brand_id: string
  address: string
  curator_id: string | null
  questionnaire_id: string | null
  /** null — лимит берётся с бренда. */
  check_limit: number | null
  manager_email: string | null
  status: LocationStatus
  /** Сколько заданий на локации: с ними город и бренд не меняются. */
  tasks: number
}

export interface Category {
  id: string
  code: string
  name: string
  description: string | null
  is_active: boolean
  questions: number
}

export interface Person {
  id: string
  full_name: string
  role: 'curator' | 'agent'
  city_id: string | null
  status: 'active' | 'deactivated'
}

export interface Questionnaire {
  id: string
  name: string
}

export interface Catalog {
  cities: City[]
  brands: Brand[]
  locations: Location[]
  categories: Category[]
  people: Person[]
  questionnaires: Questionnaire[]
}

/** Ошибка записи. Текст для каждой — в ru.ts, `catalog.errors`. */
export type CatalogError =
  'in_use' | 'duplicate' | 'invalid' | 'forbidden' | 'not_found' | 'network' | 'server'

export interface DbError {
  code?: string
  message?: string
  hint?: string | null
}

export function catalogError(error: DbError): CatalogError {
  switch (error.code) {
    case '23503':
      return 'in_use'
    case '23505':
      return 'duplicate'
    case '23514':
    case '23502':
    case '22P02':
      return 'invalid'
    case '42501':
      return 'forbidden'
  }
  // Ответа от базы нет совсем: сеть пропала.
  if (!error.code && /fetch|network/i.test(error.message ?? '')) return 'network'
  return 'server'
}

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, 'ru')

/** Число из встроенного подсчёта PostgREST: [{ count: 3 }]. */
const count = (value: unknown) => (value as { count: number }[] | null)?.[0]?.count ?? 0

/** Всё для экрана справочников одним заходом. */
export async function loadCatalog(): Promise<
  { data: Catalog; error: null } | { data: null; error: CatalogError }
> {
  const db = getSupabase()
  const [cities, brands, locations, categories, people, questionnaires] = await Promise.all([
    db.from('cities').select('id, name'),
    db
      .from('brands')
      .select('id, name, questionnaire_id, check_limit, visit_requirements, logo_path'),
    db
      .from('locations')
      .select(
        'id, city_id, brand_id, address, curator_id, questionnaire_id, check_limit, manager_email, status, assignments(count)',
      ),
    // Категории в порядке заведения: СО, СБ, СУ, СВ, как в опроснике.
    db
      .from('categories')
      .select('id, code, name, description, is_active, questions(count)')
      .order('created_at'),
    db
      .from('profiles')
      .select('id, full_name, role, city_id, status')
      .in('role', ['curator', 'agent']),
    db.from('questionnaires').select('id, name'),
  ])
  const failed = [cities, brands, locations, categories, people, questionnaires].find(
    (r) => r.error,
  )
  if (failed?.error) return { data: null, error: catalogError(failed.error) }
  return {
    data: {
      cities: [...(cities.data ?? [])].sort(byName),
      brands: [...(brands.data ?? [])].sort(byName),
      locations: (locations.data ?? []).map(({ assignments, ...rest }) => ({
        ...(rest as Omit<Location, 'tasks'>),
        tasks: count(assignments),
      })),
      categories: (categories.data ?? []).map(({ questions, ...rest }) => ({
        ...rest,
        questions: count(questions),
      })),
      people: (people.data ?? []) as Person[],
      questionnaires: [...(questionnaires.data ?? [])].sort(byName),
    },
    error: null,
  }
}

type Table = 'cities' | 'brands' | 'locations' | 'categories'

type Draft = {
  cities: Omit<City, 'id'>
  brands: Omit<Brand, 'id'>
  locations: Omit<Location, 'id' | 'tasks'>
  categories: Omit<Category, 'id' | 'questions'>
}

type Rows = PromiseLike<{ data: unknown[] | null; error: DbError | null }>

/** Создать запись (id нет) или сохранить изменения. */
export async function saveRecord<T extends Table>(
  table: T,
  id: string | null,
  values: Draft[T],
): Promise<CatalogError | null> {
  const db = getSupabase()
  // Типы supabase-js не сводят объединение таблиц к одной: значения уже проверены типом Draft.
  const query = db.from(table) as unknown as {
    insert: (v: unknown) => PromiseLike<{ error: DbError | null }>
    update: (v: unknown) => { eq: (c: string, v: string) => { select: (c: string) => Rows } }
  }
  if (!id) {
    const { error } = await query.insert(values)
    return error ? catalogError(error) : null
  }
  return changed(await query.update(values).eq('id', id).select('id'))
}

export async function deleteRecord(table: Table, id: string): Promise<CatalogError | null> {
  return changed(await getSupabase().from(table).delete().eq('id', id).select('id'))
}

/**
 * Бренд вместе с логотипом. Новый файл сначала загружается (у нового бренда id задаём сами,
 * чтобы папка файла совпала с брендом), потом сохраняется запись, а старый файл удаляется.
 * Запись не сохранилась — только что загруженный файл тоже удаляется.
 */
export async function saveBrand(
  record: Pick<Brand, 'id' | 'logo_path'> | null,
  values: Omit<Brand, 'id' | 'logo_path'>,
  logo: LogoChange,
): Promise<CatalogError | null> {
  const id = record?.id ?? crypto.randomUUID()
  const old = record?.logo_path ?? null
  let path = old
  if (logo.kind === 'remove') path = null
  if (logo.kind === 'replace') {
    path = logoPath(id, logo.file.ext)
    const failed = await uploadLogo(path, logo.file)
    if (failed) return failed
  }
  // Логотип не трогали — путь не пишем: в открытом справочнике он мог устареть.
  const update = (logo.kind === 'keep' ? values : { ...values, logo_path: path }) as Draft['brands']
  const error = record
    ? await saveRecord('brands', id, update)
    : await saveRecord('brands', null, { id, ...values, logo_path: path } as Draft['brands'])
  if (error) {
    if (logo.kind === 'replace' && path) await removeLogo(path)
    return error
  }
  if (old && old !== path) await removeLogo(old)
  return null
}

/** Удалить бренд, а за ним и файл логотипа. */
export async function deleteBrand(record: Pick<Brand, 'id' | 'logo_path'>) {
  const error = await deleteRecord('brands', record.id)
  if (!error && record.logo_path) await removeLogo(record.logo_path)
  return error
}

/** Правка без единой изменённой строки: запись уже удалили или RLS её не пустила. */
function changed({ data, error }: { data: unknown[] | null; error: DbError | null }) {
  if (error) return catalogError(error)
  return data?.length ? null : 'not_found'
}

/** Простая проверка адреса почты управляющего: на него уйдёт отчёт заведению. */
export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

/** Требования к визиту: по одному на строку, пустые строки не в счёт. */
export function parseRequirements(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

/** Активные кураторы города. Если он один, локация достаётся ему (SPEC, раздел 2). */
export function curatorsOf(catalog: Pick<Catalog, 'people'>, cityId: string) {
  return catalog.people.filter(
    (p) => p.role === 'curator' && p.status === 'active' && p.city_id === cityId,
  )
}
