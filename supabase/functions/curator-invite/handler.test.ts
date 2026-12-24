import { assertEquals } from 'jsr:@std/assert@1'
import { type Admin, createHandler, passwordPage } from './handler.ts'

const ADMIN = '10000000-0000-0000-0000-000000000001'
const CURATOR = '20000000-0000-0000-0000-000000000001'
const CITY = 'c0000000-0000-0000-0000-000000000001'
const ORIGIN = 'https://navat-crm.vercel.app'

type Row = Record<string, unknown> | null

/** Подделка клиента service_role: строки по таблице и id, журнал вызовов. */
function fakeAdmin() {
  const log: string[] = []
  const admin = {
    log,
    me: { role: 'admin', status: 'active' } as Row,
    rights: { admin: true, curator: false } as Record<string, boolean>,
    takenEmail: false,
    curator: { email: 'c@example.test', role: 'curator', status: 'active' } as Row,
    createError: null as { code?: string } | null,
    insertError: null as { code?: string } | null,
    linksError: null as { code?: string } | null,
    linkError: null as { message: string } | null,
    from(table: string) {
      const filters: Record<string, unknown> = {}
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters[column] = value
          return query
        },
        maybeSingle: () => {
          if (table === 'role_permissions') {
            const ok = admin.rights[String(filters.role)] === true
            return Promise.resolve({ data: ok ? { permission: 'x' } : null, error: null })
          }
          if (filters.email) {
            return Promise.resolve({ data: admin.takenEmail ? { id: 'x' } : null, error: null })
          }
          const row = filters.id === ADMIN ? admin.me : admin.curator
          return Promise.resolve({ data: row, error: null })
        },
        insert: (row: unknown) => {
          log.push(`insert:${table}:${JSON.stringify(row)}`)
          const error = table === 'manager_locations' ? admin.linksError : admin.insertError
          return Promise.resolve({ data: null, error })
        },
        delete: () => ({
          eq: (_column: string, value: unknown) => {
            log.push(`delete:${table}:${value}`)
            return Promise.resolve({ error: null })
          },
        }),
      }
      return query
    },
    auth: {
      getUser: (token: string) =>
        Promise.resolve({ data: { user: token === 'admin-token' ? { id: ADMIN } : null } }),
      admin: {
        createUser: (attrs: { email: string }) => {
          log.push(`createUser:${attrs.email}`)
          return Promise.resolve({
            data: { user: admin.createError ? null : { id: CURATOR } },
            error: admin.createError,
          })
        },
        deleteUser: (id: string) => {
          log.push(`deleteUser:${id}`)
          return Promise.resolve({ data: {}, error: null })
        },
        generateLink: (attrs: { type: string; email: string; options: { redirectTo: string } }) => {
          log.push(`link:${attrs.type}:${attrs.email}:${attrs.options.redirectTo}`)
          return Promise.resolve({
            data: {
              properties: {
                action_link: 'https://auth.example/verify?token=t',
                hashed_token: 'h1',
              },
            },
            error: admin.linkError,
          })
        },
      },
    },
  }
  return admin
}

