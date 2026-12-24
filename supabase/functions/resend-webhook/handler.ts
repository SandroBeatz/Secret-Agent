// Обработчик функции resend-webhook (#40): события доставки писем от Resend.
// Подпись проверяется по схеме Svix (заголовки svix-id, svix-timestamp, svix-signature,
// секрет RESEND_WEBHOOK_SECRET вида whsec_…). Доставлено — статус письма «доставлено»,
// не доставлено — «не дошло» и уведомление админам (venue_email_event).

export interface Deps {
  secret: string | undefined
  event: (
    provider: string,
    event: 'delivered' | 'bounced',
    detail: string | null,
  ) => Promise<boolean>
  now?: () => number
}

const TOLERANCE = 5 * 60

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}

/** Подпись Svix: base64(HMAC-SHA256(ключ, «id.timestamp.тело»)). */
export async function sign(secret: string, id: string, timestamp: string, body: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    bytesOf(secret.replace(/^whsec_/, '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${body}`),
  )
  return btoa(String.fromCharCode(...new Uint8Array(mac)))
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function createHandler(deps: Deps) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
    if (!deps.secret) return new Response('not configured', { status: 503 })
    const id = request.headers.get('svix-id')
    const timestamp = request.headers.get('svix-timestamp')
    const signatures = request.headers.get('svix-signature')
    const body = await request.text()
    if (!id || !timestamp || !signatures) return new Response('missing headers', { status: 400 })
    const now = Math.floor((deps.now?.() ?? Date.now()) / 1000)
    if (!/^\d+$/.test(timestamp) || Math.abs(now - Number(timestamp)) > TOLERANCE) {
      return new Response('stale', { status: 401 })
    }
    const expected = await sign(deps.secret, id, timestamp, body)
    const ok = signatures
      .split(' ')
      .some((part) => part.startsWith('v1,') && same(part.slice(3), expected))
    if (!ok) return new Response('bad signature', { status: 401 })

    let event: { type?: string; data?: { email_id?: string; bounce?: { message?: string } } }
    try {
      event = JSON.parse(body)
    } catch {
      return new Response('bad json', { status: 400 })
    }
    const provider = event.data?.email_id
    if (!provider) return new Response('ok')
    try {
      let found = true
      if (event.type === 'email.delivered') found = await deps.event(provider, 'delivered', null)
      else if (event.type === 'email.bounced' || event.type === 'email.failed') {
        found = await deps.event(provider, 'bounced', event.data?.bounce?.message ?? event.type)
      }
      // Письма ещё нет в базе: не 2xx, чтобы Resend повторил событие.
      if (!found) return new Response('unknown email', { status: 404 })
    } catch (error) {
      console.error(error)
      return new Response('server', { status: 500 })
    }
    return new Response('ok')
  }
}
