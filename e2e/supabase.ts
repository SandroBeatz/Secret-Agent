import type { Page, Route } from '@playwright/test'

/**
 * Поддельный Supabase для e2e. Сборка для тестов смотрит на SUPABASE_URL (см. playwright.config.ts),
 * а запросы туда перехватывает page.route: настоящая база не нужна.
 */
export const SUPABASE_URL = 'https://supabase.e2e.invalid'
const STORAGE_KEY = 'sb-supabase-auth-token'

type Role = 'admin' | 'curator' | 'agent' | 'manager' | 'city_admin'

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
  manager: {
    id: '00000000-0000-4000-8000-00000000000f',
    email: 'manager@navat.test',
    password: 'manager-pass',
  },
  // Админ города Бишкек (#42): разделы админа в границах своего города.
  city_admin: {
    id: '00000000-0000-4000-8000-0000000000ca',
    email: 'bishkek@navat.test',
    password: 'city-admin-pass',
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
  if (role)
    return { role, status: 'active', full_name: role, city_id: role === 'city_admin' ? 'c1' : null }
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
        next_questionnaire_id: null,
        check_limit: 2000,
        visit_requirements: ['горячее', 'десерт', 'напиток'],
      },
      {
        id: 'b2',
        name: 'Капито',
        questionnaire_id: null,
        next_questionnaire_id: null,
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
    questionnaires: [
      { id: 'q1', name: 'Нават — основной', copied_from_id: null, created_at: '2026-12-01' },
    ],
    // Опросник q1: v1 опубликована, в ней раздел с двумя вопросами (#13).
    questionnaire_versions: [
      {
        id: 'v1',
        questionnaire_id: 'q1',
        number: 1,
        status: 'published',
        published_at: '2026-12-01T06:00:00Z',
      },
    ],
    sections: [{ id: 's1', version_id: 'v1', title: 'Входная группа', position: 1 }],
    questions: [
      {
        id: 'x1',
        version_id: 'v1',
        section_id: 's1',
        category_id: 'k1',
        text: 'Гостя поприветствовали',
        hints: ['Приветствие по утверждённой форме'],
        not_applicable: 'forbidden',
        photo: 'none',
        note_required_below: null,
        show_if_question_id: null,
        show_if_option_ids: null,
        position: 1,
        timer: null,
        question_options: [
          { id: 'o1', points: 0, label: 'Нет', position: 1 },
          { id: 'o2', points: 3, label: 'Да', position: 2 },
        ],
      },
      {
        id: 'x2',
        version_id: 'v1',
        section_id: 's1',
        category_id: 'k1',
        text: 'Меню подали позже 10 минут',
        hints: [],
        not_applicable: 'forbidden',
        photo: 'low_score',
        note_required_below: null,
        show_if_question_id: null,
        show_if_option_ids: null,
        position: 2,
        // Вопрос на время (#43): дольше 10 минут от «Сел за стол» до «Принесли меню» — штраф.
        timer: { from: 'seated', to: 'menu', steps: [{ max_minutes: 10, points: 0 }] },
        question_options: [
          { id: 'o3', points: 0, label: 'Нет', position: 1 },
          { id: 'o4', points: -5, label: 'Да', position: 2 },
        ],
      },
    ],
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
  const calls = {
    recover: [] as string[],
    logout: 0,
    invite: [] as Record<string, unknown>[],
    plan: { saved: [] as Row[], sent: 0 },
    board: [] as Record<string, unknown>[],
  }
  const plan = planTables()
  const board = boardTables()
  const agentTasks = agentTaskTables()
  // У задания в работе (g1) визит начат, на первый вопрос есть ответ.
  const visits: {
    reports: Row[]
    answers: Record<string, unknown>[]
    photos: Record<string, unknown>[]
    files: string[]
    requirements: Row[]
    submits: Record<string, unknown>[]
    /** Возвраты на доработку (#24). */
    returns: Row[]
    /** Задания агента: тест может поменять статус. */
    tasks: Row[]
    /** Колокольчик (#27): user_id — кому. */
    notes: Row[]
    /** Что сохранили в настройках (#29). */
    settings: Record<string, unknown>[]
  } = {
    reports: [
      {
        id: 'r-g1',
        assignment_id: 'g1',
        waiter_name: 'Айбек',
        visit_started_at: '2026-12-20T07:00:00Z',
        visit_ended_at: null,
        guests: 2,
        time_marks: {},
      },
    ],
    answers: [
      { report_id: 'r-g1', question_id: 'x1', option_id: 'o2', not_applicable: false, note: null },
    ],
    photos: [],
    files: [],
    requirements: [
      {
        id: 'q-r1',
        assignment_id: 'g1',
        text: 'Горячее + десерт + напиток',
        position: 1,
        is_done: false,
      },
      { id: 'q-r2', assignment_id: 'g1', text: 'Оплатить картой', position: 2, is_done: false },
    ],
    submits: [],
    returns: [],
    tasks: agentTasks,
    notes: [],
    settings: [],
  }
  // Пароль агента меняется после активации приглашения.
  const passwords = new Map(
    [...Object.values(USERS), DEACTIVATED].map((u) => [u.email, u.password]),
  )
  let inviteUsed = false
  const tables = catalogTables()
  const team = teamTables()
  const logos = new Map<string, Buffer>()
  stores.set(page, visits)
  await page.route(`${SUPABASE_URL}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    // Нет сети (#21): запросы к Supabase обрываются, как в авиарежиме.
    if (offline.has(page)) return route.abort('internetdisconnected')
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204 })

    // Уведомления и настройки (#27, #29).
    const me = () => {
      const token = (request.headers()['authorization'] ?? '').split('.')[1] ?? ''
      const sub = (
        JSON.parse(Buffer.from(token, 'base64url').toString() || '{}') as { sub?: string }
      ).sub
      return Object.entries(USERS).find(([, u]) => u.id === sub)
    }
    // Админу города (#42) база отдаёт только его город: Бишкек.
    const cityOf = () => (me()?.[0] === 'city_admin' ? 'c1' : null)
    if (url.pathname === '/rest/v1/notifications') {
      const user = me()
      const mine = visits.notes.filter((n) => n.user_id === user?.[1].id)
      if (request.method() === 'PATCH') {
        const ids = /^in\.\((.*)\)$/.exec(url.searchParams.get('id') ?? '')?.[1]?.split(',')
        const readAt = new Date().toISOString()
        for (const n of mine) if (!n.read_at && (!ids || ids.includes(n.id))) n.read_at = readAt
        return route.fulfill({ status: 204 })
      }
      const unread = url.searchParams.get('read_at') === 'is.null'
      const rows = (unread ? mine.filter((n) => !n.read_at) : mine).sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at)),
      )
      if (request.method() === 'HEAD') {
        return route.fulfill({
          status: 200,
          headers: {
            'content-range': `*/${rows.length}`,
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'content-range',
          },
        })
      }
      return json(route, 200, rows)
    }
    if (url.pathname === '/rest/v1/rpc/my_profile') {
      const user = me()
      if (!user) return json(route, 200, [])
      const [role, u] = user
      return json(route, 200, [
        {
          full_name: {
            admin: 'Админ',
            curator: 'Айгерим К.',
            agent: 'Агент Первый',
            manager: 'Управляющий',
            city_admin: 'Админ Бишкека',
          }[role],
          phone: role === 'agent' ? '+996000000001' : null,
          email: u.email,
          role,
          city_name: role === 'admin' || role === 'manager' ? null : 'Бишкек',
          curator_name: role === 'agent' ? 'Айгерим К.' : null,
          notify_prefs: {},
        },
      ])
    }
    if (
      url.pathname === '/rest/v1/rpc/update_my_profile' ||
      url.pathname === '/rest/v1/rpc/set_notify_prefs'
    ) {
      visits.settings.push({ rpc: url.pathname.split('/').pop(), ...request.postDataJSON() })
      return route.fulfill({ status: 204 })
    }
    if (url.pathname === '/rest/v1/rpc/change_my_password') {
      const user = me()
      const body = request.postDataJSON() as { current_password: string; new_password: string }
      if (!user || passwords.get(user[1].email) !== body.current_password) {
        return json(route, 400, {
          code: '28P01',
          hint: 'wrong_password',
          message: 'Текущий пароль не подходит',
        })
      }
      passwords.set(user[1].email, body.new_password)
      return route.fulfill({ status: 204 })
    }

    if (url.pathname === '/auth/v1/token') {
      // Обновление истёкшего токена (#21): refresh-токен вида refresh-<id>.
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const { refresh_token } = request.postDataJSON() as { refresh_token: string }
        const user = Object.values(USERS).find((u) => `refresh-${u.id}` === refresh_token)
        return user
          ? json(route, 200, session(user))
          : json(route, 400, { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' })
      }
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
      if (body.action === 'create' && body.role === 'city_admin') {
        team.cityAdmins.push({
          id: `city-admin-${team.cityAdmins.length + 1}`,
          full_name: String(body.full_name),
          email: String(body.email),
          city_id: String(body.city_id),
          status: 'active',
          signed_in: false,
        })
      } else if (body.action === 'create') {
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
      const city = cityOf()
      const mine = team.agents.filter(
        (a) => (sub !== USERS.curator.id || a.curator_id === sub) && (!city || a.city_id === city),
      )
      return json(route, 200, mine)
    }
    if (url.pathname === '/rest/v1/rpc/analytics_agents') {
      // Статистика агентов (#34): Арсен щедрый, у Алины метки нет. Агенту база отказывает.
      const token = (request.headers()['authorization'] ?? '').split('.')[1] ?? ''
      const sub = (
        JSON.parse(Buffer.from(token, 'base64url').toString() || '{}') as { sub?: string }
      ).sub
      if (sub === USERS.agent.id) return json(route, 403, { code: '42501', message: 'x' })
      const stat = (id: string) =>
        id === USERS.agent.id
          ? {
              overdue: 1,
              returned: 1,
              submitted: 12,
              percent: 92,
              compared: 7,
              bias: 14,
              label: 'generous',
            }
          : {
              overdue: 0,
              returned: 0,
              submitted: 9,
              percent: 81,
              compared: 2,
              bias: -3,
              label: null,
            }
      return json(
        route,
        200,
        team.agents
          .filter((a) => sub !== USERS.curator.id || a.curator_id === sub)
          .map((a) => ({ agent_id: a.id, declined: 0, visits: a.visits, ...stat(a.id) })),
      )
    }
    // Как в базе: админы городов — только админу сети.
    if (url.pathname === '/rest/v1/rpc/team_curators') {
      const city = cityOf()
      return json(
        route,
        200,
        team.curators.filter((c) => !city || c.city_id === city),
      )
    }
    if (url.pathname === '/rest/v1/rpc/team_city_admins') {
      if (me()?.[0] !== 'admin') return json(route, 403, { code: '42501', message: 'x' })
      return json(route, 200, team.cityAdmins)
    }
    if (url.pathname === '/rest/v1/rpc/team_managers') return json(route, 200, [])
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
      const person = [...team.agents, ...team.curators, ...team.cityAdmins].find((p) => p.id === id)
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
    const rpc =
      /^\/rest\/v1\/rpc\/(create_questionnaire|edit_questionnaire|assign_questionnaire|save_version_content)$/.exec(
        url.pathname,
      )?.[1]
    if (rpc) return questionnaireRpc(route, tables, rpc)
    const versioned = /^\/rest\/v1\/(questionnaire_versions|sections|questions)$/.exec(
      url.pathname,
    )?.[1]
    if (versioned === 'questionnaire_versions' && request.method() !== 'GET') {
      return versionWrite(route, tables)
    }
    if (versioned) return json(route, 200, filtered(url, tables[versioned]!))
    if (url.pathname === '/rest/v1/questionnaires' && url.searchParams.has('id')) {
      const [row] = filtered(url, tables.questionnaires!)
      return row ? json(route, 200, row) : json(route, 406, { code: 'PGRST116' })
    }
    const table = /^\/rest\/v1\/(cities|brands|locations|categories|questionnaires)$/.exec(
      url.pathname,
    )?.[1]
    if (table === 'cities' && cityOf() && request.method() === 'GET') {
      return json(
        route,
        200,
        filtered(
          url,
          tables.cities!.filter((c) => c.id === cityOf()),
        ),
      )
    }
    if (table) return restTable(route, tables, table)
    // План периода (#17).
    if (url.pathname === '/rest/v1/rpc/plan_periods') return json(route, 200, plan.periods)
    if (url.pathname === '/rest/v1/rpc/plan_rows') {
      const { period } = request.postDataJSON() as { period: string }
      return json(route, 200, period === plan.periods[0]!.id ? plan.rows : plan.rows.map(fresh))
    }
    if (url.pathname === '/rest/v1/plan_items') {
      const items = request.postDataJSON() as Row[]
      calls.plan.saved.push(...items)
      for (const item of items) {
        const row = plan.rows.find((r) => r.location_id === item.location_id)!
        Object.assign(row, {
          item_included: item.included,
          item_curator_id: item.curator_id,
          item_requirements: item.requirements,
          item_changed: true,
        })
      }
      return route.fulfill({ status: 201 })
    }
    if (url.pathname === '/rest/v1/rpc/send_plan') {
      calls.plan.sent += 1
      plan.periods[0]!.plan_sent_at = '2026-12-16T04:00:00Z'
      const changed = plan.rows.filter((r) => r.item_changed).length
      for (const r of plan.rows) r.item_changed = r.item_included === null ? null : false
      return json(route, 200, changed)
    }
    if (url.pathname === '/rest/v1/rpc/set_period_deadline') {
      const { period, day } = request.postDataJSON() as { period: string; day: string }
      const target = plan.periods.find((p) => p.id === period)!
      target.deadline = `${day}T18:00:00Z`
      return json(route, 200, target)
    }
    // Отчёт и ответы агента (#20): upsert по заданию и по вопросу.
    if (url.pathname === '/rest/v1/reports') {
      const assignment = url.searchParams.get('assignment_id')?.replace('eq.', '')
      if (request.method() === 'GET') {
        const row = visits.reports.find((r) => r.assignment_id === assignment)
        return json(route, 200, row ?? null)
      }
      const body = request.postDataJSON() as Row
      // Правка чека и отзыва (#23): update по id отчёта.
      if (request.method() === 'PATCH') {
        const id = url.searchParams.get('id')?.replace('eq.', '')
        const target = visits.reports.find((r) => r.id === id)
        if (target) Object.assign(target, body)
        return route.fulfill({ status: 204 })
      }
      const row = visits.reports.find((r) => r.assignment_id === body.assignment_id)
      const saved = row
        ? Object.assign(row, body)
        : { ...body, id: `r-${body.assignment_id as string}` }
      if (!row) visits.reports.push(saved)
      return json(route, 201, { id: saved.id })
    }
    // Фото (#22): строки и файлы в хранилище.
    if (url.pathname === '/rest/v1/photos') {
      const report = url.searchParams.get('report_id')?.replace('eq.', '')
      const id = url.searchParams.get('id')?.replace('eq.', '')
      if (request.method() === 'GET')
        return json(
          route,
          200,
          visits.photos.filter((x) => x.report_id === report),
        )
      if (request.method() === 'DELETE') {
        visits.photos = visits.photos.filter((x) => x.id !== id)
        return route.fulfill({ status: 204 })
      }
      const body = request.postDataJSON() as Record<string, unknown>
      if (!visits.photos.some((x) => x.id === body.id)) visits.photos.push(body)
      return route.fulfill({ status: 201 })
    }
    // Логотипы брендов: файлы в памяти; отчёт заведению по умолчанию без логотипа.
    if (url.pathname === '/rest/v1/rpc/venue_report_logo') return json(route, 200, null)
    if (url.pathname.startsWith('/storage/v1/object/authenticated/brand-logos/')) {
      const path = decodeURIComponent(
        url.pathname.replace('/storage/v1/object/authenticated/brand-logos/', ''),
      )
      const file = logos.get(path)
      return file
        ? route.fulfill({ status: 200, contentType: 'image/png', body: file })
        : json(route, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
    }
    if (url.pathname.startsWith('/storage/v1/object/brand-logos')) {
      if (request.method() === 'DELETE') {
        const { prefixes } = request.postDataJSON() as { prefixes: string[] }
        for (const prefix of prefixes) logos.delete(prefix)
        return json(route, 200, [])
      }
      const path = decodeURIComponent(url.pathname.replace('/storage/v1/object/brand-logos/', ''))
      // Тело — multipart с файлом; подделке хватает того, что файл есть: отдаём пиксель.
      logos.set(path, PIXEL)
      return json(route, 200, { Key: `brand-logos/${path}`, Id: path })
    }
    if (url.pathname.startsWith('/storage/v1/object/sign/reports/')) {
      return json(route, 200, { signedURL: '/object/public-e2e/photo.png' })
    }
    if (url.pathname.startsWith('/storage/v1/object/public-e2e/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL })
    }
    if (url.pathname.startsWith('/storage/v1/object/reports')) {
      const path = decodeURIComponent(url.pathname.replace('/storage/v1/object/reports/', ''))
      if (request.method() === 'DELETE') {
        const { prefixes } = request.postDataJSON() as { prefixes: string[] }
        visits.files = visits.files.filter((f) => !prefixes.includes(f))
        return json(route, 200, [])
      }
      if (!visits.files.includes(path)) visits.files.push(path)
      return json(route, 200, { Key: `reports/${path}`, Id: path })
    }
    if (url.pathname === '/rest/v1/answers') {
      const report = url.searchParams.get('report_id')?.replace('eq.', '')
      const question = url.searchParams.get('question_id')?.replace('eq.', '')
      if (request.method() === 'GET')
        return json(
          route,
          200,
          visits.answers.filter((x) => x.report_id === report),
        )
      if (request.method() === 'DELETE') {
        visits.answers = visits.answers.filter(
          (x) => !(x.report_id === report && x.question_id === question),
        )
        return route.fulfill({ status: 204 })
      }
      const body = request.postDataJSON() as Record<string, unknown>
      visits.answers = visits.answers.filter(
        (x) => !(x.report_id === body.report_id && x.question_id === body.question_id),
      )
      visits.answers.push(body)
      return route.fulfill({ status: 201 })
    }
    // Возврат на доработку (#24): последний по отчёту.
    if (url.pathname === '/rest/v1/report_returns') {
      const report = url.searchParams.get('report_id')?.replace('eq.', '')
      return json(
        route,
        200,
        visits.returns.filter((r) => r.report_id === report),
      )
    }
    // Требования к визиту (#23): агент отмечает выполнение.
    if (url.pathname === '/rest/v1/assignment_requirements') {
      const assignment = url.searchParams.get('assignment_id')?.replace('eq.', '')
      if (request.method() === 'GET')
        return json(
          route,
          200,
          visits.requirements.filter((r) => r.assignment_id === assignment),
        )
      const id = url.searchParams.get('id')?.replace('eq.', '')
      const target = visits.requirements.find((r) => r.id === id)
      if (target) Object.assign(target, request.postDataJSON())
      return route.fulfill({ status: 204 })
    }
    // Отправка отчёта (#23): сервер проверяет чек и отзыв, переводит задание к куратору.
    if (url.pathname === '/functions/v1/submit-report') {
      const body = request.postDataJSON() as { assignment: string; request: string }
      visits.submits.push(body)
      const report = visits.reports.find((r) => r.assignment_id === body.assignment)
      if (!report?.receipt_path || !report.receipt_amount || !report.review)
        return json(route, 422, {
          error: 'incomplete',
          missing: {
            visit: false,
            answers: [],
            notes: [],
            photos: [],
            receiptPhoto: !report?.receipt_path,
            receiptAmount: !report?.receipt_amount,
            review: !report?.review,
          },
        })
      const task = agentTasks.find((x) => x.id === body.assignment)
      if (task) task.status = 'curator_review'
      return json(route, 200, { status: 'curator_review' })
    }
    if (url.pathname === '/rest/v1/rpc/agent_tasks') {
      const { task } = request.postDataJSON() as { task?: string }
      return json(route, 200, task ? agentTasks.filter((x) => x.id === task) : agentTasks)
    }
    // Аналитика (#31, #32): пустой период. Показатели со значениями подставляет dashboard.spec.ts.
    if (url.pathname === '/rest/v1/rpc/analytics_periods')
      return json(route, 200, [
        { id: 'ap1', starts_on: '2026-02-01', ends_on: '2026-02-15', reports: 0 },
      ])
    if (url.pathname === '/rest/v1/rpc/analytics_overview')
      return json(route, 200, {
        period: 'ap1',
        previousPeriod: null,
        score: {
          percent: null,
          points: null,
          maximum: null,
          reports: 0,
          previous: null,
          previousReports: 0,
        },
        visits: {
          total: 0,
          planned: 0,
          inWork: 0,
          submitted: 0,
          curatorReview: 0,
          adminReview: 0,
          approved: 0,
          returned: 0,
          declined: 0,
          overdue: 0,
        },
        payouts: { pending: 0, amount: 0 },
        cities: [],
        brands: [],
        categories: [],
      })
    if (/^\/rest\/v1\/rpc\/analytics_(locations|questions|trend)$/.test(url.pathname))
      return json(route, 200, [])
    if (url.pathname === '/rest/v1/rpc/board_periods')
      return json(route, 200, [{ ...plan.periods[0], overdue: 0 }])
    if (url.pathname === '/rest/v1/rpc/board_tasks') return json(route, 200, board.tasks)
    if (url.pathname === '/rest/v1/rpc/board_agents') return json(route, 200, board.agents)
    if (url.pathname === '/rest/v1/rpc/set_requirements') {
      const body = request.postDataJSON() as { assignment: string; requirements: string[] }
      calls.board.push({ action: 'requirements', ...body })
      board.tasks.find((x) => x.id === body.assignment)!.requirements = body.requirements
      return route.fulfill({ status: 204 })
    }
    if (url.pathname === '/rest/v1/rpc/change_assignment') {
      const body = request.postDataJSON() as { assignment: string; action: string; agent?: string }
      calls.board.push(body)
      const mine = agentTasks.find((x) => x.id === body.assignment)
      if (mine) {
        const done: Record<string, string> = {
          accept: 'accepted',
          decline: 'declined',
          start: 'in_progress',
        }
        mine.status = done[body.action] ?? mine.status
        if (mine.status === 'declined') agentTasks.splice(agentTasks.indexOf(mine), 1)
        return json(route, 200, done[body.action])
      }
      const task = board.tasks.find((x) => x.id === body.assignment)!
      const agent = board.agents.find((a) => a.id === body.agent)
      const next: Record<string, string> = {
        assign: 'assigned',
        unassign: 'planned',
        cancel: 'cancelled',
        reopen: 'assigned',
      }
      task.status = next[body.action] ?? task.status
      if (body.action === 'assign')
        Object.assign(task, { agent_id: agent!.id, agent_name: agent!.full_name, reason: null })
      if (body.action === 'unassign') Object.assign(task, { agent_id: null, agent_name: null })
      if (task.status === 'cancelled') board.tasks.splice(board.tasks.indexOf(task), 1)
      return json(route, 200, task.status)
    }
    // Список людей для справочников и плана: запрос без id.
    if (url.pathname === '/rest/v1/profiles' && !url.searchParams.has('id')) {
      return json(route, 200, filtered(url, tables.people!))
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
const offline = new WeakSet<Page>()
const stores = new WeakMap<
  Page,
  {
    reports: Row[]
    answers: Record<string, unknown>[]
    photos: Record<string, unknown>[]
    files: string[]
    requirements: Row[]
    submits: Record<string, unknown>[]
    /** Возвраты на доработку (#24). */
    returns: Row[]
    /** Задания агента: тест может поменять статус. */
    tasks: Row[]
    notes: Row[]
    settings: Record<string, unknown>[]
  }
>()

/** Картинка 1×1 для просмотра фото. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/** Включить или выключить сеть: браузер офлайн, а запросы к подделке Supabase обрываются. */
export async function setNetwork(page: Page, online: boolean) {
  if (online) offline.delete(page)
  else offline.add(page)
  await page.context().setOffline(!online)
}

/** Отчёты и ответы, которые дошли до подделки Supabase. */
export function serverVisits(page: Page) {
  return stores.get(page)!
}

let signIns = 0

export async function signInAs(page: Page, role: Role) {
  await fakeSupabase(page)
  const value = JSON.stringify(session(USERS[role]))
  // Сессию кладём один раз на вкладку: иначе при каждом переходе она возвращалась бы
  // заново, и тест не мог бы проверить истёкший токен (#21).
  await page.addInitScript(
    ([key, item, order]) => {
      // Последний вызов signInAs побеждает, а повторные переходы сессию не трогают.
      if (Number(sessionStorage.getItem('e2e-signed-in') ?? 0) >= Number(order)) return
      sessionStorage.setItem('e2e-signed-in', order!)
      localStorage.setItem(key!, item!)
    },
    [STORAGE_KEY, value, String(++signIns)],
  )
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
    cityAdmins: [
      {
        id: USERS.city_admin.id,
        full_name: 'Админ Бишкека',
        email: USERS.city_admin.email,
        city_id: 'c1',
        status: 'active',
        signed_in: true,
      },
    ] as (TeamRow & { email: string; city_id: string; signed_in: boolean })[],
  }
}

/** Фильтры PostgREST вида col=eq.x и col=in.(a,b): остальные параметры не фильтруют. */
function filtered(url: URL, rows: Row[]) {
  let result = rows
  for (const [key, value] of url.searchParams) {
    if (['select', 'order', 'limit'].includes(key)) continue
    if (value.startsWith('eq.')) {
      result = result.filter((r) => String(r[key]) === value.slice(3))
    } else if (value.startsWith('in.(')) {
      const list = value.slice(4, -1).split(',')
      result = result.filter((r) => list.includes(String(r[key])))
    }
  }
  return result
}

/** Действия с опросниками (#13): создать (копией), открыть черновик, назначить брендам. */
function questionnaireRpc(route: Route, tables: Record<string, Row[]>, rpc: string) {
  const body = route.request().postDataJSON() as Record<string, unknown>
  const versions = tables.questionnaire_versions!
  const copyContent = (from: string, to: string) => {
    for (const s of tables.sections!.filter((r) => r.version_id === from)) {
      tables.sections!.push({ ...s, id: `${s.id}-${to}`, version_id: to })
    }
    for (const q of tables.questions!.filter((r) => r.version_id === from)) {
      tables.questions!.push({
        ...q,
        id: `${q.id}-${to}`,
        version_id: to,
        section_id: `${String(q.section_id)}-${to}`,
      })
    }
  }
  const assign = (questionnaire: string, brands: string[]) => {
    const published = versions.some(
      (v) => v.questionnaire_id === questionnaire && v.status === 'published',
    )
    for (const b of tables.brands!) {
      if (!brands.includes(b.id) || b.questionnaire_id === questionnaire) continue
      if (published)
        Object.assign(b, { questionnaire_id: questionnaire, next_questionnaire_id: null })
      else b.next_questionnaire_id = questionnaire
    }
  }
  if (rpc === 'create_questionnaire') {
    const name = String(body.name ?? '').trim()
    if (!name) return json(route, 400, { code: '23514', hint: 'name_required', message: 'x' })
    const id = `q${tables.questionnaires!.length + 1}`
    const source = versions.find((v) => v.id === body.source_version)
    tables.questionnaires!.push({
      id,
      name,
      copied_from_id: source ? source.questionnaire_id : null,
      created_at: '2026-12-23',
    })
    const draft = `${id}-v1`
    versions.push({
      id: draft,
      questionnaire_id: id,
      number: 1,
      status: 'draft',
      published_at: null,
    })
    if (source) copyContent(source.id, draft)
    assign(id, (body.brand_ids as string[]) ?? [])
    return json(route, 200, id)
  }
  if (rpc === 'edit_questionnaire') {
    const id = String(body.questionnaire)
    const own = versions.filter((v) => v.questionnaire_id === id)
    const draft = own.find((v) => v.status === 'draft')
    if (draft) return json(route, 200, draft.id)
    const latest = own.reduce((a, b) => (Number(b.number) > Number(a.number) ? b : a))
    const next = {
      id: `${id}-v${Number(latest.number) + 1}`,
      questionnaire_id: id,
      number: Number(latest.number) + 1,
      status: 'draft',
      published_at: null,
    }
    versions.push(next)
    copyContent(latest.id, next.id)
    return json(route, 200, next.id)
  }
  if (rpc === 'save_version_content') {
    // Черновик целиком: разделы, вопросы, варианты — как в save_version_content базы.
    const version = String(body.version)
    const content = body.content as {
      id: string
      title: string
      questions: (Row & { options: { id: string; points: number; label: string }[] })[]
    }[]
    tables.sections = tables.sections!.filter((r) => r.version_id !== version)
    tables.questions = tables.questions!.filter((r) => r.version_id !== version)
    content.forEach((s, si) => {
      tables.sections!.push({ id: s.id, version_id: version, title: s.title, position: si })
      s.questions.forEach(({ options, ...q }, qi) => {
        tables.questions!.push({
          ...q,
          version_id: version,
          section_id: s.id,
          position: qi,
          question_options: options.map((o, oi) => ({ ...o, position: oi })),
        })
      })
    })
    return route.fulfill({ status: 204 })
  }
  assign(String(body.questionnaire), (body.brand_ids as string[]) ?? [])
  return route.fulfill({ status: 204 })
}

/** Публикация (PATCH status) и удаление черновика (DELETE) версии опросника. */
function versionWrite(route: Route, tables: Record<string, Row[]>) {
  const url = new URL(route.request().url())
  const id = url.searchParams.get('id')?.replace(/^eq\./, '')
  const version = tables.questionnaire_versions!.find((v) => v.id === id)
  if (!version) return json(route, 200, [])
  if (route.request().method() === 'DELETE') {
    tables.questionnaire_versions = tables.questionnaire_versions!.filter((v) => v !== version)
    tables.sections = tables.sections!.filter((r) => r.version_id !== id)
    tables.questions = tables.questions!.filter((r) => r.version_id !== id)
    return route.fulfill({ status: 204 })
  }
  Object.assign(version, { status: 'published', published_at: '2026-12-23T06:00:00Z' })
  for (const b of tables.brands!) {
    if (b.next_questionnaire_id === version.questionnaire_id) {
      Object.assign(b, { questionnaire_id: version.questionnaire_id, next_questionnaire_id: null })
    }
  }
  return route.fulfill({ status: 204 })
}

/** План периода (#17): два периода, Бишкек и Ош. Ленина, 33 — без куратора. */
function planTables() {
  const row = (patch: Row): Row => ({
    city_id: 'c1',
    city_name: 'Бишкек',
    brand_name: 'Нават',
    location_active: true,
    location_curator_id: USERS.curator.id,
    has_questionnaire: true,
    check_limit: 2000,
    template: ['Заказать горячее, десерт и напиток'],
    item_included: null,
    item_curator_id: null,
    item_requirements: null,
    item_changed: null,
    assignment_id: null,
    assignment_status: null,
    assignment_curator_id: null,
    assignment_requirements: null,
    cancelled: false,
    last_visit_at: '2026-12-07T08:00:00Z',
    last_score_points: 91,
    last_score_max: 100,
    ...patch,
  })
  return {
    periods: [
      {
        id: 'per-1',
        starts_on: '2026-12-16',
        ends_on: '2026-12-31',
        deadline: '2026-12-31T18:00:00Z',
        plan_sent_at: null as string | null,
      },
      {
        id: 'per-2',
        starts_on: '2027-01-01',
        ends_on: '2027-01-15',
        deadline: '2027-01-15T18:00:00Z',
        plan_sent_at: null as string | null,
      },
    ],
    rows: [
      row({ id: 'l1', location_id: 'l1', address: 'Ахунбаева, 129' }),
      row({
        id: 'l2',
        location_id: 'l2',
        brand_name: 'Капито',
        address: 'Фрунзе, 112',
        check_limit: 2500,
        template: [],
        last_visit_at: null,
        last_score_points: null,
        last_score_max: null,
      }),
      row({
        id: 'l3',
        location_id: 'l3',
        brand_name: 'Скайберри',
        address: 'Токтогула, 98',
        location_active: false,
      }),
      row({
        id: 'l4',
        location_id: 'l4',
        city_id: 'c2',
        city_name: 'Ош',
        address: 'Ленина, 33',
        location_curator_id: null,
      }),
    ],
  }
}

/** Строка плана другого периода: без правок и отправленных заданий. */
const fresh = (r: Row): Row => ({
  ...r,
  item_included: null,
  item_curator_id: null,
  item_requirements: null,
  item_changed: null,
})

/** Доска куратора: по заданию в каждой колонке и отказ, который надо переназначить. */
function boardTables() {
  const task = (patch: Row) =>
    ({
      status: 'planned',
      city_name: 'Бишкек',
      brand_name: 'Нават',
      curator_id: USERS.curator.id,
      agent_id: null,
      agent_name: null,
      reason: null,
      return_comment: null,
      late_until: null,
      check_limit: 2000,
      requirements: [],
      questions: 56,
      answered: 0,
      score_points: null,
      score_max: null,
      receipt_amount: null,
      photos: null,
      updated_at: '2026-12-20T08:00:00Z',
      ...patch,
    }) as Row & { id: string; status: string; requirements: string[] }
  return {
    tasks: [
      task({
        id: 'b1',
        location_id: 'l2',
        brand_name: 'Капито',
        address: 'Фрунзе, 112',
        requirements: ['Горячее + десерт', 'Оплата картой'],
      }),
      task({
        id: 'b2',
        location_id: 'l5',
        brand_name: 'Капито',
        address: 'Карпинка, 31',
        status: 'declined',
        agent_id: 'a2',
        agent_name: 'Данияр К.',
        reason: 'Заболел',
      }),
      task({
        id: 'b3',
        location_id: 'l1',
        address: 'Ахунбаева, 129',
        status: 'in_progress',
        agent_id: 'a3',
        agent_name: 'Арсен М.',
        answered: 34,
      }),
      task({
        id: 'b4',
        location_id: 'l6',
        address: 'Чуй, 155',
        status: 'curator_review',
        agent_id: 'a1',
        agent_name: 'Алина С.',
        score_points: 61,
        score_max: 100,
        receipt_amount: 2340,
        photos: 14,
      }),
    ],
    agents: [
      {
        id: 'a1',
        full_name: 'Алина С.',
        phone: '+996555000001',
        active_tasks: 1,
        last_visit_at: null,
      },
      {
        id: 'a2',
        full_name: 'Бекзат Т.',
        phone: '+996555000002',
        active_tasks: 0,
        last_visit_at: '2026-12-02T08:00:00Z',
      },
      {
        id: 'a3',
        full_name: 'Арсен М.',
        phone: '+996555000003',
        active_tasks: 2,
        last_visit_at: null,
      },
    ],
  }
}

/** Задания агента: одно в работе, два новых. */
function agentTaskTables() {
  const task = (patch: Row) =>
    ({
      status: 'assigned',
      period_starts_on: '2026-12-16',
      period_ends_on: '2026-12-31',
      deadline: '2026-12-31T18:00:00Z',
      brand_name: 'Нават',
      city_name: 'Бишкек',
      check_limit: 2000,
      questionnaire_version_id: 'v1',
      questions: 56,
      answered: 0,
      requirements: [],
      curator_name: 'Айгерим',
      return_comment: null,
      updated_at: '2026-12-20T08:00:00Z',
      ...patch,
    }) as Row & { id: string; status: string }
  return [
    task({
      id: 'g1',
      status: 'in_progress',
      address: 'Ахунбаева, 129',
      answered: 34,
      requirements: ['Горячее + десерт + напиток', 'Оплатить картой'],
    }),
    task({
      id: 'g2',
      brand_name: 'Скайберри',
      address: 'Исанова, 2',
      questions: 52,
      requirements: ['Пицца или паста + напиток'],
    }),
    task({ id: 'g3', brand_name: 'Капито', address: 'Карпинка, 31' }),
  ]
}
