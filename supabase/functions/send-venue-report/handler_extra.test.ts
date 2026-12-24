// Дополнительные проверки send-venue-report (#40): демо-режим, повторы, сбои сети и Resend,
// коды ответов, вложение.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { createHandler, type Deps, letter, monthName } from './handler.ts'

const REPORT = 'ee000000-0000-0000-0000-000000000001'
const REQUEST = 'f0000000-0000-0000-0000-000000000001'
const DATA = {
  month: '2026-12-01',
  location: { brand_name: 'Нават', address: 'Ахунбаева, 129' },
  summary: null,
}

type Rpc = { data: unknown; error: { code?: string; hint?: string } | null }
type Status = 'sending' | 'sent' | 'delivered' | 'bounced' | 'failed'

function setup(
  over: Partial<Deps> & {
    status?: Status
    start?: Rpc
    read?: Rpc
    finish?: Rpc
    pdf?: Uint8Array | null
  } = {},
) {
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
                status: over.status ?? 'sending',
              },
              error: null,
            },
          )
        }
        if (fn === 'venue_report') return Promise.resolve(over.read ?? { data: DATA, error: null })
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

const post = (body: unknown = { report: REPORT, request: REQUEST }, token: string | null = 'u') =>
  new Request('http://local/send-venue-report', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const finishes = (calls: { fn: string; args: Record<string, unknown> }[]) =>
  calls.filter((c) => c.fn === 'venue_email_finish').map((c) => c.args)

Deno.test('демо и тестовый стенд: письмо не уходит никуда, отчёт отмечается', async () => {
  const { handler, calls, sent } = setup({ apiKey: undefined, testRecipient: 'qa@example.com' })
  const res = await handler(post())
  assertEquals(res.status, 200)
  const body = await res.json()
  assertEquals(body.status, 'sent')
  assertEquals(body.demo, true)
  assertEquals(body.report, { status: 'sent' })
  assertEquals(sent.length, 0)
  assertEquals(finishes(calls), [{ email: 'e1', provider: `demo-${REQUEST}`, failure: null }])
})

Deno.test('демо без PDF: отчёт не отмечается отправленным, попытка — сбой no_pdf', async () => {
  const { handler, calls, sent } = setup({ apiKey: undefined, pdf: null })
  const res = await handler(post())
  assertEquals(res.status, 400)
  assertEquals((await res.json()).error, 'no_pdf')
  assertEquals(sent.length, 0)
  assertEquals(finishes(calls), [{ email: 'e1', provider: null, failure: 'no_pdf' }])
})

Deno.test('демо: ошибка базы на итоге — код ошибки, а не «отправлено»', async () => {
  const { handler } = setup({ apiKey: undefined, finish: { data: null, error: { code: '42501' } } })
  const res = await handler(post())
  assertEquals(res.status, 403)
  assertEquals((await res.json()).error, 'forbidden')
})

Deno.test('ключ и отправитель есть — это не демо', async () => {
  const { handler, sent } = setup()
  const body = await (await handler(post())).json()
  assertEquals(body.demo, undefined)
  assertEquals(sent.length, 1)
})

Deno.test(
  'повтор запроса по итогу: сбой — 502, отправлено/доставлено/не дошло — без письма',
  async () => {
    for (const [status, code] of [
      ['failed', 502],
      ['sent', 200],
      ['delivered', 200],
      ['bounced', 200],
    ] as const) {
      const { handler, calls, sent } = setup({ status })
      assertEquals((await handler(post())).status, code, status)
      assertEquals(sent.length, 0, status)
      assertEquals(finishes(calls), [], status)
    }
  },
)

Deno.test('повтор запроса, который ещё отправляется, — тот же ключ идемпотентности', async () => {
  const { handler, sent } = setup({ status: 'sending' })
  await handler(post())
  await handler(post())
  assertEquals(
    sent.map((s) => s.headers['Idempotency-Key']),
    [REQUEST, REQUEST],
  )
})

Deno.test('сеть до Resend упала — сбой network, отчёт не отмечается', async () => {
  const { handler, calls } = setup({
    fetch: (() => Promise.reject(new TypeError('network down'))) as typeof fetch,
  })
  const res = await handler(post())
  assertEquals(res.status, 502)
  assertEquals((await res.json()).error, 'send_failed')
  assertEquals(finishes(calls), [{ email: 'e1', provider: null, failure: 'network' }])
})

Deno.test('Resend ответил 200 без id или не JSON — сбой, отчёт не отмечается', async () => {
  for (const reply of [JSON.stringify({}), 'oops']) {
    const { handler, calls } = setup({
      fetch: (async () => new Response(reply)) as typeof fetch,
    })
    assertEquals((await handler(post())).status, 502)
    const done = finishes(calls)
    assertEquals(done.length, 1)
    assertEquals(done[0]!.provider, null)
    assert(String(done[0]!.failure).startsWith('resend 200'))
  }
})

Deno.test('отчёт не прочитался — попытка закрыта сбоем, письма нет', async () => {
  const { handler, calls, sent } = setup({ read: { data: null, error: { code: 'P0002' } } })
  const res = await handler(post())
  assertEquals(res.status, 404)
  assertEquals(sent.length, 0)
  assertEquals(finishes(calls), [{ email: 'e1', provider: null, failure: 'report' }])
})

Deno.test('ответы на ошибки старта: коды для клиента', async () => {
  const cases: [Rpc['error'], number, string][] = [
    [{ code: '23505', hint: 'sending' }, 409, 'sending'],
    [{ code: '23514', hint: 'not_ready' }, 409, 'not_ready'],
    [{ code: '23514', hint: 'no_email' }, 409, 'no_email'],
    [{ code: 'P0002' }, 404, 'not_found'],
    [{ code: '42501' }, 403, 'forbidden'],
    [{ code: 'PGRST301' }, 401, 'unauthorized'],
    [{ code: '22023' }, 500, 'server'],
  ]
  for (const [error, status, code] of cases) {
    const { handler, sent } = setup({ start: { data: null, error } })
    const res = await handler(post())
    assertEquals(res.status, status, code)
    assertEquals((await res.json()).error, code)
    assertEquals(sent.length, 0)
  }
})

Deno.test('запрос: без токена, не POST, OPTIONS, кривое тело, request не uuid', async () => {
  const { handler, calls } = setup()
  assertEquals((await handler(post(undefined, null))).status, 401)
  assertEquals((await handler(new Request('http://local', { method: 'GET' }))).status, 405)
  assertEquals((await handler(new Request('http://local', { method: 'OPTIONS' }))).status, 200)
  assertEquals((await handler(post('{oops'))).status, 400)
  assertEquals((await handler(post({ report: REPORT, request: 'x' }))).status, 400)
  assertEquals((await handler(post({ report: REPORT }))).status, 400)
  assertEquals(calls.length, 0)
})

Deno.test('большой PDF уходит без искажений', async () => {
  const pdf = new Uint8Array(200_000)
  for (let i = 0; i < pdf.length; i++) pdf[i] = (i * 31 + 7) % 256
  const { handler, sent } = setup({ pdf })
  assertEquals((await handler(post())).status, 200)
  const content = (sent[0]!.body.attachments as { content: string }[])[0]!.content
  const back = Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
  assertEquals(back, pdf)
})

Deno.test('письмо: декабрь, без резюме, переносы строк, все запрещённые в имени символы', () => {
  assertEquals(monthName('2026-12-01'), 'декабрь 2026')
  assertEquals(monthName('2027-01-01'), 'январь 2027')
  const empty = letter(DATA)
  assert(!empty.html.includes('<p></p>'))
  assert(empty.subject.endsWith('— декабрь 2026'))
  const text = letter({ ...DATA, summary: '  Первая строка\nВторая  ' })
  assert(text.html.includes('<p>Первая строка<br>Вторая</p>'))
  const odd = letter({
    ...DATA,
    location: { brand_name: 'A:B', address: 'a\\b*c?d"e<f>g|h' },
  })
  assert(!/[/\\:*?"<>|]/.test(odd.filename), odd.filename)
  assert(odd.filename.startsWith('Отчёт '))
  assert(odd.filename.endsWith(' 2026-12.pdf'))
})
