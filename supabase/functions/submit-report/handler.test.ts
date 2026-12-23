import { assertEquals } from 'jsr:@std/assert@1'
import { type Admin, createHandler } from './handler.ts'

const AGENT = '30000000-0000-0000-0000-000000000001'
const OTHER = '30000000-0000-0000-0000-000000000002'
const TASK = 'a0000000-0000-0000-0000-000000000001'
const REQUEST = 'b0000000-0000-0000-0000-000000000001'

type Row = Record<string, unknown>

/** Подделка клиента service_role: таблицы — массивы строк, eq фильтрует, rpc пишет в журнал. */
function fakeAdmin() {
  const state = {
    user: AGENT as string | null,
    tables: {
      assignments: [{ id: TASK, agent_id: AGENT, status: 'in_progress' }],
      reports: [
        {
          id: 'r1',
          assignment_id: TASK,
          questionnaire_version_id: 'v1',
          waiter_name: 'Айбек',
          visit_started_at: '2026-12-20T13:00:00Z',
          visit_ended_at: '2026-12-20T14:00:00Z',
          guests: 2,
          review: 'Хорошо',
          receipt_amount: 2340,
          receipt_path: `${TASK}/${AGENT}/receipt.jpg`,
        },
      ],
      questions: [
        {
          id: 'q1',
          version_id: 'v1',
          section_id: 's1',
          category_id: 'c1',
          not_applicable: 'forbidden',
          show_if_question_id: null,
          show_if_option_ids: null,
          photo: 'required',
          note_required_below: 3,
          question_options: [
            { id: 'q1-0', points: 0 },
            { id: 'q1-3', points: 3 },
          ],
        },
        {
          id: 'q2',
          version_id: 'v1',
          section_id: 's1',
          category_id: 'c1',
          not_applicable: 'exclude',
          show_if_question_id: 'q1',
          show_if_option_ids: ['q1-0'],
          photo: 'none',
          note_required_below: null,
          question_options: [{ id: 'q2-5', points: 5 }],
        },
      ],
      answers: [
        {
          report_id: 'r1',
          question_id: 'q1',
          option_id: 'q1-3',
          not_applicable: false,
          note: null,
        },
      ],
      photos: [{ report_id: 'r1', question_id: 'q1' }],
    } as Record<string, Row[]>,
    rpc: [] as { name: string; args: Row }[],
    rpcError: null as { code?: string; hint?: string } | null,
  }
  const from = (table: string) => {
    const filters: [string, unknown][] = []
    const rows = () => state.tables[table]!.filter((r) => filters.every(([k, v]) => r[k] === v))
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => (filters.push([key, value]), query),
      maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null }),
    }
    return query
  }
  const admin = {
    from,
    rpc: (name: string, args: Row) => {
      state.rpc.push({ name, args })
      return Promise.resolve(
        state.rpcError
          ? { data: null, error: state.rpcError }
          : { data: 'curator_review', error: null },
      )
    },
    auth: {
      getUser: () => Promise.resolve({ data: { user: state.user ? { id: state.user } : null } }),
    },
  }
  return { admin: admin as unknown as Admin, state }
}

function post(body: unknown, token = 'token') {
  return new Request('https://x/functions/v1/submit-report', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

const body = { assignment: TASK, request: REQUEST }

Deno.test('полный отчёт: балл считает сервер, статус меняет submit_report', async () => {
  const { admin, state } = fakeAdmin()
  const response = await createHandler(admin)(post(body))
  assertEquals(response.status, 200)
  assertEquals(await response.json(), { status: 'curator_review' })
  assertEquals(state.rpc.length, 1)
  const call = state.rpc[0]!
  assertEquals(call.name, 'submit_report')
  assertEquals(call.args.actor, AGENT)
  assertEquals(call.args.request, REQUEST)
  // q2 скрыт условием: в балл не входит.
  assertEquals([call.args.points, call.args.maximum], [3, 3])
})

Deno.test('неполный отчёт не отправляется: сервер говорит, чего не хватает', async () => {
  const { admin, state } = fakeAdmin()
  state.tables.answers = [
    { report_id: 'r1', question_id: 'q1', option_id: 'q1-0', not_applicable: false, note: ' ' },
  ]
  state.tables.photos = []
  state.tables.reports![0]!.review = ''
  state.tables.reports![0]!.receipt_path = null
  const response = await createHandler(admin)(post(body))
  assertEquals(response.status, 422)
  const json = await response.json()
  assertEquals(json.error, 'incomplete')
  // q1 ниже порога без примечания, без фото; q2 открылся и без ответа.
  assertEquals(json.missing.notes, ['q1'])
  assertEquals(json.missing.photos, ['q1'])
  assertEquals(json.missing.answers, ['q2'])
  assertEquals([json.missing.review, json.missing.receiptPhoto], [true, true])
  assertEquals(state.rpc.length, 0)
})

Deno.test('чужое задание и вход без токена — отказ', async () => {
  const { admin, state } = fakeAdmin()
  state.user = OTHER
  assertEquals((await createHandler(admin)(post(body))).status, 403)
  state.user = null
  assertEquals((await createHandler(admin)(post(body))).status, 401)
  assertEquals(state.rpc.length, 0)
})

Deno.test('отчёт не начат, срок прошёл, неверный запрос', async () => {
  const { admin, state } = fakeAdmin()
  state.rpcError = { code: '23514', hint: 'deadline_passed' }
  const late = await createHandler(admin)(post(body))
  assertEquals([late.status, (await late.json()).error], [409, 'deadline_passed'])
  state.tables.reports = []
  const empty = await createHandler(admin)(post(body))
  assertEquals([empty.status, (await empty.json()).error], [409, 'invalid_transition'])
  assertEquals(
    (await createHandler(admin)(post({ assignment: 'x', request: REQUEST }))).status,
    400,
  )
})
