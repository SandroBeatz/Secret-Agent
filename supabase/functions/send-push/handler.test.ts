import { assertEquals } from 'jsr:@std/assert@1'
import { createHandler, pushMessage, type Store, type Subscription } from './handler.ts'

const USER = '30000000-0000-0000-0000-000000000001'
const NOTE = 'b0000000-0000-0000-0000-000000000001'
const SECRET = 'test-secret'

function setup(
  options: { prefs?: Record<string, unknown> | null; type?: string; status?: string } = {},
) {
  const subs: Subscription[] = [
    { endpoint: 'https://push.test/ok', p256dh: 'k', auth: 'a' },
    { endpoint: 'https://push.test/gone', p256dh: 'k', auth: 'a' },
    { endpoint: 'https://push.test/flaky', p256dh: 'k', auth: 'a' },
  ]
  const sent: { endpoint: string; payload: string }[] = []
  const store: Store = {
    notification: async (id) =>
      id === NOTE
        ? {
            id: NOTE,
            user_id: USER,
            type: options.type ?? 'task_assigned',
            payload: { assignmentId: 'task-1', brandName: 'Нават', address: 'Советская 7' },
          }
        : null,
    profile: async () => ({
      role: 'agent',
      status: options.status ?? 'active',
      notify_prefs: (options.prefs === undefined ? {} : options.prefs) as never,
    }),
    subscriptions: async () => subs,
    removeSubscription: async (endpoint) => {
      subs.splice(
        subs.findIndex((s) => s.endpoint === endpoint),
        1,
      )
    },
  }
  const handler = createHandler(
    store,
    async (s, payload) => {
      if (s.endpoint.endsWith('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 })
      if (s.endpoint.endsWith('flaky')) throw Object.assign(new Error('busy'), { statusCode: 503 })
      sent.push({ endpoint: s.endpoint, payload })
    },
    SECRET,
  )
  const call = (body: unknown, secret = SECRET) =>
    handler(
      new Request('http://local/send-push', {
        method: 'POST',
        headers: { 'x-push-secret': secret },
        body: JSON.stringify(body),
      }),
    )
  return { call, sent, subs }
}

Deno.test('без секрета — отказ', async () => {
  const { call, sent } = setup()
  assertEquals((await call({ notification_id: NOTE }, 'wrong')).status, 401)
  assertEquals(sent.length, 0)
})

Deno.test('неверный запрос и неизвестное уведомление', async () => {
  const { call } = setup()
  assertEquals((await call({ notification_id: 'x' })).status, 400)
  assertEquals(
    (await call({ notification_id: 'b0000000-0000-0000-0000-000000000009' })).status,
    404,
  )
})

Deno.test(
  'отправляет на все подписки, недействительную удаляет, временный отказ оставляет',
  async () => {
    const { call, sent, subs } = setup()
    const response = await call({ notification_id: NOTE })
    assertEquals(await response.json(), { sent: 1, removed: 1 })
    assertEquals(
      subs.map((s) => s.endpoint),
      ['https://push.test/ok', 'https://push.test/flaky'],
    )
    const message = JSON.parse(sent[0]!.payload)
    assertEquals(message.title, 'Новое задание')
    assertEquals(message.url, '/agent/tasks/task-1')
    // На заблокированном экране нет названия заведения.
    assertEquals(JSON.stringify(message).includes('Нават'), false)
  },
)

Deno.test('пуши выключены или событие выключено — не отправляет', async () => {
  for (const prefs of [{ push: false }, { events: { task_assigned: false } }]) {
    const { call, sent } = setup({ prefs })
    assertEquals(await (await call({ notification_id: NOTE })).json(), { sent: 0, removed: 0 })
    assertEquals(sent.length, 0)
  }
})

Deno.test('событие только для колокольчика и отключённый человек — без пуша', async () => {
  assertEquals(
    (await (await setup({ type: 'report_approved' }).call({ notification_id: NOTE })).json()).sent,
    0,
  )
  assertEquals(
    (await (await setup({ status: 'deactivated' }).call({ notification_id: NOTE })).json()).sent,
    0,
  )
})

Deno.test('текст пуша по типу и ссылка по роли', () => {
  const m = pushMessage('curator', {
    id: 'n',
    type: 'report_submitted',
    payload: { assignmentId: 't' },
  })
  assertEquals(m.title, 'Отчёт ждёт проверки')
  assertEquals(m.url, '/curator/review/t')
  assertEquals(pushMessage('agent', { id: 'n', type: 'новое', payload: {} }).title, 'Тайный гость')
})

// ─── Дополнительно (tester, #28) ─────────────────────────────────────────────

type Profile = Awaited<ReturnType<Store['profile']>>

function rig(options: {
  role?: 'admin' | 'curator' | 'agent'
  type?: string
  prefs?: unknown
  profile?: Profile
  subs?: string[]
  send?: (endpoint: string) => void
  secret?: string
}) {
  const subs: Subscription[] = (options.subs ?? ['https://push.test/1']).map((endpoint) => ({
    endpoint,
    p256dh: 'k',
    auth: 'a',
  }))
  const sent: { endpoint: string; payload: string }[] = []
  const removed: string[] = []
  const store: Store = {
    notification: async (id) =>
      id === NOTE
        ? {
            id: NOTE,
            user_id: USER,
            type: options.type ?? 'task_assigned',
            payload: {
              assignmentId: 'task-1',
              brandName: 'Тестовый бренд',
              address: 'Тестовая улица 1',
              agentName: 'Тестовый Агент',
              decision: 'returned',
            },
          }
        : null,
    profile: async () =>
      options.profile !== undefined
        ? options.profile
        : {
            role: options.role ?? 'agent',
            status: 'active',
            notify_prefs: (options.prefs === undefined ? {} : options.prefs) as never,
          },
    subscriptions: async () => [...subs],
    removeSubscription: async (endpoint) => {
      removed.push(endpoint)
    },
  }
  const handler = createHandler(
    store,
    async (s, payload) => {
      options.send?.(s.endpoint)
      sent.push({ endpoint: s.endpoint, payload })
    },
    options.secret ?? SECRET,
  )
  const call = (init: { body?: string; secret?: string | null; method?: string } = {}) => {
    const headers: Record<string, string> = {}
    if (init.secret !== null) headers['x-push-secret'] = init.secret ?? SECRET
    return handler(
      new Request('http://local/send-push', {
        method: init.method ?? 'POST',
        headers,
        body:
          init.method === 'GET'
            ? undefined
            : (init.body ?? JSON.stringify({ notification_id: NOTE })),
      }),
    )
  }
  return { call, sent, removed }
}

const PUSHED: Record<'admin' | 'curator' | 'agent', string[]> = {
  admin: ['payout_received'],
  curator: ['plan_sent', 'report_submitted', 'agent_declined', 'task_overdue', 'admin_decision'],
  agent: ['task_assigned', 'deadline_soon', 'report_returned', 'payout_sent'],
}
const KINDS = [
  'plan_sent',
  'report_submitted',
  'agent_declined',
  'task_overdue',
  'admin_decision',
  'invite_expired',
  'task_assigned',
  'deadline_soon',
  'report_returned',
  'report_approved',
  'payout_sent',
  'curator_approved',
  'payout_received',
]

Deno.test(
  'все пары роль × событие: пуш только по своим событиям, со своим заголовком',
  async () => {
    for (const role of ['admin', 'curator', 'agent'] as const) {
      for (const type of KINDS) {
        // Раздел 10: «Отчёт проверен куратором» админу — в приложении; в настройках #29 —
        // переключатель пуша. Не проверяем, расхождение в отчёте.
        if (role === 'admin' && type === 'curator_approved') continue
        const { call, sent } = rig({ role, type })
        const body = await (await call()).json()
        const expected = PUSHED[role].includes(type) ? 1 : 0
        assertEquals(body, { sent: expected, removed: 0 }, `${role} × ${type}`)
        if (expected) {
          const m = JSON.parse(sent[0]!.payload)
          assertEquals(m.title === 'Тайный гость', false, `у ${type} свой заголовок`)
          assertEquals(m.tag, NOTE)
          assertEquals(
            m.url.startsWith(`/${role}`),
            true,
            `${role} × ${type} ведёт в свой раздел: ${m.url}`,
          )
          for (const secret of ['Тестовый бренд', 'Тестовая улица', 'Тестовый Агент']) {
            assertEquals(sent[0]!.payload.includes(secret), false, `${type}: без «${secret}»`)
          }
        }
      }
    }
  },
)

Deno.test('настройки с мусором не роняют функцию', async () => {
  for (const prefs of [
    'yes',
    42,
    [],
    null,
    { push: 'yes' },
    { events: 'all' },
    {
      events: null,
    },
  ]) {
    const response = await rig({ prefs }).call()
    assertEquals(response.status, 200, JSON.stringify(prefs))
  }
  // Явное false рядом с мусором выключает.
  assertEquals(await (await rig({ prefs: { push: false, events: 'x' } }).call()).json(), {
    sent: 0,
    removed: 0,
  })
})

Deno.test('нет профиля или он отключён — без пуша', async () => {
  for (const profile of [
    null,
    { role: 'agent' as const, status: 'deactivated', notify_prefs: {} },
  ]) {
    const { call, sent } = rig({ profile })
    assertEquals(await (await call()).json(), { sent: 0, removed: 0 })
    assertEquals(sent.length, 0)
  }
})

Deno.test('нет подписок — ответ без отправок', async () => {
  const { call, sent } = rig({ subs: [] })
  assertEquals(await (await call()).json(), { sent: 0, removed: 0 })
  assertEquals(sent.length, 0)
})

Deno.test('404 и 410 удаляют подписку, другие отказы и ошибки без кода — нет', async () => {
  const errors: Record<string, unknown> = {
    'https://push.test/404': Object.assign(new Error('not found'), {
      statusCode: 404,
    }),
    'https://push.test/410': Object.assign(new Error('gone'), {
      statusCode: 410,
    }),
    'https://push.test/400': Object.assign(new Error('bad'), {
      statusCode: 400,
    }),
    'https://push.test/413': Object.assign(new Error('too big'), {
      statusCode: 413,
    }),
    'https://push.test/net': new TypeError('fetch failed'),
    'https://push.test/str': '410',
    'https://push.test/code-str': Object.assign(new Error('x'), {
      statusCode: '410',
    }),
  }
  const endpoints = [...Object.keys(errors), 'https://push.test/ok']
  const { call, sent, removed } = rig({
    subs: endpoints,
    send: (endpoint) => {
      if (endpoint in errors) throw errors[endpoint]
    },
  })
  const response = await call()
  assertEquals(response.status, 200)
  assertEquals(await response.json(), { sent: 1, removed: 2 })
  assertEquals(removed.sort(), ['https://push.test/404', 'https://push.test/410'])
  // Отказ одной подписки не мешает отправке на следующую.
  assertEquals(
    sent.map((s) => s.endpoint),
    ['https://push.test/ok'],
  )
})

Deno.test('ошибка отправки null или undefined не роняет функцию', async () => {
  for (const thrown of [null, undefined]) {
    const { call, sent } = rig({
      subs: ['https://push.test/bad', 'https://push.test/ok'],
      send: (endpoint) => {
        if (endpoint.endsWith('bad')) throw thrown
      },
    })
    const response = await call()
    assertEquals(response.status, 200, `throw ${thrown}`)
    assertEquals(
      sent.map((s) => s.endpoint),
      ['https://push.test/ok'],
    )
  }
})

Deno.test('повтор того же уведомления: тот же tag, телефон покажет один пуш', async () => {
  const { call, sent } = rig({})
  await call()
  await call()
  assertEquals(sent.length, 2)
  assertEquals(JSON.parse(sent[0]!.payload).tag, JSON.parse(sent[1]!.payload).tag)
})

Deno.test('секрет: нет заголовка, пустой секрет у функции, другой регистр — отказ', async () => {
  assertEquals((await rig({}).call({ secret: null })).status, 401)
  assertEquals((await rig({}).call({ secret: '' })).status, 401)
  assertEquals((await rig({}).call({ secret: SECRET.toUpperCase() })).status, 401)
  // Функция без настроенного секрета не принимает никого, даже с пустым заголовком.
  const open = rig({ secret: '' })
  assertEquals((await open.call({ secret: '' })).status, 401)
  assertEquals((await open.call({ secret: null })).status, 401)
  assertEquals(open.sent.length, 0)
})

Deno.test('метод и тело запроса', async () => {
  assertEquals((await rig({}).call({ method: 'GET' })).status, 405)
  for (const body of ['не json', 'null', '[]', '{}', '{"notification_id": 5}', '"x"']) {
    assertEquals((await rig({}).call({ body })).status, 400, body)
  }
  // Без секрета тело даже не читается: 401 раньше 400.
  assertEquals((await rig({}).call({ body: 'не json', secret: 'wrong' })).status, 401)
})

Deno.test('длинный и http-адрес подписки передаются отправке как есть', async () => {
  const long = 'https://push.test/' + 'a'.repeat(4000)
  const { call, sent } = rig({ subs: [long, 'http://push.test/plain'] })
  assertEquals(await (await call()).json(), { sent: 2, removed: 0 })
  assertEquals(sent[0]!.endpoint, long)
})

Deno.test('админ города получает пуши админа со ссылкой в разделы админа (#42)', async () => {
  const { call, sent } = rig({
    profile: { role: 'city_admin', status: 'active', notify_prefs: {} },
    type: 'payout_received',
  })
  assertEquals(await (await call()).json(), { sent: 1, removed: 0 })
  assertEquals(JSON.parse(sent[0]!.payload).url, '/admin/payouts?status=received')
  // Событие куратора админу города не приходит, у управляющего пушей нет вовсе.
  assertEquals(
    await (
      await rig({
        profile: { role: 'city_admin', status: 'active', notify_prefs: {} },
        type: 'report_submitted',
      }).call()
    ).json(),
    { sent: 0, removed: 0 },
  )
  assertEquals(
    await (
      await rig({
        profile: { role: 'manager', status: 'active', notify_prefs: {} },
        type: 'payout_received',
      }).call()
    ).json(),
    { sent: 0, removed: 0 },
  )
})
