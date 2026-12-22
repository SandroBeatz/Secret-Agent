import { assertEquals } from 'jsr:@std/assert@1'
import { type Admin, clientAddress, createHandler } from './handler.ts'

const CODE = 'ABCD-EFGH-JKMN-PQRS'
const AGENT = '30000000-0000-0000-0000-000000000001'
const CURATOR = '20000000-0000-0000-0000-000000000001'

type Answer = { data?: unknown; error?: { code?: string; message?: string } | null }

/** Подделка клиента service_role: ответы rpc по имени, журнал вызовов. */
function fakeAdmin(rpc: Record<string, Answer | ((args: Record<string, unknown>) => Answer)> = {}) {
  const log: string[] = []
  const answer = (a: Answer) => ({ data: a.data ?? null, error: a.error ?? null })
  const admin = {
    log,
    authUpdate: { error: null } as Answer,
    profileInsert: { error: null } as Answer,
    phoneTaken: false,
    rpc(name: string, args: Record<string, unknown>) {
      log.push(`rpc:${name}`)
      const r = rpc[name] ?? (name === 'note_invite_attempt' ? { data: true } : {})
      return Promise.resolve(answer(typeof r === 'function' ? r(args) : r))
    },
    from(table: string) {
      const query = {
        select: () => query,
        eq: (column: string) => {
          log.push(`from:${table}.${column}`)
          return query
        },
        maybeSingle: () =>
          Promise.resolve({ data: admin.phoneTaken ? { id: 'x' } : null, error: null }),
        single: () => Promise.resolve({ data: { city_id: 'c1' }, error: null }),
        insert: (row: unknown) => {
          log.push(`insert:${table}:${JSON.stringify(row)}`)
          return Promise.resolve(answer(admin.profileInsert))
        },
      }
      return query
    },
    auth: {
      getUser: (token: string) =>
        Promise.resolve({ data: { user: token === 'curator-token' ? { id: CURATOR } : null } }),
      admin: {
        createUser: (attrs: { email: string }) => {
          log.push(`createUser:${attrs.email}`)
          return Promise.resolve({ data: { user: { id: AGENT } }, error: null })
        },
        updateUserById: (id: string, attrs: { email: string }) => {
          log.push(`updateUser:${id}:${attrs.email}`)
          return Promise.resolve({ data: {}, error: admin.authUpdate.error ?? null })
        },
        deleteUser: (id: string) => {
          log.push(`deleteUser:${id}`)
          return Promise.resolve({ data: {}, error: null })
        },
      },
    },
  }
  return admin
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request('https://x/functions/v1/agent-invite', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function call(admin: ReturnType<typeof fakeAdmin>, body: unknown, headers = {}) {
  const response = await createHandler(admin as unknown as Admin)(post(body, headers))
  return [response.status, await response.json()] as const
}

const VALID_INFO = {
  data: [
    {
      status: 'valid',
      agent_id: AGENT,
      full_name: 'Агент',
      phone: '+996000000001',
      curator_name: 'Куратор',
      city_name: 'Бишкек',
    },
  ],
}
const ACCEPT = {
  action: 'accept',
  code: CODE,
  full_name: ' Арсен ',
  phone: '0555 12 34 56',
  password: 'long-enough',
}

Deno.test('адрес клиента: заголовок прокси важнее цепочки, из цепочки — последний', () => {
  const r = (h: Record<string, string>) => new Request('https://x', { headers: h })
  assertEquals(
    clientAddress(r({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '9.9.9.9' })),
    '1.1.1.1',
  )
  assertEquals(clientAddress(r({ 'x-forwarded-for': '6.6.6.6, 2.2.2.2' })), '2.2.2.2')
  assertEquals(clientAddress(r({})), 'unknown')
})

Deno.test('accept: порядок шагов и ответ с телефоном для входа', async () => {
  const admin = fakeAdmin({ agent_invite_info: VALID_INFO, consume_agent_invite: { data: AGENT } })
  const [status, body] = await call(admin, ACCEPT, { 'x-forwarded-for': '5.5.5.5' })
  assertEquals([status, body], [200, { phone: '+996555123456' }])
  assertEquals(admin.log, [
    'rpc:note_invite_attempt',
    'rpc:note_invite_attempt',
    'rpc:agent_invite_info',
    'rpc:consume_agent_invite',
    `updateUser:${AGENT}:996555123456@agent.invalid`,
    'rpc:revoke_agent_sessions',
  ])
})

Deno.test('accept: Auth отказал — ссылка и профиль возвращаются, ошибка у поля', async () => {
  for (const [code, expected] of [
    ['weak_password', [400, 'password_weak']],
    ['email_exists', [409, 'phone_taken']],
  ] as const) {
    const admin = fakeAdmin({
      agent_invite_info: VALID_INFO,
      consume_agent_invite: { data: AGENT },
    })
    admin.authUpdate = { error: { code } }
    const [status, body] = await call(admin, ACCEPT)
    assertEquals([status, body.error], [...expected])
    assertEquals(admin.log.at(-1), 'rpc:release_agent_invite')
  }
})

Deno.test('accept: ссылка недействительна, занятый номер, гонка, сбой базы', async () => {
  for (const status of ['used', 'expired', 'not_found']) {
    const admin = fakeAdmin({ agent_invite_info: { data: [{ status }] } })
    assertEquals(await call(admin, ACCEPT), [410, { error: status }])
    assertEquals(admin.log.includes('rpc:consume_agent_invite'), false)
  }
  const taken = fakeAdmin({
    agent_invite_info: VALID_INFO,
    consume_agent_invite: { error: { code: '23505' } },
  })
  assertEquals(await call(taken, ACCEPT), [409, { error: 'phone_taken' }])
  const race = fakeAdmin({
    agent_invite_info: VALID_INFO,
    consume_agent_invite: { error: { code: 'P0002' } },
  })
  assertEquals(await call(race, ACCEPT), [410, { error: 'used' }])
  const broken = fakeAdmin({ agent_invite_info: { error: { message: 'db down' } } })
  assertEquals(await call(broken, ACCEPT), [500, { error: 'server_error' }])
})

Deno.test('accept: проверка полей до базы', async () => {
  const admin = fakeAdmin()
  assertEquals((await call(admin, { ...ACCEPT, phone: '0555 12 34 5' }))[1], {
    error: 'phone_invalid',
  })
  assertEquals((await call(admin, { ...ACCEPT, password: '1234567' }))[1], {
    error: 'password_short',
  })
  assertEquals((await call(admin, { ...ACCEPT, full_name: '  ' }))[1], { error: 'name_required' })
  assertEquals((await call(admin, { ...ACCEPT, code: 'короткий' }))[1], { error: 'not_found' })
  assertEquals(admin.log.includes('rpc:agent_invite_info'), false)
})

Deno.test('лимит: по адресу и отдельно по коду ссылки', async () => {
  const byAddress = fakeAdmin({ note_invite_attempt: { data: false } })
  assertEquals(await call(byAddress, { action: 'info', code: CODE }), [
    429,
    { error: 'rate_limited' },
  ])
  const byCode = fakeAdmin({
    note_invite_attempt: (args) => ({ data: !String(args.who).startsWith('code:') }),
  })
  assertEquals(await call(byCode, ACCEPT), [429, { error: 'rate_limited' }])
})

Deno.test('info: для недействительной ссылки — только статус, без имени и телефона', async () => {
  const admin = fakeAdmin({
    agent_invite_info: { data: [{ status: 'expired', full_name: 'X', phone: '+1' }] },
  })
  assertEquals(await call(admin, { action: 'info', code: CODE }), [200, { status: 'expired' }])
})

Deno.test('issue и create требуют вход; чужой агент и плохой id отклоняются', async () => {
  assertEquals(await call(fakeAdmin(), { action: 'issue', agent_id: AGENT }), [
    401,
    { error: 'unauthorized' },
  ])
  const auth = { authorization: 'Bearer curator-token' }
  assertEquals(await call(fakeAdmin(), { action: 'issue', agent_id: 'abc' }, auth), [
    400,
    { error: 'bad_request' },
  ])
  const foreign = fakeAdmin({ issue_agent_invite: { error: { code: '42501' } } })
  assertEquals(await call(foreign, { action: 'issue', agent_id: AGENT }, auth), [
    403,
    { error: 'forbidden' },
  ])
  const off = fakeAdmin({ issue_agent_invite: { error: { code: '23514' } } })
  assertEquals(await call(off, { action: 'issue', agent_id: AGENT }, auth), [
    409,
    { error: 'agent_deactivated' },
  ])
})

Deno.test('create: заводит пользователя и профиль, при ошибке профиля откатывает', async () => {
  const auth = { authorization: 'Bearer curator-token' }
  const ok = fakeAdmin({
    can_create_agent: { data: true },
    issue_agent_invite: { data: '2027-01-01' },
  })
  const [status, body] = await call(
    ok,
    { action: 'create', full_name: 'Тимур', phone: '+996 555 00 00 06' },
    auth,
  )
  assertEquals(status, 200)
  assertEquals(body.agent_id, AGENT)
  assertEquals(ok.log.includes('createUser:996555000006@agent.invalid'), true)

  const denied = fakeAdmin({ can_create_agent: { data: false } })
  assertEquals(
    (await call(denied, { action: 'create', full_name: 'Т', phone: '0555000006' }, auth))[0],
    403,
  )

  const taken = fakeAdmin({ can_create_agent: { data: true } })
  taken.phoneTaken = true
  assertEquals(await call(taken, { action: 'create', full_name: 'Т', phone: '0555000006' }, auth), [
    409,
    { error: 'phone_taken' },
  ])

  const broken = fakeAdmin({ can_create_agent: { data: true } })
  broken.profileInsert = { error: { code: '23505' } }
  assertEquals(
    await call(broken, { action: 'create', full_name: 'Т', phone: '0555000006' }, auth),
    [409, { error: 'phone_taken' }],
  )
  assertEquals(broken.log.at(-1), `deleteUser:${AGENT}`)
})

Deno.test('не POST и не JSON', async () => {
  const handler = createHandler(fakeAdmin() as unknown as Admin)
  assertEquals((await handler(new Request('https://x', { method: 'GET' }))).status, 405)
  assertEquals((await handler(new Request('https://x', { method: 'OPTIONS' }))).status, 200)
  const bad = await handler(new Request('https://x', { method: 'POST', body: '{' }))
  assertEquals(bad.status, 400)
})

Deno.test('сбой учёта попыток — ошибка сервера, а не «слишком много попыток»', async () => {
  const admin = fakeAdmin({ note_invite_attempt: { error: { message: 'db down' } } })
  assertEquals(await call(admin, { action: 'info', code: CODE }), [500, { error: 'server_error' }])
})
