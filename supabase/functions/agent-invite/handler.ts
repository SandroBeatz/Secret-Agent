// Обработчик функции agent-invite (#9). Клиент базы передаётся снаружи: так его можно
// подменить в тестах (handler.test.ts).
//
// Действия (POST, JSON { action, ... }):
//   create — куратор заводит агента (имя, телефон) и сразу получает ссылку;
//   issue  — новая ссылка существующему агенту: первая, повторная или для сброса пароля;
//   info   — что показать на экране приглашения (без входа);
//   accept — агент задаёт имя, телефон и пароль (без входа).
//
// Ответ об ошибке: { error: '<код>' }. Тексты для людей — в src/i18n/ru.ts.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { agentLoginEmail, normalizePhone } from '../_shared/phone.ts'
import { cleanCode, hashCode, newCode } from './code.ts'

/** Клиент с ключом service_role. В тестах — подделка с теми же методами. */
export type Admin = Pick<SupabaseClient, 'rpc' | 'from' | 'auth'>

const MIN_PASSWORD_LENGTH = 8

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

/**
 * Адрес клиента. Начало x-forwarded-for задаёт сам клиент, поэтому сперва смотрим заголовки,
 * которые ставит прокси (Cloudflare перед Supabase), а из цепочки берём последний адрес.
 */
export function clientAddress(request: Request): string {
  const proxy = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip')
  if (proxy) return proxy.trim()
  const chain = request.headers.get('x-forwarded-for')?.split(',') ?? []
  return chain.at(-1)?.trim() || 'unknown'
}

