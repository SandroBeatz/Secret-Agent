// Обработчик функции curator-invite (#11). Клиент базы передаётся снаружи: так его можно
// подменить в тестах (handler.test.ts).
//
// Действия (POST, JSON { action, ... }), только для админа (право team.curators.manage):
//   create — завести куратора (имя, email, город) и получить ссылку, по которой он задаст пароль;
//   link   — новая ссылка уже заведённому куратору: не успел войти или забыл пароль.
// С role: 'manager' — то же для управляющего заведения (#41): вместо города список локаций
// (location_ids), право team.managers.manage.
// С role: 'city_admin' — админ города (#42): имя, email и город, право team.city_admins.manage
// (оно только у админа сети).
//
// Админ города (#42) заводит кураторов и управляющих только своего города: чужой город и
// локации чужого города для него не существуют (ответ тот же, что на несуществующие).
//
// Письма не отправляем: ссылку админ передаёт куратору сам (почтовый сервис подключим позже).
// Ссылка — обычное восстановление пароля Supabase Auth: ведёт на /login/new-password.
//
// Ответ об ошибке: { error: '<код>' }. Тексты для людей — в src/i18n/ru.ts.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

/** Клиент с ключом service_role. В тестах — подделка с теми же методами. */
export type Admin = Pick<SupabaseClient, 'from' | 'auth'>

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

const fail = (status: number, error: string) => reply(status, { error })

type Body = Record<string, unknown>

type Invited = 'curator' | 'manager' | 'city_admin'

const PERMISSION: Record<Invited, string> = {
  curator: 'team.curators.manage',
  manager: 'team.managers.manage',
  city_admin: 'team.city_admins.manage',
}

/** Кто вызывает. scope — город админа города, у админа сети null. */
interface Caller {
  scope: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Куда вести по ссылке: страница нового пароля на том же сайте, откуда пришёл админ. */
export function passwordPage(origin: unknown): string | null {
  if (typeof origin !== 'string') return null
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') return null
    return `${url.origin}/login/new-password`
  } catch {
    return null
  }
}

