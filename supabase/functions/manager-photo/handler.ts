// Фото отчёта для управляющего заведения (#41). Путь в хранилище содержит id задания и агента,
// поэтому управляющий его не получает: функция сама проверяет, что фото есть в отправленном
// отчёте его заведения, и отдаёт байты.
//
// POST { report, photo } с токеном пользователя. Права проверяет база: manager_report от имени
// пользователя отдаёт снимок только своего отправленного отчёта, скрытых фото в нём нет.
//
// Ответ: JPEG (application/octet-stream) или { error: '<код>' }.

export interface Deps {
  /** Отчёт управляющему от имени пользователя. */
  report: (
    token: string,
    id: string,
  ) => PromiseLike<{ data: unknown; error: { code?: string } | null }>
  /** Файл фото по id, с правами сервиса. null — фото нет. */
  photo: (id: string) => Promise<Blob | null>
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const fail = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Есть ли фото в снимке отчёта. */
function inReport(snapshot: unknown, photo: string) {
  const notes = (snapshot as { notes?: { photos?: { id?: string }[] }[] } | null)?.notes ?? []
  return notes.some((n) => (n.photos ?? []).some((p) => p.id === photo))
}

export function createHandler(deps: Deps) {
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
    const photo = typeof body.photo === 'string' ? body.photo : ''
    if (!UUID.test(report) || !UUID.test(photo)) return fail(400, 'bad_request')
    try {
      const read = await deps.report(token, report)
      if (read.error) {
        if (read.error.code === 'PGRST301' || read.error.code === '401')
          return fail(401, 'unauthorized')
        // Чужой, неотправленный или несуществующий отчёт — одинаково «не найдено».
        if (read.error.code === 'P0002' || read.error.code === '42501')
          return fail(404, 'not_found')
        return fail(500, 'server')
      }
      if (!inReport(read.data, photo)) return fail(404, 'not_found')
      const file = await deps.photo(photo)
      if (!file) return fail(404, 'not_found')
      return new Response(file, {
        headers: {
          ...cors,
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'private, max-age=3600',
        },
      })
    } catch (error) {
      console.error(error)
      return fail(500, 'server')
    }
  }
}