export function createHandler(admin: Admin) {
  /** Кто вызывает: id вошедшего пользователя или null. */
  async function caller(request: Request): Promise<string | null> {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return null
    const { data } = await admin.auth.getUser(token)
    return data.user?.id ?? null
  }

  /**
   * Защита от перебора: обращений за 15 минут с одного адреса. Адрес за прокси Supabase
   * определяется не наверняка, поэтому порог мягкий; главный лимит — по коду ссылки.
   */
  async function allowed(who: string, maxAttempts = 100): Promise<boolean> {
    const { data, error } = await admin.rpc('note_invite_attempt', {
      who,
      max_attempts: maxAttempts,
    })
    if (error) throw error
    return data === true
  }

  async function issue(agent: string, issuer: string) {
    const code = newCode()
    const { data, error } = await admin.rpc('issue_agent_invite', {
      agent,
      issuer,
      hash: await hashCode(cleanCode(code)!),
    })
    if (error) {
      if (error.code === '42501') return fail(403, 'forbidden')
      if (error.code === '23514') return fail(409, 'agent_deactivated')
      throw error
    }
    return reply(200, { agent_id: agent, code, expires_at: data })
  }

  async function create(body: Body, issuer: string) {
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : ''
    const phone = normalizePhone(typeof body.phone === 'string' ? body.phone : '')
    if (!fullName) return fail(400, 'name_required')
    if (!phone) return fail(400, 'phone_invalid')

    // Агента заводит его будущий куратор: город и куратор агента берутся от него.
    const { data: may, error: mayError } = await admin.rpc('can_create_agent', { issuer })
    if (mayError) throw mayError
    if (may !== true) return fail(403, 'forbidden')
    const { data: me, error: meError } = await admin
      .from('profiles')
      .select('city_id')
      .eq('id', issuer)
      .single()
    if (meError) throw meError

    const { data: taken } = await admin
      .from('profiles')
      .select('id')
      .eq('phone', phone)
      .maybeSingle()
    if (taken) return fail(409, 'phone_taken')

    const { data: user, error: userError } = await admin.auth.admin.createUser({
      email: agentLoginEmail(phone),
      email_confirm: true,
      // Пароль задаст сам агент по ссылке, этот никто не знает.
      password: crypto.randomUUID() + crypto.randomUUID(),
    })
    if (userError || !user.user) {
      if (userError?.code === 'email_exists') return fail(409, 'phone_taken')
      throw userError
    }
    const { error: profileError } = await admin.from('profiles').insert({
      id: user.user.id,
      role: 'agent',
      full_name: fullName,
      phone,
      curator_id: issuer,
      // Город агента — город куратора (это же проверяет триггер profiles_check_curator).
      city_id: me.city_id,
    })
    if (profileError) {
      const { error: rollbackError } = await admin.auth.admin.deleteUser(user.user.id)
      // Не удалось убрать пользователя Auth: этот номер будет «занят», пока его не удалят вручную.
      if (rollbackError)
        console.error('Не удалён пользователь Auth без профиля', user.user.id, rollbackError)
      if (profileError.code === '23505') return fail(409, 'phone_taken')
      throw profileError
    }
    return issue(user.user.id, issuer)
  }

  async function info(body: Body) {
    const code = cleanCode(body.code)
    if (!code) return reply(200, { status: 'not_found' })
    const { data, error } = await admin.rpc('agent_invite_info', { hash: await hashCode(code) })
    if (error) throw error
    const row = data?.[0]
    if (!row || row.status !== 'valid') return reply(200, { status: row?.status ?? 'not_found' })
    return reply(200, {
      status: 'valid',
      full_name: row.full_name,
      phone: row.phone,
      curator_name: row.curator_name,
      city_name: row.city_name,
    })
  }

  async function accept(body: Body) {
    const code = cleanCode(body.code)
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : ''
    const phone = normalizePhone(typeof body.phone === 'string' ? body.phone : '')
    const password = typeof body.password === 'string' ? body.password : ''
    if (!code) return fail(404, 'not_found')
    if (!fullName) return fail(400, 'name_required')
    if (!phone) return fail(400, 'phone_invalid')
    if (password.length < MIN_PASSWORD_LENGTH) return fail(400, 'password_short')

    const hash = await hashCode(code)
    // Попытки по одной ссылке ограничены отдельно: код не подделать, в отличие от адреса.
    // Иначе по ответу phone_taken можно было бы перебирать, чьи номера есть в системе.
    if (!(await allowed(`code:${hash}`, 10))) return fail(429, 'rate_limited')
    const { data: rows, error: infoError } = await admin.rpc('agent_invite_info', { hash })
    if (infoError) throw infoError
    const status = rows?.[0]?.status ?? 'not_found'
    if (status !== 'valid') return fail(410, status)

    const { data: agent, error } = await admin.rpc('consume_agent_invite', {
      hash,
      new_name: fullName,
      new_phone: phone,
    })
    if (error) {
      if (error.code === '23505') return fail(409, 'phone_taken')
      if (error.code === 'P0002') return fail(410, 'used')
      throw error
    }

    const { error: authError } = await admin.auth.admin.updateUserById(agent, {
      email: agentLoginEmail(phone),
      email_confirm: true,
      password,
    })
    if (authError) {
      // Ссылка снова действует, имя и телефон в профиле возвращаются к прежним.
      const { error: releaseError } = await admin.rpc('release_agent_invite', { hash })
      if (releaseError) console.error('Ссылка не возвращена в строй', releaseError)
      if (authError.code === 'weak_password') return fail(400, 'password_weak')
      if (authError.code === 'email_exists') return fail(409, 'phone_taken')
      throw authError
    }
    // Сброс пароля по новой ссылке: прежние входы на других устройствах закрываем.
    const { error: revokeError } = await admin.rpc('revoke_agent_sessions', { agent })
    if (revokeError) console.error(revokeError)
    return reply(200, { phone })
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
      switch (body.action) {
        case 'info':
        case 'accept':
          if (!(await allowed(clientAddress(request)))) return fail(429, 'rate_limited')
          return body.action === 'info' ? await info(body) : await accept(body)
        case 'create':
        case 'issue': {
          const issuer = await caller(request)
          if (!issuer) return fail(401, 'unauthorized')
          if (body.action === 'create') return await create(body, issuer)
          if (typeof body.agent_id !== 'string' || !UUID.test(body.agent_id)) {
            return fail(400, 'bad_request')
          }
          return await issue(body.agent_id, issuer)
        }
        default:
          return fail(400, 'bad_request')
      }
    } catch (error) {
      console.error(error)
      return fail(500, 'server_error')
    }
  }
}
