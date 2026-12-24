import { FunctionsHttpError } from '@supabase/supabase-js'
import type { AssignmentStatus } from './assignments'
import { getSupabase } from './supabase'

/** Агент в списке команды (#11): из функции базы team_agents. */
export interface TeamAgent {
  id: string
  full_name: string
  phone: string
  city_id: string
  curator_id: string
  status: 'active' | 'deactivated'
  /** Вошёл хоть раз по ссылке. Нет — «Приглашён». */
  joined: boolean
  /** До какого времени действует непогашенная ссылка; null — действующей нет. */
  invite_expires_at: string | null
  /** Текущее задание: «Нават · Ахунбаева, 129». */
  task_label: string | null
  task_status: AssignmentStatus | null
  visits: number
  /** Статистика из analytics_agents (#34); нет — не загрузилась, список всё равно виден. */
  stat?: AgentStat
}

/** Статистика агента (#34). Метку видят только админ и куратор: агенту функция отказывает. */
export interface AgentStat {
  overdue: number
  declined: number
  submitted: number
  returned: number
  /** Средний процент принятых отчётов; null — принятых нет. */
  percent: number | null
  /** Отчёты, которые сравнивались с другими агентами в тех же локациях. */
  compared: number
  /** На сколько пунктов агент ставит выше (+) или ниже (−) других. */
  bias: number | null
  label: 'generous' | 'strict' | null
}

export interface TeamCurator {
  id: string
  full_name: string
  email: string
  city_id: string
  status: 'active' | 'deactivated'
  joined: boolean
  agents: number
  /** Открытые задания куратора: с ними, как и с агентами, нужен преемник. */
  open_tasks: number
}

export interface City {
  id: string
  name: string
}

/** Ошибка экрана команды. Тексты — в ru.ts, `team.errors`. */
export type TeamError =
  | 'forbidden'
  | 'not_found'
  | 'agent_busy'
  | 'successor_required'
  | 'successor_invalid'
  | 'already_deactivated'
  | 'name_required'
  | 'email_invalid'
  | 'email_taken'
  | 'city_required'
  | 'curator_deactivated'
  | 'manager_deactivated'
  | 'city_admin_deactivated'
  | 'locations_required'
  | 'link_failed'
  | 'curator_inactive'
  | 'use_deactivate_curator'
  | 'network'
  | 'server'

interface DbError {
  code?: string
  hint?: string | null
  message?: string
}

const HINTS: TeamError[] = [
  'agent_busy',
  'curator_inactive',
  'use_deactivate_curator',
  'successor_required',
  'successor_invalid',
  'already_deactivated',
]

export function teamError(error: DbError): TeamError {
  if (error.code === '23514' && HINTS.includes(error.hint as TeamError)) {
    return error.hint as TeamError
  }
  if (error.code === '42501') return 'forbidden'
  if (error.code === 'P0002') return 'not_found'
  if (!error.code && /fetch|network|load failed/i.test(error.message ?? '')) return 'network'
  return 'server'
}

type Result<T> = { data: T; error: null } | { data: null; error: TeamError }

/** Агенты: админу — все, куратору — свои. Плюс города для подписей и фильтра. */
export async function loadAgents(): Promise<Result<{ agents: TeamAgent[]; cities: City[] }>> {
  const db = getSupabase()
  const [agents, cities, stats] = await Promise.all([
    db.rpc('team_agents'),
    db.from('cities').select('id, name').order('name'),
    // Статистика не мешает списку: при сбое агенты показываются без неё.
    Promise.resolve(db.rpc('analytics_agents')).catch(() => ({ data: null, error: true })),
  ])
  const failed = agents.error ?? cities.error
  if (failed) return { data: null, error: teamError(failed) }
  const byId = new Map(
    (stats.error ? [] : ((stats.data ?? []) as (AgentStat & { agent_id: string })[])).map((s) => [
      s.agent_id,
      s,
    ]),
  )
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))
  return {
    data: {
      agents: ((agents.data ?? []) as TeamAgent[]).map((a) => {
        const s = byId.get(a.id)
        return s
          ? {
              ...a,
              stat: {
                overdue: s.overdue,
                declined: s.declined,
                submitted: s.submitted,
                returned: s.returned,
                percent: num(s.percent),
                compared: s.compared,
                bias: num(s.bias),
                label: s.label,
              },
            }
          : a
      }),
      cities: cities.data ?? [],
    },
    error: null,
  }
}

/** Кураторы (только админу). */
export async function loadCurators(): Promise<Result<TeamCurator[]>> {
  const { data, error } = await getSupabase().rpc('team_curators')
  if (error) return { data: null, error: teamError(error) }
  return { data: (data ?? []) as TeamCurator[], error: null }
}

/**
 * Отключить или вернуть агента (куратора — только вернуть: отключает deactivateCurator).
 * Назначенные задания отключённого агента возвращаются в план.
 */
export async function setActive(person: string, active: boolean): Promise<TeamError | null> {
  const { data, error } = await getSupabase()
    .from('profiles')
    .update({ status: active ? 'active' : 'deactivated' })
    .eq('id', person)
    .select('id')
  if (error) return teamError(error)
  return data?.length ? null : 'not_found'
}

/** Отключить куратора; его агенты, открытые задания и локации переходят к преемнику. */
export async function deactivateCurator(
  curator: string,
  successor: string | null,
): Promise<TeamError | null> {
  const { error } = await getSupabase().rpc('deactivate_curator', {
    curator,
    successor: successor ?? undefined,
  })
  return error ? teamError(error) : null
}

