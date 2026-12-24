import { assertEquals } from 'jsr:@std/assert@1'
import { createHandler, type Deps } from './handler.ts'

const REPORT = '11111111-1111-4111-8111-111111111111'
const PHOTO = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'

function setup(over: Partial<Deps> = {}) {
  const calls: string[] = []
  const handler = createHandler({
    report: (token, id) => {
      calls.push(`report:${token}:${id}`)
      return Promise.resolve({ data: { notes: [{ photos: [{ id: PHOTO }] }] }, error: null })
    },
    photo: (id) => {
      calls.push(`photo:${id}`)
      return Promise.resolve(new Blob([new Uint8Array([1, 2, 3])]))
    },
    ...over,
  })
  return { handler, calls }
}

const post = (body: unknown, token: string | null = 'tok') =>
  new Request('http://x', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  })

Deno.test('отдаёт байты фото из своего отчёта', async () => {
  const { handler, calls } = setup()
  const res = await handler(post({ report: REPORT, photo: PHOTO }))
  assertEquals(res.status, 200)
  assertEquals(res.headers.get('Content-Type'), 'application/octet-stream')
  assertEquals(new Uint8Array(await res.arrayBuffer()), new Uint8Array([1, 2, 3]))
  assertEquals(calls, [`report:tok:${REPORT}`, `photo:${PHOTO}`])
})

Deno.test('фото не из отчёта — 404, файл не читается', async () => {
  const { handler, calls } = setup()
  const res = await handler(post({ report: REPORT, photo: OTHER }))
  assertEquals(res.status, 404)
  assertEquals(calls, [`report:tok:${REPORT}`])
})

Deno.test('чужой или неотправленный отчёт — 404', async () => {
  const { handler, calls } = setup({
    report: () => Promise.resolve({ data: null, error: { code: 'P0002' } }),
  })
  const res = await handler(post({ report: REPORT, photo: PHOTO }))
  assertEquals(res.status, 404)
  assertEquals(calls, [])
})

Deno.test('без токена — 401', async () => {
  const { handler } = setup()
  assertEquals((await handler(post({ report: REPORT, photo: PHOTO }, null))).status, 401)
})

Deno.test('неверные id — 400', async () => {
  const { handler } = setup()
  assertEquals((await handler(post({ report: 'x', photo: PHOTO }))).status, 400)
  assertEquals((await handler(post({ report: REPORT }))).status, 400)
})

Deno.test('файла нет — 404', async () => {
  const { handler } = setup({ photo: () => Promise.resolve(null) })
  assertEquals((await handler(post({ report: REPORT, photo: PHOTO }))).status, 404)
})
