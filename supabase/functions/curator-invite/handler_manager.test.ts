// Управляющий заведения (#41) через curator-invite: права проверяются по конкретному
// разрешению, а не по роли; при ошибках не остаётся пользователя без профиля и заведений.
import { assertEquals } from 'jsr:@std/assert@1'
import { type Admin, createHandler } from './handler.ts'

const CALLER = '10000000-0000-0000-0000-000000000001'
const NEW_ID = '50000000-0000-0000-0000-000000000001'
const LOC = '10c00000-0000-0000-0000-000000000001'
const ORIGIN = 'https://example.test'

type Row = Record<string, unknown> | null
type Err = { code?: string } | null

/** Подделка service_role: разрешения по паре роль + код, как в role_permissions. */
function fakeAdmin(caller: Row, permissions: string[]) {
  const log: string[] = []
  const admin = {
    log,
    caller,
    target: { email: 'm@example.test', role: 'manager', status: 'active' } as Row,
    takenEmail: false,
    profileError: null as Err,
    linksError: null as Err,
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
            const ok = permissions.includes(`${filters.role}:${filters.permission}`)
            return Promise.resolve({
              data: ok ? { permission: filters.permission } : null,
              error: null,
            })
          }
          if (filters.email) {
            return Promise.resolve({ data: admin.takenEmail ? { id: 'x' } : null, error: null })
          }
          return Promise.resolve({
            data: filters.id === CALLER ? admin.caller : admin.target,
            error: null,
          })
        },
        insert: (row: unknown) => {
          log.push(`insert:${table}:${JSON.stringify(row)}`)
          const error = table === 'manager_locations' ? admin.linksError : admin.profileError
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
        Promise.resolve({ data: { user: token === 'token' ? { id: CALLER } : null } }),
      admin: {
        createUser: (attrs: { email: string }) => {
          log.push(`createUser:${attrs.email}`)
          return Promise.resolve({ data: { user: { id: NEW_ID } }, error: null })
        },
        deleteUser: (id: string) => {
          log.push(`deleteUser:${id}`)
          return Promise.resolve({ data: {}, error: null })
        },
        generateLink: (attrs: { email: string }) => {
          log.push(`link:${attrs.email}`)
          return Promise.resolve({
            data: { properties: { hashed_token: 'h1' } },
            error: admin.linkError,
          })
        },
      },
    },
  }
  return admin
}

const ADMIN_RIGHTS = ['admin:team.managers.manage', 'admin:team.curators.manage']
const admin = () => fakeAdmin({ role: 'admin', status: 'active' }, ADMIN_RIGHTS)

