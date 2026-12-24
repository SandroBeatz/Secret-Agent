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
  // q1 ниже порога без примечания; q2 открылся и без ответа. Фото не требуются:
  // photos всегда пустой, его ждёт только приложение из старого кеша.
  assertEquals(json.missing.notes, ['q1'])
  assertEquals(json.missing.photos, [])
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

// ─── tester (#23): полнота и балл на сервере ─────────────────────────────────

type Fake = ReturnType<typeof fakeAdmin>

function question(id: string, patch: Row = {}): Row {
  return {
    id,
    version_id: 'v1',
    section_id: 's1',
    category_id: 'c1',
    not_applicable: 'forbidden',
    show_if_question_id: null,
    show_if_option_ids: null,
    photo: 'none',
    note_required_below: null,
    question_options: [
      { id: `${id}-0`, points: 0 },
      { id: `${id}-3`, points: 3 },
    ],
    ...patch,
  }
}

function answer(questionId: string, patch: Row = {}): Row {
  return {
    report_id: 'r1',
    question_id: questionId,
    option_id: null,
    not_applicable: false,
    note: null,
    ...patch,
  }
}

async function run(fake: Fake) {
  const response = await createHandler(fake.admin)(post(body))
  return { status: response.status, json: await response.json() }
}

Deno.test(
  'tester: скрытый условный вопрос не требует ни ответа, ни фото, ни примечания',
  async () => {
    const fake = fakeAdmin()
    // q2 виден только при q1-0; ответ q1-3 — q2 скрыт, хотя у него обязательное фото и порог.
    Object.assign(fake.state.tables.questions![1]!, { photo: 'required', note_required_below: 5 })
    // Старый ответ на q2 остался с тех пор, когда q2 был виден: в балл не входит.
    fake.state.tables.answers!.push(answer('q2', { option_id: 'q2-5' }))
    const { status } = await run(fake)
    assertEquals(status, 200)
    assertEquals([fake.state.rpc[0]!.args.points, fake.state.rpc[0]!.args.maximum], [3, 3])
  },
)

Deno.test('tester: показанный условный вопрос входит в сумму и максимум', async () => {
  const fake = fakeAdmin()
  fake.state.tables.answers = [
    answer('q1', { option_id: 'q1-0', note: 'Не поздоровались' }),
    answer('q2', { option_id: 'q2-5' }),
  ]
  const { status } = await run(fake)
  assertEquals(status, 200)
  assertEquals([fake.state.rpc[0]!.args.points, fake.state.rpc[0]!.args.maximum], [5, 8])
})

Deno.test(
  'tester: «Неприменимо» — максимум в обоих или исключение; примечание не нужно',
  async () => {
    for (const [mode, points, maximum] of [
      ['max', 6, 6],
      ['exclude', 3, 3],
    ] as const) {
      const fake = fakeAdmin()
      fake.state.tables.questions!.push(
        question('q3', { not_applicable: mode, note_required_below: 3 }),
      )
      fake.state.tables.answers!.push(answer('q3', { not_applicable: true }))
      const { status } = await run(fake)
      assertEquals(status, 200, mode)
      assertEquals(
        [fake.state.rpc[0]!.args.points, fake.state.rpc[0]!.args.maximum],
        [points, maximum],
      )
    }
  },
)

Deno.test('tester: «Неприменимо» там, где оно запрещено, — вопрос без ответа', async () => {
  const fake = fakeAdmin()
  fake.state.tables.questions!.push(question('q3'))
  fake.state.tables.answers!.push(answer('q3', { not_applicable: true }))
  const { status, json } = await run(fake)
  assertEquals([status, json.missing.answers], [422, ['q3']])
  assertEquals(fake.state.rpc.length, 0)
})

Deno.test(
  'tester: одно примечание без варианта — не ответ; вариант чужого вопроса — не ответ',
  async () => {
    const fake = fakeAdmin()
    fake.state.tables.questions!.push(question('q3'), question('q4'))
    fake.state.tables.answers!.push(
      answer('q3', { note: 'Забыл выбрать' }),
      answer('q4', { option_id: 'q1-3' }),
    )
    const { status, json } = await run(fake)
    assertEquals(status, 422)
    assertEquals(json.missing.answers, ['q3', 'q4'])
  },
)

Deno.test('tester: примечание к низкому баллу — ниже порога нужно, на пороге нет', async () => {
  const fake = fakeAdmin()
  // q1: порог 3, обязательное фото есть. q1-0 ниже порога.
  fake.state.tables.answers = [answer('q1', { option_id: 'q1-0', note: '  ' })]
  fake.state.tables.questions!.pop()
  const low = await run(fake)
  assertEquals([low.status, low.json.missing.notes], [422, ['q1']])
  fake.state.tables.answers = [answer('q1', { option_id: 'q1-0', note: 'Не поздоровались' })]
  assertEquals((await run(fake)).status, 200)
})

Deno.test('фото отправку не задерживают: «Всегда фото» без снимков — отчёт уходит', async () => {
  const fake = fakeAdmin()
  // q1 с правилом «Всегда» (required), фото у отчёта нет совсем.
  fake.state.tables.photos = []
  const { status } = await run(fake)
  assertEquals(status, 200)
  assertEquals(fake.state.rpc.length, 1)
})