export function createHandler(admin: Admin) {
  /** Вызывает ли админ: вошёл, активен и у его роли есть нужное право. */
  async function isAdmin(request: Request, permission: string): Promise<Caller | false | null> {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return null
    const { data } = await admin.auth.getUser(token)
    const id = data.user?.id
    if (!id) return null
    const { data: me, error } = await admin
      .from('profiles')
      .select('role, status, city_id')
      .eq('id', id)
      .maybeSingle()
    if (error) throw error
    if (!me || me.status !== 'active') return false
    const { data: right, error: rightError } = await admin
      .from('role_permissions')
      .select('permission')
      .eq('role', me.role)
      .eq('permission', permission)
      .maybeSingle()
    if (rightError) throw rightError
    if (!right) return false
    if (me.role !== 'city_admin') return { scope: null }
    // Админ города без города невозможен (ограничение в базе), но и всей сети он не получит.
    if (typeof me.city_id !== 'string') return false
    return { scope: me.city_id }
  }

  /** Все ли локации есть в городе админа города. */
  async function locationsInScope(ids: string[], scope: string): Promise<boolean> {
    const { data, error } = await admin
      .from('locations')
      .select('id')
      .eq('city_id', scope)
      .in('id', ids)
    if (error) throw error
    return (data ?? []).length === ids.length
  }

  /** Ведёт ли управляющий хотя бы одну локацию города админа города. */
  /**
   * Управляющий целиком в городе админа: все его заведения в этом городе. С заведениями
   * и в другом городе им ведает админ сети: иначе по ссылке админ города вошёл бы под ним
   * и увидел отчёты чужого города.
   */
  async function managerInScope(id: string, scope: string): Promise<boolean> {
    const { data, error } = await admin
      .from('manager_locations')
      .select('location_id, locations!inner(city_id)')
      .eq('manager_id', id)
    if (error) throw error
    const rows = (data ?? []) as { locations: { city_id: string } | { city_id: string }[] }[]
    const cities = rows.flatMap((r) => (Array.isArray(r.locations) ? r.locations : [r.locations]))
    return cities.length > 0 && cities.every((l) => l.city_id === scope)
  }

  async function link(email: string, redirectTo: string) {
    const { data, error } = await admin.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: { redirectTo },
    })
    if (error) throw error
    // Не action_link: по нему токен тратится обычным GET, и превью мессенджера «съедает» ссылку.
    // Своя страница тратит токен только по нажатию кнопки (verifyOtp).
    const page = new URL(redirectTo)
    page.searchParams.set('token_hash', data.properties.hashed_token)
    page.searchParams.set('type', 'recovery')
    return page.toString()
  }

  /** Куратор или админ города: имя, email и город. */
  async function create(
    body: Body,
    redirectTo: string,
    role: 'curator' | 'city_admin',
    caller: Caller,
  ) {
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const city = typeof body.city_id === 'string' ? body.city_id : ''
    if (!fullName) return fail(400, 'name_required')
    if (!EMAIL.test(email)) return fail(400, 'email_invalid')
    if (!UUID.test(city)) return fail(400, 'city_required')
    // Чужой город для админа города — как несуществующий.
    if (caller.scope && city.toLowerCase() !== caller.scope.toLowerCase()) {
      return fail(400, 'city_required')
    }

    const { data: taken } = await admin
      .from('profiles')
      .select('id')
      .eq('email', email)
      .maybeSingle()
    if (taken) return fail(409, 'email_taken')

    const { data: user, error: userError } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      // Пароль куратор задаст сам по ссылке, этот никто не знает.
      password: crypto.randomUUID() + crypto.randomUUID(),
    })
    if (userError || !user.user) {
      if (userError?.code === 'email_exists') return fail(409, 'email_taken')
      throw userError
    }
    const { error: profileError } = await admin.from('profiles').insert({
      id: user.user.id,
      role,
      full_name: fullName,
      email,
      city_id: city,
    })
    if (profileError) {
      const { error: rollbackError } = await admin.auth.admin.deleteUser(user.user.id)
      if (rollbackError)
        console.error('Не удалён пользователь Auth без профиля', user.user.id, rollbackError)
      if (profileError.code === '23505') return fail(409, 'email_taken')
      if (profileError.code === '23503') return fail(400, 'city_required')
      throw profileError
    }
    try {
      return reply(200, { [`${role}_id`]: user.user.id, link: await link(email, redirectTo) })
    } catch (linkError) {
      // Куратор уже заведён: повтор дал бы «email занят». Ссылку выпустят из списка.
      console.error('Создан без ссылки', role, user.user.id, linkError)
      return fail(502, 'link_failed')
    }
  }

  async function createManager(body: Body, redirectTo: string, caller: Caller) {
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const locations = Array.isArray(body.location_ids)
      ? [...new Set(body.location_ids.filter((x): x is string => typeof x === 'string'))]
      : []
    if (!fullName) return fail(400, 'name_required')
    if (!EMAIL.test(email)) return fail(400, 'email_invalid')
    if (locations.length === 0 || !locations.every((x) => UUID.test(x))) {
      return fail(400, 'locations_required')
    }
    if (caller.scope && !(await locationsInScope(locations, caller.scope))) {
      return fail(400, 'locations_required')
    }

    const { data: taken } = await admin
      .from('profiles')
      .select('id')
      .eq('email', email)
      .maybeSingle()
    if (taken) return fail(409, 'email_taken')

    const { data: user, error: userError } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      password: crypto.randomUUID() + crypto.randomUUID(),
    })
    if (userError || !user.user) {
      if (userError?.code === 'email_exists') return fail(409, 'email_taken')
      throw userError
    }
    const id = user.user.id
    const { error: profileError } = await admin
      .from('profiles')
      .insert({ id, role: 'manager', full_name: fullName, email })
    const { error: linkError } = profileError
      ? { error: null }
      : await admin
          .from('manager_locations')
          .insert(locations.map((location_id) => ({ manager_id: id, location_id })))
    if (profileError || linkError) {
      // Без профиля или заведений управляющий бесполезен: убираем всё.
      if (!profileError) await admin.from('profiles').delete().eq('id', id)
      const { error: rollbackError } = await admin.auth.admin.deleteUser(id)
      if (rollbackError) console.error('Не удалён пользователь Auth без профиля', id, rollbackError)
      const error = profileError ?? linkError!
      if (error.code === '23505') return fail(409, 'email_taken')
      if (error.code === '23503') return fail(400, 'locations_required')
      throw error
    }
    try {
      return reply(200, { manager_id: id, link: await link(email, redirectTo) })
    } catch (error) {
      console.error('Управляющий создан, ссылка не получена', id, error)
      return fail(502, 'link_failed')
    }
  }

  async function reissue(body: Body, redirectTo: string, role: Invited, caller: Caller) {
    const id = body[`${role}_id`]
    if (typeof id !== 'string' || !UUID.test(id)) return fail(400, 'bad_request')
    const { data: person, error } = await admin
      .from('profiles')
      .select('email, role, status, city_id')
      .eq('id', id)
      .maybeSingle()
    if (error) throw error
    if (!person || person.role !== role || !person.email) return fail(404, 'not_found')
    if (caller.scope) {
      const own =
        role === 'manager'
          ? await managerInScope(id, caller.scope)
          : person.city_id === caller.scope
      if (!own) return fail(404, 'not_found')
    }
    if (person.status !== 'active') return fail(409, `${role}_deactivated`)
    return reply(200, { [`${role}_id`]: id, link: await link(person.email, redirectTo) })
  }

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
    if (request.method !== 'POST') return fail(405, 'method_not_allowed')
    let body: Body
    try {
      body = await request.json()
    } catch {
      return fail(400, 'bad_request')
    }
    try {
      const role: Invited =
        body.role === 'manager' || body.role === 'city_admin' ? body.role : 'curator'
      const caller = await isAdmin(request, PERMISSION[role])
      if (caller === null) return fail(401, 'unauthorized')
      if (!caller) return fail(403, 'forbidden')
      const redirectTo = passwordPage(body.origin)
      if (!redirectTo) return fail(400, 'bad_request')
      switch (body.action) {
        case 'create':
          return role === 'manager'
            ? await createManager(body, redirectTo, caller)
            : await create(body, redirectTo, role, caller)
        case 'link':
          return await reissue(body, redirectTo, role, caller)
        default:
          return fail(400, 'bad_request')
      }
    } catch (error) {
      console.error(error)
      return fail(500, 'server_error')
    }
  }
}
