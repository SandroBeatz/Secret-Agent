// Дополнительные проверки resend-webhook (#40): email.failed, подпись и время, ошибки базы.
import { assertEquals } from 'jsr:@std/assert@1'
import { createHandler, sign } from './handler.ts'

const SECRET = 'whsec_' + btoa('another-test-secret-0123456789')
const NOW = 1_800_000_000_000

function setup(event?: (p: string) => Promise<boolean>) {
  const events: unknown[][] = []
  const handler = createHandler({
    secret: SECRET,
    event: (...args) => {
      events.push(args)
      return event ? event(args[0]) : Promise.resolve(true)
    },
    now: () => NOW,
  })
  return { handler, events }
}

async function post(text: string, opts: { ts?: string; signed?: string } = {}) {
  const ts = opts.ts ?? String(NOW / 1000)
  const signature = `v1,${await sign(SECRET, 'msg_1', ts, opts.signed ?? text)}`
  return new Request('http://local/resend-webhook', {
    method: 'POST',
    headers: { 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': signature },
    body: text,
  })
}

Deno.test('email.failed — как «не дошло», без текста причины — тип события', async () => {
  const { handler, events } = setup()
  const res = await handler(
    await post(JSON.stringify({ type: 'email.failed', data: { email_id: 're_1' } })),
  )
  assertEquals(res.status, 200)
  assertEquals(events, [['re_1', 'bounced', 'email.failed']])
})

Deno.test('известное письмо, событие ничего не меняет — 200, без повторов от Resend', async () => {
  const { handler } = setup(() => Promise.resolve(true))
  const body = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_1' } })
  assertEquals((await handler(await post(body))).status, 200)
})

Deno.test('неизвестное письмо и при «не дошло» — 404', async () => {
  const { handler } = setup(() => Promise.resolve(false))
  const body = JSON.stringify({ type: 'email.bounced', data: { email_id: 're_x', bounce: {} } })
  assertEquals((await handler(await post(body))).status, 404)
})

Deno.test('событие без email_id и посторонние события — 200, база не трогается', async () => {
  const { handler, events } = setup(() => Promise.resolve(false))
  assertEquals(
    (await handler(await post(JSON.stringify({ type: 'email.delivered', data: {} })))).status,
    200,
  )
  assertEquals(
    (
      await handler(
        await post(JSON.stringify({ type: 'email.opened', data: { email_id: 're_1' } })),
      )
    ).status,
    200,
  )
  assertEquals(events.length, 0)
})

Deno.test('ошибка базы — 500, Resend повторит', async () => {
  const { handler } = setup(() => Promise.reject(new Error('db down')))
  const body = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_1' } })
  assertEquals((await handler(await post(body))).status, 500)
})

Deno.test('подмена тела, время из будущего, нечисловое время, кривой JSON, GET', async () => {
  const { handler, events } = setup()
  const body = JSON.stringify({ type: 'email.bounced', data: { email_id: 're_1' } })
  const other = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_1' } })
  assertEquals((await handler(await post(body, { signed: other }))).status, 401)
  assertEquals((await handler(await post(body, { ts: String(NOW / 1000 + 301) }))).status, 401)
  assertEquals((await handler(await post(body, { ts: String(NOW / 1000 + 299) }))).status, 200)
  assertEquals((await handler(await post(body, { ts: '1.8e9' }))).status, 401)
  assertEquals((await handler(await post('{oops'))).status, 400)
  assertEquals((await handler(new Request('http://local', { method: 'GET' }))).status, 405)
  assertEquals(events.length, 1)
})
