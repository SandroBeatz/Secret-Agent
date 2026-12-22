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
export type CatalogError = 'in_use' | 'duplicate' | 'invalid' | 'forbidden' | 'network' | 'server'

interface DbError {
  code?: string
  message?: string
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

/** Всё для экрана справочников одним заходом. */
export async function loadCatalog(): Promise<
  { data: Catalog; error: null } | { data: null; error: CatalogError }
> {
  const db = getSupabase()
  const [cities, brands, locations, categories, people, questionnaires] = await Promise.all([
    db.from('cities').select('id, name'),
    db.from('brands').select('id, name, questionnaire_id, check_limit, visit_requirements'),
    db
      .from('locations')
      .select(
        'id, city_id, brand_id, address, curator_id, questionnaire_id, check_limit, manager_email, status',
      ),
    db.from('categories').select('id, code, name, description, is_active, questions(count)'),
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
      locations: (locations.data ?? []) as Location[],
      categories: (categories.data ?? [])
        .map(({ questions, ...rest }) => ({
          ...rest,
          questions: (questions as { count: number }[] | null)?.[0]?.count ?? 0,
        }))
        .sort((a, b) => a.code.localeCompare(b.code, 'ru')),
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
  locations: Omit<Location, 'id'>
  categories: Omit<Category, 'id' | 'questions'>
}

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
    update: (v: unknown) => { eq: (c: string, v: string) => PromiseLike<{ error: DbError | null }> }
  }
  const { error } = id ? await query.update(values).eq('id', id) : await query.insert(values)
  return error ? catalogError(error) : null
}

export async function deleteRecord(table: Table, id: string): Promise<CatalogError | null> {
  const { error } = await getSupabase().from(table).delete().eq('id', id)
  return error ? catalogError(error) : null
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
