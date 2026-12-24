// Админ города (#42) через curator-invite: заводит его только админ сети (право
// team.city_admins.manage), а сам админ города заводит кураторов и управляющих только своего
// города — чужой город и чужие локации для него как несуществующие.
import { assertEquals } from 'jsr:@std/assert@1'
import { type Admin, createHandler } from './handler.ts'

const CALLER = '10000000-0000-0000-0000-000000000001'
const NEW_ID = '60000000-0000-0000-0000-000000000001'
const TARGET = '20000000-0000-0000-0000-000000000009'
const BISHKEK = 'c0000000-0000-0000-0000-000000000001'
const OSH = 'c0000000-0000-0000-0000-000000000002'
const LOC_B = '10c00000-0000-0000-0000-000000000001'
const LOC_O = '10c00000-0000-0000-0000-000000000004'
const ORIGIN = 'https://example.test'

type Row = Record<string, unknown> | null

/** Подделка service_role: профили, права, локации по городам и привязки управляющих. */
function fakeAdmin(caller: Row, permissions: string[]) {
  const log: string[] = []
  const cityOf: Record<string, string> = { [LOC_B]: BISHKEK, [LOC_O]: OSH }
  const admin = {
    log,
    caller,
    target: null as Row,
    /** Локации, которые ведёт управляющий TARGET. */
    managerLocations: [] as string[],
    from(table: string) {
      const filters: Record<string, unknown> = {}
      let ids: string[] = []
      const rows = () => {
        if (table === 'locations') {
          return ids.filter((id) => cityOf[id] === filters.city_id).map((id) => ({ id }))
        }
        if (table === 'manager_locations') {
          if (filters.manager_id !== TARGET) return []
          return admin.managerLocations.map((id) => ({
            location_id: id,
            locations: { city_id: cityOf[id] },
          }))
        }
        return []
      }
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters[column] = value
          return query
        },
        in: (_column: string, values: string[]) => {
          ids = values
          return query
        },
        limit: () => query,
        then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
        maybeSingle: () => {
          if (table === 'role_permissions') {
            const ok = permissions.includes(`${filters.role}:${filters.permission}`)
            return Promise.resolve({
              data: ok ? { permission: filters.permission } : null,
              error: null,
            })
          }
          if (filters.email) return Promise.resolve({ data: null, error: null })
          return Promise.resolve({
            data: filters.id === CALLER ? admin.caller : admin.target,
            error: null,
          })
        },
        insert: (row: unknown) => {
          log.push(`insert:${table}:${JSON.stringify(row)}`)
          return Promise.resolve({ data: null, error: null })
        },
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
        deleteUser: () => Promise.resolve({ data: {}, error: null }),
        generateLink: (attrs: { email: string }) => {
          log.push(`link:${attrs.email}`)
          return Promise.resolve({ data: { properties: { hashed_token: 'h1' } }, error: null })
        },
      },
    },
  }
  return admin
}

const NETWORK_RIGHTS = [
  'admin:team.curators.manage',
  'admin:team.managers.manage',
  'admin:team.city_admins.manage',
]
const CITY_RIGHTS = ['city_admin:team.curators.manage', 'city_admin:team.managers.manage']
const network = () => fakeAdmin({ role: 'admin', status: 'active', city_id: null }, NETWORK_RIGHTS)
const cityAdmin = () =>
  fakeAdmin({ role: 'city_admin', status: 'active', city_id: BISHKEK }, CITY_RIGHTS)

async function call(fake: ReturnType<typeof fakeAdmin>, body: unknown) {
  const request = new Request('https://x/functions/v1/curator-invite', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer token' },
    body: JSON.stringify(body),
  })
  const response = await createHandler(fake as unknown as Admin)(request)
  return [response.status, await response.json()] as const
}

const NEW_CITY_ADMIN = {
  action: 'create',
  role: 'city_admin',
  full_name: 'Админ Бишкека',
  email: 'city@example.test',
  city_id: BISHKEK,
  origin: ORIGIN,
}

Deno.test('админ города: заводит админ сети, с городом и ролью city_admin', async () => {
  const fake = network()
  const [status, body] = await call(fake, NEW_CITY_ADMIN)
  assertEquals(status, 200)
  assertEquals(body.city_admin_id, NEW_ID)
  const profile = fake.log.find((x) => x.startsWith('insert:profiles:'))!
  assertEquals(JSON.parse(profile.slice('insert:profiles:'.length)), {
    id: NEW_ID,
    role: 'city_admin',
    full_name: 'Админ Бишкека',
    email: 'city@example.test',
    city_id: BISHKEK,
  })
})

Deno.test('админ города: без города не заводится', async () => {
  const fake = network()
  const [status, body] = await call(fake, { ...NEW_CITY_ADMIN, city_id: null })
  assertEquals([status, body.error], [400, 'city_required'])
  assertEquals(fake.log, [])
})

Deno.test('админ города: другого админа города не заводит, куратор — тоже', async () => {
  for (const fake of [
    cityAdmin(),
    fakeAdmin({ role: 'curator', status: 'active', city_id: BISHKEK }, [
      'curator:team.agents.manage',
    ]),
  ]) {
    const [status] = await call(fake, NEW_CITY_ADMIN)
    assertEquals(status, 403)
    assertEquals(fake.log, [])
  }
})