async function call(
  fake: ReturnType<typeof fakeAdmin>,
  body: unknown,
  token: string | null = 'token',
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const request = new Request('https://x/functions/v1/curator-invite', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const response = await createHandler(fake as unknown as Admin)(request)
  return [response.status, await response.json()] as const
}

const CREATE = {
  action: 'create',
  role: 'manager',
  full_name: 'Управляющий',
  email: 'boss@example.test',
  location_ids: [LOC],
  origin: ORIGIN,
}

Deno.test('управляющий: куратор, агент и сам управляющий не заводят', async () => {
  const rights = [...ADMIN_RIGHTS, 'curator:team.agents.manage', 'manager:venue_reports.view_own']
  for (const role of ['curator', 'agent', 'manager']) {
    const fake = fakeAdmin({ role, status: 'active' }, rights)
    const [status, body] = await call(fake, CREATE)
    assertEquals([role, status, body.error], [role, 403, 'forbidden'])
    assertEquals(fake.log, [])
  }
})

Deno.test('управляющий: нужно именно право team.managers.manage', async () => {
  const onlyCurators = fakeAdmin({ role: 'admin', status: 'active' }, [
    'admin:team.curators.manage',
  ])
  assertEquals((await call(onlyCurators, CREATE))[0], 403)
  assertEquals(onlyCurators.log, [])
  // И наоборот: право на управляющих не даёт заводить кураторов.
  const onlyManagers = fakeAdmin({ role: 'admin', status: 'active' }, [
    'admin:team.managers.manage',
  ])
  const [status] = await call(onlyManagers, {
    action: 'create',
    full_name: 'К',
    email: 'c@example.test',
    city_id: LOC,
    origin: ORIGIN,
  })
  assertEquals(status, 403)
})

Deno.test('управляющий: отключённый админ и гость без входа не заводят', async () => {
  const off = fakeAdmin({ role: 'admin', status: 'deactivated' }, ADMIN_RIGHTS)
  assertEquals((await call(off, CREATE))[0], 403)
  const guest = admin()
  assertEquals((await call(guest, CREATE, null))[0], 401)
  assertEquals((await call(guest, CREATE, 'wrong'))[0], 401)
  assertEquals([...off.log, ...guest.log], [])
})

Deno.test('управляющий: без города, даже если город передан', async () => {
  const fake = admin()
  const [status] = await call(fake, { ...CREATE, city_id: LOC })
  assertEquals(status, 200)
  const profile = fake.log.find((x) => x.startsWith('insert:profiles:'))!
  assertEquals(JSON.parse(profile.slice('insert:profiles:'.length)), {
    id: NEW_ID,
    role: 'manager',
    full_name: 'Управляющий',
    email: 'boss@example.test',
  })
})

Deno.test('управляющий: неверные заведения — 400, ничего не создано', async () => {
  for (const location_ids of [['not-a-uuid'], [LOC, 'x'], LOC, null, [1, 2]]) {
    const fake = admin()
    const [status, body] = await call(fake, { ...CREATE, location_ids })
    assertEquals([status, body.error], [400, 'locations_required'])
    assertEquals(fake.log, [])
  }
})

Deno.test('управляющий: email занят — 409, ничего не создано', async () => {
  const fake = admin()
  fake.takenEmail = true
  const [status, body] = await call(fake, CREATE)
  assertEquals([status, body.error], [409, 'email_taken'])
  assertEquals(fake.log, [])
})

Deno.test(
  'управляющий: профиль не создался — пользователь Auth удалён, заведения не привязаны',
  async () => {
    const fake = admin()
    fake.profileError = { code: '23505' }
    const [status, body] = await call(fake, CREATE)
    assertEquals([status, body.error], [409, 'email_taken'])
    assertEquals(
      fake.log.some((x) => x.startsWith('insert:manager_locations')),
      false,
    )
    assertEquals(fake.log.at(-1), `deleteUser:${NEW_ID}`)
  },
)

Deno.test('управляющий: ссылка не получилась — управляющий остаётся, 502', async () => {
  const fake = admin()
  fake.linkError = { message: 'down' }
  const [status, body] = await call(fake, CREATE)
  assertEquals([status, body.error], [502, 'link_failed'])
  assertEquals(
    fake.log.some((x) => x.startsWith('deleteUser')),
    false,
  )
})

Deno.test(
  'управляющий: новая ссылка отключённому — 409, куратору под видом управляющего — 404',
  async () => {
    const fake = admin()
    fake.target = { email: 'm@example.test', role: 'manager', status: 'deactivated' }
    const link = { action: 'link', role: 'manager', manager_id: NEW_ID, origin: ORIGIN }
    assertEquals(await call(fake, link), [409, { error: 'manager_deactivated' }])
    fake.target = { email: 'c@example.test', role: 'curator', status: 'active' }
    assertEquals(await call(fake, link), [404, { error: 'not_found' }])
    assertEquals(fake.log, [])
  },
)

Deno.test('управляющий: новую ссылку куратор не выпускает', async () => {
  const fake = fakeAdmin({ role: 'curator', status: 'active' }, ['curator:team.agents.manage'])
  const [status] = await call(fake, {
    action: 'link',
    role: 'manager',
    manager_id: NEW_ID,
    origin: ORIGIN,
  })
  assertEquals(status, 403)
  assertEquals(fake.log, [])
})
