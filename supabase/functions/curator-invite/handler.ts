// Обработчик функции curator-invite (#11). Клиент базы передаётся снаружи: так его можно
// подменить в тестах (handler.test.ts).
//
// Действия (POST, JSON { action, ... }), только для админа (право team.curators.manage):
//   create — завести куратора (имя, email, город) и получить ссылку, по которой он задаст пароль;
//   link   — новая ссылка уже заведённому куратору: не успел войти или забыл пароль.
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
  /** Вызывает ли админ: вошёл, активен и у его роли есть право вести кураторов. */
  async function isAdmin(request: Request): Promise<boolean | null> {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return null
    const { data } = await admin.auth.getUser(token)
    const id = data.user?.id
    if (!id) return null
    const { data: me, error } = await admin
      .from('profiles')
      .select('role, status')
      .eq('id', id)
      .maybeSingle()
    if (error) throw error
    if (!me || me.status !== 'active') return false
    const { data: right, error: rightError } = await admin
      .from('role_permissions')
      .select('permission')
      .eq('role', me.role)
      .eq('permission', 'team.curators.manage')
      .maybeSingle()
    if (rightError) throw rightError
    return Boolean(right)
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

  async function create(body: Body, redirectTo: string) {
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const city = typeof body.city_id === 'string' ? body.city_id : ''
    if (!fullName) return fail(400, 'name_required')
    if (!EMAIL.test(email)) return fail(400, 'email_invalid')
    if (!UUID.test(city)) return fail(400, 'city_required')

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
      role: 'curator',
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
      return reply(200, { curator_id: user.user.id, link: await link(email, redirectTo) })
    } catch (linkError) {
      // Куратор уже заведён: повтор дал бы «email занят». Ссылку выпустят из списка.
      console.error('Куратор создан, ссылка не получена', user.user.id, linkError)
      return fail(502, 'link_failed')
    }
  }

  async function reissue(body: Body, redirectTo: string) {
    if (typeof body.curator_id !== 'string' || !UUID.test(body.curator_id)) {
      return fail(400, 'bad_request')
    }
    const { data: curator, error } = await admin
      .from('profiles')
      .select('email, role, status')
      .eq('id', body.curator_id)
      .maybeSingle()
    if (error) throw error
    if (!curator || curator.role !== 'curator' || !curator.email) return fail(404, 'not_found')
    if (curator.status !== 'active') return fail(409, 'curator_deactivated')
    return reply(200, { curator_id: body.curator_id, link: await link(curator.email, redirectTo) })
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
      const allowed = await isAdmin(request)
      if (allowed === null) return fail(401, 'unauthorized')
      if (!allowed) return fail(403, 'forbidden')
      const redirectTo = passwordPage(body.origin)
      if (!redirectTo) return fail(400, 'bad_request')
      switch (body.action) {
        case 'create':
          return await create(body, redirectTo)
        case 'link':
          return await reissue(body, redirectTo)
        default:
          return fail(400, 'bad_request')
      }
    } catch (error) {
      console.error(error)
      return fail(500, 'server_error')
    }
  }
}