Deno.test('админ города: новую ссылку админу города выпускает только админ сети', async () => {
  const link = { action: 'link', role: 'city_admin', city_admin_id: TARGET, origin: ORIGIN }
  const fake = network()
  fake.target = { email: 't@example.test', role: 'city_admin', status: 'active', city_id: OSH }
  const [status, body] = await call(fake, link)
  assertEquals([status, body.city_admin_id], [200, TARGET])
  const own = cityAdmin()
  own.target = fake.target
  assertEquals((await call(own, link))[0], 403)
  // Ссылка куратору под видом админа города — «не найден».
  fake.target = { email: 'c@example.test', role: 'curator', status: 'active', city_id: OSH }
  assertEquals(await call(fake, link), [404, { error: 'not_found' }])
})

Deno.test('админ города: куратора заводит только в своём городе', async () => {
  const curator = {
    action: 'create',
    full_name: 'Куратор',
    email: 'cur@example.test',
    origin: ORIGIN,
  }
  const own = cityAdmin()
  const [status, body] = await call(own, { ...curator, city_id: BISHKEK })
  assertEquals([status, body.curator_id], [200, NEW_ID])
  const profile = own.log.find((x) => x.startsWith('insert:profiles:'))!
  assertEquals(JSON.parse(profile.slice('insert:profiles:'.length)).role, 'curator')

  const other = cityAdmin()
  assertEquals(await call(other, { ...curator, city_id: OSH }), [400, { error: 'city_required' }])
  assertEquals(other.log, [])
})

Deno.test('админ города: управляющего заводит только на локации своего города', async () => {
  const manager = {
    action: 'create',
    role: 'manager',
    full_name: 'Управляющий',
    email: 'm@example.test',
    origin: ORIGIN,
  }
  const own = cityAdmin()
  assertEquals((await call(own, { ...manager, location_ids: [LOC_B] }))[0], 200)
  for (const location_ids of [[LOC_O], [LOC_B, LOC_O]]) {
    const fake = cityAdmin()
    assertEquals(await call(fake, { ...manager, location_ids }), [
      400,
      { error: 'locations_required' },
    ])
    assertEquals(fake.log, [])
  }
  // Админ сети — на любые.
  assertEquals((await call(network(), { ...manager, location_ids: [LOC_B, LOC_O] }))[0], 200)
})

Deno.test('админ города: новая ссылка — только своим кураторам и управляющим', async () => {
  const curatorLink = { action: 'link', curator_id: TARGET, origin: ORIGIN }
  const fake = cityAdmin()
  fake.target = { email: 'c@example.test', role: 'curator', status: 'active', city_id: BISHKEK }
  assertEquals((await call(fake, curatorLink))[0], 200)
  fake.target = { email: 'c@example.test', role: 'curator', status: 'active', city_id: OSH }
  assertEquals(await call(fake, curatorLink), [404, { error: 'not_found' }])

  const managerLink = { action: 'link', role: 'manager', manager_id: TARGET, origin: ORIGIN }
  fake.target = { email: 'm@example.test', role: 'manager', status: 'active', city_id: null }
  fake.managerLocations = [LOC_O]
  assertEquals(await call(fake, managerLink), [404, { error: 'not_found' }])
  // С заведениями и в другом городе — ведает админ сети: по ссылке админ города увидел бы чужой город.
  fake.managerLocations = [LOC_O, LOC_B]
  assertEquals(await call(fake, managerLink), [404, { error: 'not_found' }])
  fake.managerLocations = [LOC_B]
  assertEquals((await call(fake, managerLink))[0], 200)
  // Ссылки выдавались только своим.
  assertEquals(fake.log.filter((x) => x.startsWith('link:')).length, 2)
})

Deno.test('админ города: без города в профиле — 403', async () => {
  const fake = fakeAdmin({ role: 'city_admin', status: 'active', city_id: null }, CITY_RIGHTS)
  const [status] = await call(fake, {
    action: 'create',
    full_name: 'Куратор',
    email: 'cur@example.test',
    city_id: BISHKEK,
    origin: ORIGIN,
  })
  assertEquals(status, 403)
})

Deno.test(
  'админ города: отключённый не заводит и не выпускает ссылки даже в своём городе',
  async () => {
    const off = () =>
      fakeAdmin({ role: 'city_admin', status: 'deactivated', city_id: BISHKEK }, CITY_RIGHTS)
    const calls = [
      {
        action: 'create',
        full_name: 'К',
        email: 'k@example.test',
        city_id: BISHKEK,
        origin: ORIGIN,
      },
      {
        action: 'create',
        role: 'manager',
        full_name: 'У',
        email: 'u@example.test',
        location_ids: [LOC_B],
        origin: ORIGIN,
      },
      { action: 'link', curator_id: TARGET, origin: ORIGIN },
    ]
    for (const body of calls) {
      const fake = off()
      fake.target = { email: 'c@example.test', role: 'curator', status: 'active', city_id: BISHKEK }
      assertEquals((await call(fake, body))[0], 403)
      assertEquals(fake.log, [])
    }
  },
)

Deno.test('админ города: чужой город в другом регистре букв — всё равно чужой', async () => {
  const fake = cityAdmin()
  const [status, body] = await call(fake, {
    action: 'create',
    full_name: 'Куратор',
    email: 'cur@example.test',
    city_id: OSH.toUpperCase(),
    origin: ORIGIN,
  })
  assertEquals([status, body.error], [400, 'city_required'])
  assertEquals(fake.log, [])
})
