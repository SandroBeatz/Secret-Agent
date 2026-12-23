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