async function call(admin: ReturnType<typeof fakeAdmin>, body: unknown, token = 'admin-token') {
  const request = new Request('https://x/functions/v1/curator-invite', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
  const response = await createHandler(admin as unknown as Admin)(request)
  return [response.status, await response.json()] as const
}

const NEW = {
  action: 'create',
  full_name: ' Айгерим ',
  email: ' Curator@Example.TEST ',
  city_id: CITY,
  origin: ORIGIN,
}

Deno.test('админ заводит куратора и получает ссылку на задание пароля', async () => {
  const admin = fakeAdmin()
  const [status, body] = await call(admin, NEW)
  assertEquals(status, 200)
  assertEquals(body, {
    curator_id: CURATOR,
    link: `${ORIGIN}/login/new-password?token_hash=h1&type=recovery`,
  })
  assertEquals(admin.log, [
    'createUser:curator@example.test',
    `insert:profiles:${JSON.stringify({ id: CURATOR, role: 'curator', full_name: 'Айгерим', email: 'curator@example.test', city_id: CITY })}`,
    `link:recovery:curator@example.test:${ORIGIN}/login/new-password`,
  ])
})

Deno.test('без входа, не админ и отключённый админ — отказ', async () => {
  assertEquals((await call(fakeAdmin(), NEW, 'nobody'))[0], 401)
  const curator = fakeAdmin()
  curator.me = { role: 'curator', status: 'active' }
  assertEquals(await call(curator, NEW), [403, { error: 'forbidden' }])
  const off = fakeAdmin()
  off.me = { role: 'admin', status: 'deactivated' }
  assertEquals(await call(off, NEW), [403, { error: 'forbidden' }])
  assertEquals(curator.log, [])
})

Deno.test('проверка полей', async () => {
  const admin = fakeAdmin()
  assertEquals(await call(admin, { ...NEW, full_name: ' ' }), [400, { error: 'name_required' }])
  assertEquals(await call(admin, { ...NEW, email: 'нет' }), [400, { error: 'email_invalid' }])
  assertEquals(await call(admin, { ...NEW, city_id: 'x' }), [400, { error: 'city_required' }])
  assertEquals(await call(admin, { ...NEW, origin: 'http://evil.example' }), [
    400,
    { error: 'bad_request' },
  ])
  assertEquals(admin.log, [])
})

Deno.test('занятый email: в профилях или в Auth', async () => {
  const profile = fakeAdmin()
  profile.takenEmail = true
  assertEquals(await call(profile, NEW), [409, { error: 'email_taken' }])
  const auth = fakeAdmin()
  auth.createError = { code: 'email_exists' }
  assertEquals(await call(auth, NEW), [409, { error: 'email_taken' }])
})

Deno.test('профиль не создался — пользователь Auth удаляется', async () => {
  const admin = fakeAdmin()
  admin.insertError = { code: '23503' }
  assertEquals(await call(admin, NEW), [400, { error: 'city_required' }])
  assertEquals(admin.log.at(-1), `deleteUser:${CURATOR}`)
})

Deno.test('новая ссылка куратору: только активному', async () => {
  const admin = fakeAdmin()
  const [status, body] = await call(admin, { action: 'link', curator_id: CURATOR, origin: ORIGIN })
  assertEquals(status, 200)
  assertEquals(body.link, `${ORIGIN}/login/new-password?token_hash=h1&type=recovery`)
  admin.curator = { email: 'c@example.test', role: 'curator', status: 'deactivated' }
  assertEquals(await call(admin, { action: 'link', curator_id: CURATOR, origin: ORIGIN }), [
    409,
    { error: 'curator_deactivated' },
  ])
  admin.curator = { email: null, role: 'agent', status: 'active' }
  assertEquals((await call(admin, { action: 'link', curator_id: CURATOR, origin: ORIGIN }))[0], 404)
})

Deno.test('страница пароля строится от адреса сайта', () => {
  assertEquals(passwordPage(`${ORIGIN}/admin/team?x=1`), `${ORIGIN}/login/new-password`)
  assertEquals(passwordPage('http://localhost:5173'), 'http://localhost:5173/login/new-password')
  assertEquals(passwordPage('http://example.com'), null)
  assertEquals(passwordPage('javascript:alert(1)'), null)
  assertEquals(passwordPage(42), null)
})

Deno.test('ссылка не получилась после создания: куратор остаётся, повтор не нужен', async () => {
  const admin = fakeAdmin()
  admin.linkError = { message: 'boom' }
  const [status, body] = await call(admin, NEW)
  assertEquals([status, body], [502, { error: 'link_failed' }])
  assertEquals(admin.log.includes(`deleteUser:${CURATOR}`), false)
})

const LOC = '10c00000-0000-0000-0000-000000000001'

Deno.test('управляющий: заводится с заведениями и получает ссылку', async () => {
  const admin = fakeAdmin()
  const [status, body] = await call(admin, {
    action: 'create',
    role: 'manager',
    full_name: ' Управляющий ',
    email: 'Boss@Example.test',
    location_ids: [LOC, LOC],
    origin: ORIGIN,
  })
  assertEquals(status, 200)
  assertEquals(body.manager_id, CURATOR)
  assertEquals(admin.log.slice(0, 3), [
    'createUser:boss@example.test',
    `insert:profiles:${JSON.stringify({ id: CURATOR, role: 'manager', full_name: 'Управляющий', email: 'boss@example.test' })}`,
    `insert:manager_locations:${JSON.stringify([{ manager_id: CURATOR, location_id: LOC }])}`,
  ])
})

Deno.test('управляющий: без заведений — ошибка, ничего не создано', async () => {
  const admin = fakeAdmin()
  const [status, body] = await call(admin, {
    action: 'create',
    role: 'manager',
    full_name: 'У',
    email: 'u@example.test',
    location_ids: [],
    origin: ORIGIN,
  })
  assertEquals([status, body.error], [400, 'locations_required'])
  assertEquals(admin.log, [])
})

Deno.test('управляющий: заведение не найдено — профиль и пользователь удалены', async () => {
  const admin = fakeAdmin()
  admin.linksError = { code: '23503' }
  const [status, body] = await call(admin, {
    action: 'create',
    role: 'manager',
    full_name: 'У',
    email: 'u@example.test',
    location_ids: [LOC],
    origin: ORIGIN,
  })
  assertEquals([status, body.error], [400, 'locations_required'])
  assertEquals(admin.log.slice(-2), [`delete:profiles:${CURATOR}`, `deleteUser:${CURATOR}`])
})

Deno.test('управляющий: нужна роль с правом вести управляющих', async () => {
  const admin = fakeAdmin()
  admin.rights = { admin: false }
  const [status] = await call(admin, {
    action: 'create',
    role: 'manager',
    full_name: 'У',
    email: 'u@example.test',
    location_ids: [LOC],
    origin: ORIGIN,
  })
  assertEquals(status, 403)
})

Deno.test('управляющий: новая ссылка — только управляющему', async () => {
  const admin = fakeAdmin()
  admin.curator = { email: 'm@example.test', role: 'manager', status: 'active' }
  const [status, body] = await call(admin, {
    action: 'link',
    role: 'manager',
    manager_id: CURATOR,
    origin: ORIGIN,
  })
  assertEquals(status, 200)
  assertEquals(body.manager_id, CURATOR)
  // Куратору как управляющему ссылку не выпустить, и наоборот.
  const [asCurator] = await call(admin, { action: 'link', curator_id: CURATOR, origin: ORIGIN })
  assertEquals(asCurator, 404)
})
