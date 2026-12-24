import { assertEquals } from 'jsr:@std/assert@1'
import { createHandler, sign } from './handler.ts'

const SECRET = 'whsec_' + btoa('test-secret-key-0123456789')
const NOW = 1_800_000_000_000

function setup(secret: string | undefined = SECRET) {
  const events: unknown[][] = []
  const handler = createHandler({
    secret,
    event: (...args) => {
      events.push(args)
      return Promise.resolve(args[0] !== 're_unknown')
    },
    now: () => NOW,
  })
  return { handler, events }
}

async function post(body: unknown, opts: { ts?: number; signature?: string } = {}) {
  const text = JSON.stringify(body)
  const ts = String(opts.ts ?? NOW / 1000)
  const signature = opts.signature ?? `v1,${await sign(SECRET, 'msg_1', ts, text)}`
  return new Request('http://local/resend-webhook', {
    method: 'POST',
    headers: { 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': signature },
    body: text,
  })
}

Deno.test('доставлено и не доставлено — событие в базу', async () => {
  const { handler, events } = setup()
  assertEquals(
    (await handler(await post({ type: 'email.delivered', data: { email_id: 're_1' } }))).status,
    200,
  )
  await handler(
    await post({
      type: 'email.bounced',
      data: { email_id: 're_2', bounce: { message: 'No mailbox' } },
    }),
  )
  await handler(await post({ type: 'email.opened', data: { email_id: 're_3' } }))
  assertEquals(events, [
    ['re_1', 'delivered', null],
    ['re_2', 'bounced', 'No mailbox'],
  ])
})

Deno.test('подпись: несколько вариантов в заголовке, неверная и старая отклоняются', async () => {
  const { handler, events } = setup()
  const body = { type: 'email.delivered', data: { email_id: 're_1' } }
  const good = await sign(SECRET, 'msg_1', String(NOW / 1000), JSON.stringify(body))
  assertEquals((await handler(await post(body, { signature: `v1,AAAA v1,${good}` }))).status, 200)
  assertEquals((await handler(await post(body, { signature: 'v1,AAAA' }))).status, 401)
  assertEquals((await handler(await post(body, { ts: NOW / 1000 - 600 }))).status, 401)
  assertEquals(events.length, 1)
})

Deno.test('письма ещё нет в базе — 404, Resend повторит', async () => {
  const { handler } = setup()
  const res = await handler(
    await post({ type: 'email.delivered', data: { email_id: 're_unknown' } }),
  )
  assertEquals(res.status, 404)
})

Deno.test('без секрета — 503, без заголовков — 400', async () => {
  assertEquals((await setup('').handler(await post({}))).status, 503)
  const res = await setup().handler(new Request('http://local', { method: 'POST', body: '{}' }))
  assertEquals(res.status, 400)
})
