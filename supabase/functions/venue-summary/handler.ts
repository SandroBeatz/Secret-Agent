// Обработчик функции venue-summary (#39): черновик резюме и рекомендаций отчёта заведению.
// ИИ ничего не отправляет и не сохраняет: текст возвращается админу, он правит и отмечает
// «Текст проверен».
//
// POST { report } с токеном пользователя. Права проверяет база: отчёт читается функцией
// venue_report от имени пользователя, а генерацию учитывает ai_usage_take (лимит на сутки).
//
// Ответ: { summary, recommendations } или { error: '<код>' }. Тексты для людей — в src/i18n/ru.ts.

import { demoSummary } from './demo.ts'
import { INSTRUCTIONS, parseOutput, SCHEMA, summaryInput, type SummaryReport } from './prompt.ts'

/** Клиент базы от имени пользователя. В тестах — подделка. */
export interface UserDb {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { code?: string; hint?: string } | null }>
}

export interface Deps {
  /** Клиент с токеном из запроса. */
  db: (token: string) => UserDb
  /** Ключ OpenAI. Нет — генерация недоступна, текст пишут вручную. */
  apiKey: string | undefined
  model: string
  fetch: typeof fetch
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

function dbFailure(error: { code?: string; hint?: string }) {
  if (error.code === '42501') return fail(403, 'forbidden')
  if (error.code === 'P0002') return fail(404, 'not_found')
  if (error.hint === 'sent') return fail(409, 'sent')
  if (error.code === 'PGRST301' || error.code === '401') return fail(401, 'unauthorized')
  return fail(500, 'server')
}

/** Текст ответа Responses API. */
function outputText(body: unknown): string {
  const output = (
    body as { output?: { type?: string; content?: { type?: string; text?: string }[] }[] }
  )?.output
  return (output ?? [])
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content ?? [])
    .filter((c) => c.type === 'output_text')
    .map((c) => c.text ?? '')
    .join('')
}

export function createHandler(deps: Deps) {
  async function generate(token: string, id: string) {
    const db = deps.db(token)
    const read = await db.rpc('venue_report', { report: id })
    if (read.error) return dbFailure(read.error)
    const report = read.data as SummaryReport | null
    if (!report) return fail(404, 'not_found')
    if (report.status === 'sent') return fail(409, 'sent')
    const taken = await db.rpc('ai_usage_take', { report: id })
    if (taken.error) return dbFailure(taken.error)
    if (taken.data !== true) return fail(429, 'limit')
    // Без ключа — демо-режим: шаблонный текст по данным отчёта, OpenAI не вызывается.
    if (!deps.apiKey) return reply(200, demoSummary(summaryInput(report)))

    let response: Response
    try {
      response = await deps.fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${deps.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: deps.model,
          store: false,
          // С запасом: у рассуждающих моделей сюда входят и рассуждения.
          max_output_tokens: 4000,
          input: [
            { role: 'system', content: INSTRUCTIONS },
            { role: 'user', content: JSON.stringify(summaryInput(report)) },
          ],
          text: {
            format: { type: 'json_schema', name: 'venue_summary', schema: SCHEMA, strict: true },
          },
        }),
        signal: AbortSignal.timeout(60_000),
      })
    } catch (error) {
      console.error('openai', error)
      return fail(502, 'ai_failed')
    }
    if (!response.ok) {
      console.error('openai', response.status, await response.text().catch(() => ''))
      return fail(502, 'ai_failed')
    }
    const parsed = parseOutput(outputText(await response.json().catch(() => null)))
    if (!parsed) return fail(502, 'ai_failed')
    return reply(200, parsed)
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
    const id = typeof body.report === 'string' ? body.report : ''
    if (!UUID.test(id)) return fail(400, 'bad_request')
    try {
      return await generate(token, id)
    } catch (error) {
      console.error(error)
      return fail(500, 'server')
    }
  }
}
