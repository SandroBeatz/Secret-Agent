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

type Row = Record<string, unknown> & { id: string }

/** Справочники для e2e (#10). Локация L1 уже есть в заданиях: удалить её нельзя. */
function catalogTables(): Record<string, Row[]> {
  return {
    cities: [
      { id: 'c1', name: 'Бишкек' },
      { id: 'c2', name: 'Ош' },
    ],
    brands: [
      {
        id: 'b1',
        name: 'Нават',
        questionnaire_id: 'q1',
        check_limit: 2000,
        visit_requirements: ['горячее', 'десерт', 'напиток'],
      },
      {
        id: 'b2',
        name: 'Капито',
        questionnaire_id: null,
        check_limit: 1500,
        visit_requirements: [],
      },
    ],
    locations: [
      {
        id: 'l1',
        city_id: 'c1',
        brand_id: 'b1',
        address: 'Ахунбаева, 129',
        curator_id: USERS.curator.id,
        questionnaire_id: null,
        check_limit: null,
        manager_email: null,
        status: 'active',
        // На локации l1 есть задание: город и бренд у неё не меняются.
        assignments: [{ count: 1 }],
      },
    ],
    categories: [
      {
        id: 'k1',
        code: 'СО',
        name: 'Обслуживание',
        description: 'Официант и зал',
        is_active: true,
        questions: [{ count: 12 }],
      },
      {
        id: 'k2',
        code: 'СБ',
        name: 'Безопасность',
        description: null,
        is_active: true,
        questions: [{ count: 0 }],
      },
    ],
    questionnaires: [{ id: 'q1', name: 'Нават — основной' }],
    people: [
      {
        id: USERS.curator.id,
        full_name: 'Айгерим',
        role: 'curator',
        city_id: 'c1',
        status: 'active',
      },
      { id: 'p-osh', full_name: 'Нурлан', role: 'curator', city_id: 'c2', status: 'active' },
      {
        id: USERS.agent.id,
        full_name: 'Агент Первый',
        role: 'agent',
        city_id: 'c1',
        status: 'active',
      },
    ],
  }
}

/** Что ещё ссылается на запись: тогда база отвечает 23503. */
function referenced(tables: Record<string, Row[]>, table: string, id: string) {
  if (table === 'locations') return id === 'l1'
  if (table === 'brands') return tables.locations!.some((l) => l.brand_id === id)
  if (table === 'cities')
    return [...tables.locations!, ...tables.people!].some((r) => r.city_id === id)
  if (table === 'categories')
    return (
      (tables.categories!.find((c) => c.id === id)?.questions as { count: number }[])[0]!.count > 0
    )
  return false
}

const UNIQUE: Record<string, string> = { cities: 'name', brands: 'name', categories: 'code' }

async function restTable(route: Route, tables: Record<string, Row[]>, table: string) {
  const request = route.request()
  const url = new URL(request.url())
  const rows = tables[table]!
  const id = url.searchParams.get('id')?.replace(/^eq\./, '')
  const method = request.method()
  if (method === 'GET') return json(route, 200, rows)
  if (method === 'DELETE') {
    if (referenced(tables, table, id!)) {
      return json(route, 409, { code: '23503', message: 'violates foreign key constraint' })
    }
    const gone = rows.filter((r) => r.id === id)
    tables[table] = rows.filter((r) => r.id !== id)
    return json(
      route,
      200,
      gone.map((r) => ({ id: r.id })),
    )
  }
  const body = request.postDataJSON() as Record<string, unknown>
  const key = UNIQUE[table]
  if (key && rows.some((r) => r.id !== id && r[key] === body[key])) {
    return json(route, 409, { code: '23505', message: 'duplicate key value' })
  }
  const same = (r: Row) =>
    r.city_id === body.city_id &&
    r.brand_id === body.brand_id &&
    String(r.address).trim().toLowerCase() === String(body.address).trim().toLowerCase()
  if (table === 'locations' && rows.some((r) => r.id !== id && same(r))) {
    return json(route, 409, { code: '23505', message: 'duplicate key value' })
  }
  if (method === 'POST') {
    const extra =
      table === 'categories'
        ? { questions: [{ count: 0 }] }
        : table === 'locations'
          ? { assignments: [{ count: 0 }] }
          : {}
    rows.push({ ...body, ...extra, id: `new-${rows.length + 1}` })
    return route.fulfill({ status: 201 })
  }
  if (method === 'PATCH') {
    const row = rows.find((r) => r.id === id)
    if (row) Object.assign(row, body)
    return json(route, 200, row ? [{ id: row.id }] : [])
  }
  return json(route, 405, {})
}