async function curatorCall(body: Record<string, unknown>): Promise<Result<{ link: string }>> {
  const { data, error } = await getSupabase().functions.invoke<{ link: string }>('curator-invite', {
    body: { ...body, origin: window.location.origin },
  })
  if (!error) return { data: data as { link: string }, error: null }
  if (error instanceof FunctionsHttpError) {
    const answer = await (error.context as Response).json().catch(() => null)
    const code = (answer as { error?: unknown } | null)?.error
    const known: TeamError[] = [
      'forbidden',
      'not_found',
      'name_required',
      'email_invalid',
      'email_taken',
      'city_required',
      'curator_deactivated',
      'manager_deactivated',
      'city_admin_deactivated',
      'locations_required',
      'link_failed',
    ]
    return { data: null, error: known.includes(code as TeamError) ? (code as TeamError) : 'server' }
  }
  return { data: null, error: 'network' }
}

/** Админ заводит куратора и получает ссылку, по которой тот задаст пароль. */
export const inviteCurator = (input: { full_name: string; email: string; city_id: string }) =>
  curatorCall({ action: 'create', ...input })

/** Новая ссылка куратору: не успел войти или забыл пароль. */
export const curatorLink = (curator: string) => curatorCall({ action: 'link', curator_id: curator })

/** Управляющий заведения (#41): видит отправленные отчёты своих заведений. */
export interface TeamManager {
  id: string
  full_name: string
  email: string | null
  status: 'active' | 'deactivated'
  signed_in: boolean
  location_ids: string[]
}

/** Заведение для выбора: бренд и адрес. */
export interface Venue {
  id: string
  name: string
}

/** Управляющие и все заведения (только админу). */
export async function loadManagers(): Promise<
  Result<{ managers: TeamManager[]; venues: Venue[] }>
> {
  try {
    const db = getSupabase()
    const [managers, venues] = await Promise.all([
      db.rpc('team_managers'),
      db.from('locations').select('id, address, brands(name)').order('address'),
    ])
    const error = managers.error ?? venues.error
    if (error) return { data: null, error: teamError(error) }
    return {
      data: {
        managers: (managers.data ?? []) as TeamManager[],
        venues: (
          (venues.data ?? []) as { id: string; address: string; brands: { name: string } | null }[]
        )
          .map((v) => ({
            id: v.id,
            name: v.brands?.name ? `${v.brands.name} · ${v.address}` : v.address,
          }))
          // «Улица 2» раньше «Улица 10».
          .sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true })),
      },
      error: null,
    }
  } catch {
    return { data: null, error: 'network' }
  }
}

/** Админ заводит управляющего с заведениями и получает ссылку для пароля. */
export const inviteManager = (input: {
  full_name: string
  email: string
  location_ids: string[]
}) => curatorCall({ action: 'create', role: 'manager', ...input })

/** Новая ссылка управляющему. */
export const managerLink = (manager: string) =>
  curatorCall({ action: 'link', role: 'manager', manager_id: manager })

/** Заведения управляющего: добавить новые, убрать снятые. */
export async function setManagerVenues(
  manager: string,
  venues: string[],
): Promise<TeamError | null> {
  // Не опираемся на загруженный список: после частичного сбоя или из другой вкладки
  // повторное сохранение должно пройти. Уже привязанные пропускаются, лишние удаляются.
  try {
    const db = getSupabase()
    const added = await db.from('manager_locations').upsert(
      venues.map((location_id) => ({ manager_id: manager, location_id })),
      { onConflict: 'manager_id,location_id', ignoreDuplicates: true },
    )
    if (added.error) return teamError(added.error)
    const removed = await db
      .from('manager_locations')
      .delete()
      .eq('manager_id', manager)
      .not('location_id', 'in', `(${venues.join(',')})`)
    if (removed.error) return teamError(removed.error)
    return null
  } catch {
    return 'network'
  }
}

/** Админ города (#42): ведёт локации, команду, план, проверку и выплаты своего города. */
export interface TeamCityAdmin {
  id: string
  full_name: string
  email: string | null
  city_id: string
  status: 'active' | 'deactivated'
  signed_in: boolean
}

/** Админы городов и города для подписей (только админу сети). */
export async function loadCityAdmins(): Promise<
  Result<{ cityAdmins: TeamCityAdmin[]; cities: City[] }>
> {
  try {
    const db = getSupabase()
    const [admins, cities] = await Promise.all([
      db.rpc('team_city_admins'),
      db.from('cities').select('id, name').order('name'),
    ])
    const error = admins.error ?? cities.error
    if (error) return { data: null, error: teamError(error) }
    return {
      data: { cityAdmins: (admins.data ?? []) as TeamCityAdmin[], cities: cities.data ?? [] },
      error: null,
    }
  } catch {
    return { data: null, error: 'network' }
  }
}

/** Админ сети заводит админа города и получает ссылку для пароля. */
export const inviteCityAdmin = (input: { full_name: string; email: string; city_id: string }) =>
  curatorCall({ action: 'create', role: 'city_admin', ...input })

/** Новая ссылка админу города. */
export const cityAdminLink = (cityAdmin: string) =>
  curatorCall({ action: 'link', role: 'city_admin', city_admin_id: cityAdmin })

/** Ссылки «отправить в WhatsApp / Telegram» с текстом приглашения. */
export function shareLinks(url: string, text: string) {
  return {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`,
  }
}
