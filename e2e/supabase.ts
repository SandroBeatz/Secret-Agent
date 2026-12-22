import type { Page, Route } from '@playwright/test'

/**
 * Поддельный Supabase для e2e. Сборка для тестов смотрит на SUPABASE_URL (см. playwright.config.ts),
 * а запросы туда перехватывает page.route: настоящая база не нужна.
 */
export const SUPABASE_URL = 'https://supabase.e2e.invalid'
const STORAGE_KEY = 'sb-supabase-auth-token'

type Role = 'admin' | 'curator' | 'agent'

const USERS: Record<Role, { id: string; email: string; password: string }> = {
  admin: {
    id: '00000000-0000-4000-8000-00000000000a',
    email: 'admin@navat.test',
    password: 'admin-pass',
  },
  curator: {
    id: '00000000-0000-4000-8000-00000000000c',
    email: 'curator@navat.test',
    password: 'curator-pass',
  },
  agent: {
    id: '00000000-0000-4000-8000-00000000000e',
    email: '996000000001@agent.invalid',
    password: 'agent-pass',
  },
}

const DEACTIVATED = {
  id: '00000000-0000-4000-8000-0000000000dd',
  email: 'off@navat.test',
  password: 'off-pass',
}

function base64url(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function session(user: { id: string; email: string }) {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600
  const accessToken = [
    base64url({ alg: 'HS256', typ: 'JWT' }),
    base64url({ sub: user.id, role: 'authenticated', exp: expiresAt, email: user.email }),
    'signature',
  ].join('.')
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expiresAt,
    refresh_token: `refresh-${user.id}`,
    user: {
      id: user.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: user.email,
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-01-01T00:00:00Z',
    },
  }
}

function profileOf(id: string) {
  const role = (Object.keys(USERS) as Role[]).find((r) => USERS[r].id === id)
  if (role) return { role, status: 'active', full_name: role }
  if (id === DEACTIVATED.id) return { role: 'curator', status: 'deactivated', full_name: 'off' }
  return null
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** Перехватывает запросы к Supabase. Вызывайте до page.goto. */
export async function fakeSupabase(page: Page) {
  const calls = { recover: [] as string[], logout: 0 }
  await page.route(`${SUPABASE_URL}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204 })

    if (url.pathname === '/auth/v1/token') {
      const { email, password } = request.postDataJSON() as { email: string; password: string }
      const user = [...Object.values(USERS), DEACTIVATED].find((u) => u.email === email)
      if (!user || user.password !== password) {
        return json(route, 400, {
          code: 'invalid_credentials',
          error_code: 'invalid_credentials',
          msg: 'Invalid login credentials',
        })
      }
      return json(route, 200, session(user))
    }
    if (url.pathname === '/auth/v1/logout') {
      calls.logout++
      return route.fulfill({ status: 204 })
    }
    if (url.pathname === '/auth/v1/recover') {
      calls.recover.push((request.postDataJSON() as { email: string }).email)
      return json(route, 200, {})
    }
    if (url.pathname === '/rest/v1/profiles') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '') ?? ''
      const profile = profileOf(id)
      const single = (request.headers()['accept'] ?? '').includes('vnd.pgrst.object')
      if (single)
        return profile ? json(route, 200, profile) : json(route, 406, { code: 'PGRST116' })
      return json(route, 200, profile ? [profile] : [])
    }
    return json(route, 404, { message: `Подделка не знает ${url.pathname}` })
  })
  return calls
}

/** Открывает приложение уже вошедшим в роль: сессия лежит там, где её хранит supabase-js. */
export async function signInAs(page: Page, role: Role) {
  await fakeSupabase(page)
  const value = JSON.stringify(session(USERS[role]))
  await page.addInitScript(([key, item]) => localStorage.setItem(key, item), [STORAGE_KEY, value])
}

export const CREDENTIALS = { ...USERS, deactivated: DEACTIVATED }
