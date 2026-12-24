import { assert, assertEquals } from 'jsr:@std/assert@1'
import { createHandler, type Deps, letter, monthName } from './handler.ts'

const REPORT = 'ee000000-0000-0000-0000-000000000001'
const REQUEST = 'f0000000-0000-0000-0000-000000000001'

const DATA = {
  month: '2026-02-01',
  location: { brand_name: 'Нават', address: 'Ахунбаева, 129' },
  summary: 'Хороший месяц <b>.',
}

type Rpc = { data: unknown; error: { code?: string; hint?: string } | null }

function setup(over: Partial<Deps> & { start?: Rpc; finish?: Rpc; pdf?: Uint8Array | null } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const sent: { headers: Record<string, string>; body: Record<string, unknown> }[] = []
  const deps: Deps = {
    db: () => ({
      rpc: (fn, args) => {
        calls.push({ fn, args })
        if (fn === 'venue_email_start') {
          return Promise.resolve(
            over.start ?? {
              data: {
                id: 'e1',
                report_id: REPORT,
                to_email: 'boss@example.com',
                status: 'sending',
              },
              error: null,
            },
          )
        }
        if (fn === 'venue_report') return Promise.resolve({ data: DATA, error: null })
        return Promise.resolve(over.finish ?? { data: { status: 'sent' }, error: null })
      },
      download: () =>
        Promise.resolve(over.pdf === undefined ? new Uint8Array([37, 80, 68, 70]) : over.pdf),
    }),
    apiKey: 're_test',
    from: 'Нават <reports@example.com>',
    testRecipient: undefined,
    fetch: (async (_url: string, init: RequestInit) => {
      sent.push({
        headers: init.headers as Record<string, string>,
        body: JSON.parse(init.body as string),
      })
      return new Response(JSON.stringify({ id: 're_123' }))
    }) as typeof fetch,
    ...over,
  }
  return { handler: createHandler(deps), calls, sent }
}

const post = (body: unknown = { report: REPORT, request: REQUEST }) =>
  new Request('http://local/send-venue-report', {
    method: 'POST',
    headers: { Authorization: 'Bearer user' },
    body: JSON.stringify(body),
  })

Deno.test('письмо управляющему с PDF, повтор защищён ключом идемпотентности', async () => {
  const { handler, calls, sent } = setup()
  const res = await handler(post())
  assertEquals(res.status, 200)
  assertEquals((await res.json()).status, 'sent')
  assertEquals(sent[0]!.headers['Idempotency-Key'], REQUEST)
  assertEquals(sent[0]!.body.to, ['boss@example.com'])
  const attachments = sent[0]!.body.attachments as { filename: string; content: string }[]
  assertEquals(attachments[0]!.filename, 'Отчёт Нават Ахунбаева, 129 2026-02.pdf')
  assertEquals(attachments[0]!.content, btoa('%PDF'))
  assertEquals(calls.at(-1), {
    fn: 'venue_email_finish',
    args: { email: 'e1', provider: 're_123', failure: null },
  })
})

Deno.test('тестовый стенд: письмо уходит на тестовый адрес, реальный — в теме', async () => {
  const { handler, sent } = setup({ testRecipient: 'qa@example.com' })
  await handler(post())
  assertEquals(sent[0]!.body.to, ['qa@example.com'])
  assert(String(sent[0]!.body.subject).includes('boss@example.com'))
})

Deno.test('без ключа — демо: письмо не уходит, отчёт отмечается отправленным', async () => {
  const { handler, calls, sent } = setup({ apiKey: undefined })
  const res = await handler(post())
  assertEquals(res.status, 200)
  assertEquals((await res.json()).demo, true)
  assertEquals(sent.length, 0)
  assertEquals(calls.at(-1), {
    fn: 'venue_email_finish',
    args: { email: 'e1', provider: `demo-${REQUEST}`, failure: null },
  })
})

Deno.test('ключ есть, отправителя нет — not_configured, не демо', async () => {
  const { handler, calls, sent } = setup({ from: undefined })
  const res = await handler(post())
  assertEquals(res.status, 503)
  assertEquals(sent.length, 0)
  assertEquals(calls.at(-1)?.args.failure, 'not_configured')
})

Deno.test('имя вложения без запрещённых символов', () => {
  const l = letter({ ...DATA, location: { brand_name: 'Нават', address: 'Ахунбаева, 129/1' } })
  assertEquals(l.filename, 'Отчёт Нават Ахунбаева, 129 1 2026-02.pdf')
})

Deno.test('Resend ответил ошибкой — send_failed, отчёт не отмечается', async () => {
  const { handler, calls } = setup({
    fetch: (async () =>
      new Response(JSON.stringify({ message: 'domain not verified' }), {
        status: 403,
      })) as typeof fetch,
  })
  assertEquals((await handler(post())).status, 502)
  assertEquals(calls.at(-1)?.args.provider, null)
  assert(String(calls.at(-1)?.args.failure).includes('domain not verified'))
})

Deno.test('повтор того же запроса после отправки — без второго письма', async () => {
  const { handler, sent } = setup({
    start: {
      data: { id: 'e1', report_id: REPORT, to_email: 'b@example.com', status: 'sent' },
      error: null,
    },
  })
  assertEquals((await handler(post())).status, 200)
  assertEquals(sent.length, 0)
})

Deno.test('уже отправляется, не готов, нет PDF, нет прав, плохой запрос', async () => {
  assertEquals(
    (
      await setup({ start: { data: null, error: { code: '23505', hint: 'sending' } } }).handler(
        post(),
      )
    ).status,
    409,
  )
  assertEquals(
    (
      await setup({ start: { data: null, error: { code: '23514', hint: 'not_ready' } } }).handler(
        post(),
      )
    ).status,
    409,
  )
  assertEquals(
    (await setup({ start: { data: null, error: { code: '42501' } } }).handler(post())).status,
    403,
  )
  const noPdf = setup({ pdf: null })
  assertEquals((await noPdf.handler(post())).status, 400)
  assertEquals(noPdf.sent.length, 0)
  assertEquals((await setup().handler(post({ report: 'x', request: REQUEST }))).status, 400)
})

Deno.test('текст письма: экранирование, месяц, без агента', () => {
  const l = letter(DATA)
  assertEquals(monthName('2026-02-01'), 'февраль 2026')
  assert(l.subject.includes('Нават, Ахунбаева, 129 — февраль 2026'))
  assert(l.html.includes('&#60;b&#62;'))
  assert(!l.html.includes('<b>'))
})