/** Перехватывает запросы к Supabase. Вызывайте до page.goto. */
/** Действующий код приглашения для агента из USERS. Любой другой код — «не найдена». */
export const INVITE_CODE = 'ABCD-EFGH-JKMN-PQRS'

export async function fakeSupabase(page: Page) {
  const calls = { recover: [] as string[], logout: 0, invite: [] as Record<string, unknown>[] }
  // Пароль агента меняется после активации приглашения.
  const passwords = new Map(
    [...Object.values(USERS), DEACTIVATED].map((u) => [u.email, u.password]),
  )
  let inviteUsed = false
  const tables = catalogTables()
  const team = teamTables()
  await page.route(`${SUPABASE_URL}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204 })

    if (url.pathname === '/auth/v1/token') {
      const { email, password } = request.postDataJSON() as { email: string; password: string }
      const user = [...Object.values(USERS), DEACTIVATED].find((u) => u.email === email)
      if (!user || passwords.get(user.email) !== password) {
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
    if (url.pathname === '/functions/v1/agent-invite') {
      const body = request.postDataJSON() as Record<string, unknown>
      calls.invite.push(body)
      // Как настоящая функция: регистр и дефисы в коде не важны.
      const clean = (code: unknown) =>
        String(code)
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
      const known = clean(body.code) === clean(INVITE_CODE)
      if (body.action === 'info') {
        if (!known) return json(route, 200, { status: 'not_found' })
        if (inviteUsed) return json(route, 200, { status: 'used' })
        return json(route, 200, {
          status: 'valid',
          full_name: 'Агент Первый',
          phone: '+996000000001',
          curator_name: 'Айгерим',
          city_name: 'Бишкек',
        })
      }
      if (body.action === 'accept') {
        if (!known || inviteUsed) return json(route, 410, { error: known ? 'used' : 'not_found' })
        inviteUsed = true
        passwords.set(USERS.agent.email, String(body.password))
        return json(route, 200, { phone: '+996000000001' })
      }
      if (body.action === 'create') {
        const id = `agent-${team.agents.length + 1}`
        team.agents.push({
          ...team.agents[0]!,
          id,
          full_name: String(body.full_name),
          phone: String(body.phone),
          joined: false,
          invite_expires_at: '2027-01-01T00:00:00Z',
          task_label: null,
          task_status: null,
          visits: 0,
        })
        return json(route, 200, { agent_id: id, code: 'NEWA-GENT-CODE-XXXX', expires_at: '' })
      }
      if (body.action === 'issue') {
        return json(route, 200, {
          agent_id: body.agent_id,
          code: 'RESE-TPAS-SWOR-DXXX',
          expires_at: '',
        })
      }
      return json(route, 400, { error: 'bad_request' })
    }
    if (url.pathname === '/functions/v1/curator-invite') {
      const body = request.postDataJSON() as Record<string, unknown>
      if (body.action === 'create') {
        if (team.curators.some((c) => c.email === body.email)) {
          return json(route, 409, { error: 'email_taken' })
        }
        team.curators.push({
          id: `curator-${team.curators.length + 1}`,
          full_name: String(body.full_name),
          email: String(body.email),
          city_id: String(body.city_id),
          status: 'active',
          joined: false,
          agents: 0,
          open_tasks: 0,
        })
      }
      return json(route, 200, { link: 'https://auth.e2e.invalid/verify?token=e2e' })
    }
    if (url.pathname === '/rest/v1/rpc/team_agents') {
      // Как в базе: куратор видит только своих агентов.
      const token = (request.headers()['authorization'] ?? '').split('.')[1] ?? ''
      const sub = (
        JSON.parse(Buffer.from(token, 'base64url').toString() || '{}') as { sub?: string }
      ).sub
      const mine = team.agents.filter((a) => sub !== USERS.curator.id || a.curator_id === sub)
      return json(route, 200, mine)
    }
    if (url.pathname === '/rest/v1/rpc/team_curators') return json(route, 200, team.curators)
    if (url.pathname === '/rest/v1/rpc/deactivate_curator') {
      const { curator, successor } = request.postDataJSON() as Record<string, string>
      const who = team.curators.find((c) => c.id === curator)!
      if (who.agents > 0 && !successor) {
        return json(route, 400, { code: '23514', hint: 'successor_required', message: 'x' })
      }
      who.status = 'deactivated'
      for (const a of team.agents) if (a.curator_id === curator) a.curator_id = successor
      const next = team.curators.find((c) => c.id === successor)
      if (next) next.agents += who.agents
      who.agents = 0
      return route.fulfill({ status: 204 })
    }
    if (url.pathname === '/rest/v1/profiles' && request.method() === 'PATCH') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '') ?? ''
      const { status } = request.postDataJSON() as { status: 'active' | 'deactivated' }
      const person = [...team.agents, ...team.curators].find((p) => p.id === id)
      if (!person) return json(route, 200, [])
      const busy = team.agents.find((a) => a.id === id)?.task_status === 'in_progress'
      if (status === 'deactivated' && busy) {
        return json(route, 400, { code: '23514', hint: 'agent_busy', message: 'x' })
      }
      person.status = status
      return json(route, 200, [{ id }])
    }
    if (url.pathname === '/auth/v1/recover') {
      calls.recover.push((request.postDataJSON() as { email: string }).email)
      return json(route, 200, {})
    }
    const table = /^\/rest\/v1\/(cities|brands|locations|categories|questionnaires)$/.exec(
      url.pathname,
    )?.[1]
    if (table) return restTable(route, tables, table)
    // Список людей для справочников: запрос без id.
    if (url.pathname === '/rest/v1/profiles' && !url.searchParams.has('id')) {
      return json(route, 200, tables.people)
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

type TeamRow = Record<string, unknown> & { id: string; status: string }

/** Команда для e2e: куратор из USERS ведёт двоих агентов, в Оше свой куратор. */
function teamTables() {
  const agent = (over: Record<string, unknown>) => ({
    id: 'x',
    full_name: '',
    phone: '+996555000002',
    city_id: 'c1',
    curator_id: USERS.curator.id,
    status: 'active',
    joined: true,
    invite_expires_at: null,
    task_label: null,
    task_status: null,
    visits: 0,
    ...over,
  })
  return {
    agents: [
      agent({
        id: USERS.agent.id,
        full_name: 'Арсен М.',
        phone: '+996000000001',
        task_label: 'Нават · Ахунбаева, 129',
        task_status: 'in_progress',
        visits: 12,
      }),
      agent({ id: 'agent-alina', full_name: 'Алина С.', phone: '+996555000003', visits: 9 }),
      agent({
        id: 'agent-osh',
        full_name: 'Айжан Б.',
        city_id: 'c2',
        curator_id: 'p-osh',
        phone: '+996555000004',
        visits: 6,
      }),
    ] as (TeamRow & { curator_id: string; task_status: string | null })[],
    curators: [
      {
        id: USERS.curator.id,
        full_name: 'Айгерим К.',
        email: USERS.curator.email,
        city_id: 'c1',
        status: 'active',
        joined: true,
        agents: 2,
        open_tasks: 0,
      },
      {
        id: 'p-osh',
        full_name: 'Нурлан С.',
        email: 'osh@navat.test',
        city_id: 'c2',
        status: 'active',
        joined: true,
        agents: 1,
        open_tasks: 0,
      },
    ] as (TeamRow & { email: string; agents: number })[],
  }
}
