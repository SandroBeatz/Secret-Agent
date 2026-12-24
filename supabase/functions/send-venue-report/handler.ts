// Обработчик функции send-venue-report (#40): письмо с PDF отчёта управляющему через Resend.
//
// POST { report, request } с токеном админа. PDF браузер заранее кладёт в хранилище
// venue-pdfs/<report>/<request>.pdf. Всё идёт от имени пользователя: права проверяет база.
// 1. venue_email_start: запись письма; тот же request — та же запись (двойное нажатие).
// 2. Письмо через Resend с Idempotency-Key = request: повтор не отправит второе письмо.
// 3. venue_email_finish: успех отмечает отчёт отправленным, сбой записывается.
// На тестовом стенде (EMAIL_TEST_RECIPIENT) все письма уходят на тестовый адрес.
//
// Ответ: { status, report? } или { error: '<код>' }. Тексты для людей — в src/i18n/ru.ts.

export interface DbError {
  code?: string
  hint?: string
  message?: string
}

/** Клиент базы от имени пользователя. В тестах — подделка. */
export interface UserDb {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: DbError | null }>
  download(path: string): Promise<Uint8Array | null>
}

export interface Deps {
  db: (token: string) => UserDb
  /** Ключ и отправитель Resend. Нет — отправка недоступна. */
  apiKey: string | undefined
  from: string | undefined
  /** Тестовый стенд: все письма — на этот адрес. */
  testRecipient: string | undefined
  fetch: typeof fetch
}

interface EmailRow {
  id: string
  report_id: string
  to_email: string
  status: 'sending' | 'sent' | 'delivered' | 'bounced' | 'failed'
}

interface ReportData {
  month: string
  location: { brand_name: string; address: string }
  summary: string | null
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })

const fail = (status: number, error: string) => reply(status, { error })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function dbFailure(error: DbError) {
  if (error.code === '42501') return fail(403, 'forbidden')
  if (error.code === 'P0002') return fail(404, 'not_found')
  if (error.hint === 'sending') return fail(409, 'sending')
  if (error.hint === 'not_ready') return fail(409, 'not_ready')
  if (error.hint === 'no_email') return fail(409, 'no_email')
  if (error.code === 'PGRST301') return fail(401, 'unauthorized')
  return fail(500, 'server')
}

const MONTHS = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
]

/** «2026-02-01» → «февраль 2026» (как formatMonth на экране). */
export function monthName(month: string): string {
  const [year, mon] = month.slice(0, 7).split('-').map(Number)
  return `${MONTHS[(mon ?? 1) - 1]} ${year}`
}

const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

/** Тема, текст и имя файла письма. Имени агента нет: его нет и в отчёте. */
export function letter(report: ReportData) {
  const place = `${report.location.brand_name}, ${report.location.address}`
  const month = monthName(report.month)
  const summary = report.summary?.trim()
  return {
    subject: `Отчёт «Тайный гость»: ${place} — ${month}`,
    html: [
      '<p>Здравствуйте!</p>',
      `<p>Во вложении — отчёт «Тайный гость» по заведению ${escape(place)} за ${escape(month)}.</p>`,
      summary ? `<p>${escape(summary).replace(/\n/g, '<br>')}</p>` : '',
      '<p>Это письмо отправлено автоматически, отвечать на него не нужно.</p>',
    ].join(''),
    // Как при скачивании (venuePdfName): без символов, запрещённых в именах файлов.
    filename:
      `Отчёт ${report.location.brand_name} ${report.location.address} ${report.month.slice(0, 7)}`
        .replace(/[\\/:*?"<>|\n\r\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .concat('.pdf'),
  }
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

export function createHandler(deps: Deps) {
  async function send(token: string, report: string, request: string) {
    const db = deps.db(token)
    const started = await db.rpc('venue_email_start', { report, request })
    if (started.error) return dbFailure(started.error)
    const email = started.data as EmailRow
    // Повтор того же запроса: письмо уже отправлено или отправляется.
    if (email.status !== 'sending') {
      return email.status === 'failed' ? fail(502, 'send_failed') : reply(200, { status: 'sent' })
    }

    const finish = async (provider: string | null, failure: string | null) =>
      db.rpc('venue_email_finish', { email: email.id, provider, failure })

    const read = await db.rpc('venue_report', { report })
    if (read.error) {
      await finish(null, 'report')
      return dbFailure(read.error)
    }
    const pdf = await db.download(`${report}/${request}.pdf`)
    if (!pdf) {
      await finish(null, 'no_pdf')
      return fail(400, 'no_pdf')
    }

    // Без ключа Resend — демо-режим (проект для презентации): письмо не уходит, но попытка
    // записана с id «demo-…», отчёт отмечается отправленным, как после настоящего письма.
    if (!deps.apiKey) {
      const done = await finish(`demo-${request}`, null)
      if (done.error) return dbFailure(done.error)
      return reply(200, { status: 'sent', report: done.data, demo: true })
    }

    // Ключ есть, а адреса отправителя нет — ошибка настройки, а не демо.
    if (!deps.from) {
      await finish(null, 'not_configured')
      return fail(503, 'not_configured')
    }
    const content = letter(read.data as ReportData)
    const to = deps.testRecipient || email.to_email
    let response: Response
    try {
      response = await deps.fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deps.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': request,
        },
        body: JSON.stringify({
          from: deps.from,
          to: [to],
          subject: deps.testRecipient
            ? `[тест, управляющему: ${email.to_email}] ${content.subject}`
            : content.subject,
          html: content.html,
          attachments: [{ filename: content.filename, content: base64(pdf) }],
        }),
        signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      console.error('resend', error)
      await finish(null, 'network')
      return fail(502, 'send_failed')
    }
    const body = (await response.json().catch(() => null)) as {
      id?: string
      message?: string
    } | null
    if (!response.ok || !body?.id) {
      console.error('resend', response.status, body)
      await finish(null, `resend ${response.status}: ${body?.message ?? ''}`)
      return fail(502, 'send_failed')
    }
    const done = await finish(body.id, null)
    if (done.error) return dbFailure(done.error)
    return reply(200, { status: 'sent', report: done.data })
  }

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
    if (request.method !== 'POST') return fail(405, 'method_not_allowed')
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return fail(401, 'unauthorized')
    let body: Record<string, unknown>
    try {
      body = await request.json()
    } catch {
      return fail(400, 'bad_request')
    }
    const report = typeof body.report === 'string' ? body.report : ''
    const requestId = typeof body.request === 'string' ? body.request : ''
    if (!UUID.test(report) || !UUID.test(requestId)) return fail(400, 'bad_request')
    try {
      return await send(token, report, requestId)
    } catch (error) {
      console.error(error)
      return fail(500, 'server')
    }
  }
}