Deno.test('tester: сумма чека 0 или пусто — не отправляется; 1 сом — можно', async () => {
  for (const [amount, expected] of [
    [0, 422],
    [null, 422],
    [1, 200],
    [2001, 200],
  ] as const) {
    const fake = fakeAdmin()
    fake.state.tables.reports![0]!.receipt_amount = amount
    const { status, json } = await run(fake)
    assertEquals(status, expected, String(amount))
    if (expected === 422) assertEquals(json.missing.receiptAmount, true)
  }
})

Deno.test('tester: данные визита обязательны — официант, время, гости', async () => {
  for (const field of ['waiter_name', 'visit_started_at', 'visit_ended_at', 'guests']) {
    const fake = fakeAdmin()
    fake.state.tables.reports![0]![field] = null
    const { status, json } = await run(fake)
    assertEquals([status, json.missing.visit], [422, true], field)
  }
})

Deno.test('tester: штраф уводит сумму ниже нуля — балл как есть', async () => {
  const fake = fakeAdmin()
  fake.state.tables.questions!.push(
    question('q3', {
      category_id: 'c2',
      question_options: [
        { id: 'q3-0', points: 0 },
        { id: 'q3-m5', points: -5 },
      ],
    }),
  )
  fake.state.tables.answers!.push(answer('q3', { option_id: 'q3-m5' }))
  const { status } = await run(fake)
  assertEquals(status, 200)
  const call = fake.state.rpc[0]!.args
  assertEquals([call.points, call.maximum], [-2, 3])
  const details = call.details as { byCategory: Record<string, unknown> }
  assertEquals(details.byCategory.c2, { points: -5, max: 0, percent: null })
})

Deno.test('tester: повтор того же request уходит в базу с тем же id', async () => {
  const fake = fakeAdmin()
  await run(fake)
  await run(fake)
  assertEquals(
    fake.state.rpc.map((c) => c.args.request),
    [REQUEST, REQUEST],
  )
})

Deno.test('tester: отказы базы → коды ответа', async () => {
  for (const [error, status, code] of [
    [{ code: '42501' }, 403, 'forbidden'],
    [{ code: 'P0002' }, 404, 'not_found'],
    [{ code: '23514', hint: 'invalid_transition' }, 409, 'invalid_transition'],
    [{ code: '23514', hint: 'comment_required' }, 500, 'server'],
  ] as const) {
    const fake = fakeAdmin()
    fake.state.rpcError = error
    const result = await run(fake)
    assertEquals([result.status, result.json.error], [status, code])
  }
})

Deno.test('tester: задания нет — 404; не POST — 405; request не uuid — 400', async () => {
  const fake = fakeAdmin()
  fake.state.tables.assignments = []
  assertEquals((await run(fake)).status, 404)
  const get = new Request('https://x/functions/v1/submit-report', { method: 'GET' })
  assertEquals((await createHandler(fake.admin)(get)).status, 405)
  assertEquals(
    (await createHandler(fake.admin)(post({ assignment: TASK, request: 'again' }))).status,
    400,
  )
  assertEquals(fake.state.rpc.length, 0)
})

// Отметки времени (#43): приложение только предлагает вариант, балл — от выбранного агентом.
function withTimer(fake: Fake) {
  fake.state.tables.questions!.push(
    question('q3', {
      timer: { from: 'seated', to: 'menu', steps: [{ max_minutes: 5, points: 3 }] },
    }),
  )
  // 2 минуты между отметками: предложен бы был вариант на 3 балла.
  fake.state.tables.reports![0]!.time_marks = {
    seated: '2026-12-20T13:02:00Z',
    menu: '2026-12-20T13:04:00Z',
  }
}

Deno.test('tester: вопрос на время — балл от выбранного варианта, не от отметок', async () => {
  const fake = fakeAdmin()
  withTimer(fake)
  fake.state.tables.answers!.push(answer('q3', { option_id: 'q3-0', note: 'Долго' }))
  const { status } = await run(fake)
  assertEquals(status, 200)
  assertEquals([fake.state.rpc[0]!.args.points, fake.state.rpc[0]!.args.maximum], [3, 6])
})

Deno.test('tester: вопрос на время без ответа не закрывается отметками', async () => {
  const fake = fakeAdmin()
  withTimer(fake)
  const { status, json } = await run(fake)
  assertEquals([status, json.missing.answers], [422, ['q3']])
})

Deno.test(
  'tester: «При низком балле» с низким баллом и примечанием, без единого фото — отчёт уходит',
  async () => {
    const fake = fakeAdmin()
    fake.state.tables.questions![0]!.photo = 'low_score'
    fake.state.tables.photos = []
    // Низкий балл: открылся q2, примечание к q1 есть, на q2 ответили.
    fake.state.tables.answers = [
      {
        report_id: 'r1',
        question_id: 'q1',
        option_id: 'q1-0',
        not_applicable: false,
        note: 'Грязно',
      },
      { report_id: 'r1', question_id: 'q2', option_id: 'q2-5', not_applicable: false, note: null },
    ]
    const { status } = await run(fake)
    assertEquals(status, 200)
    assertEquals(fake.state.rpc.length, 1)
  },
)
