import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTask } from './agentTasks'
import type { FullQuestion, FullSection } from './questionnaires'
import {
  compensation,
  isComplete,
  missingParts,
  parseAmount,
  type CheckInput,
  type Missing,
} from './reportCheck'
import { submitReport, visitMissing } from './submit'
import { score, type AnswerMap, type Visit } from './visit'

// Отправка отчёта (#23, решения в #80): компенсация на границах, полнота, совпадение
// проверки экрана и сервера на одних данных, ответы функции submit-report.

const invoke = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ getSupabase: () => ({ functions: { invoke } }) }))

// ─── Компенсация (раздел 7) ──────────────────────────────────────────────────

describe('компенсация: min(сумма, лимит), сверх — за счёт агента (раздел 7)', () => {
  it('лимит 2 000: чек 1 999, 2 000, 2 001 и 0', () => {
    expect(compensation(1999, 2000)).toEqual({ paid: 1999, over: 0 })
    expect(compensation(2000, 2000)).toEqual({ paid: 2000, over: 0 })
    expect(compensation(2001, 2000)).toEqual({ paid: 2000, over: 1 })
    expect(compensation(0, 2000)).toEqual({ paid: 0, over: 0 })
  })

  it('свой лимит у локации: 1 500 и 2 500', () => {
    expect(compensation(2000, 1500)).toEqual({ paid: 1500, over: 500 })
    expect(compensation(2000, 2500)).toEqual({ paid: 2000, over: 0 })
    expect(compensation(2501, 2500)).toEqual({ paid: 2500, over: 1 })
  })

  it('отрицательная сумма не даёт отрицательной компенсации', () => {
    expect(compensation(-100, 2000)).toEqual({ paid: 0, over: 0 })
  })

  it('сумма из поля: граница 1 000 000 (#80, п. 3), ноль — число, но не сумма для отправки', () => {
    expect(parseAmount('1 000 000')).toBe(1_000_000)
    expect(parseAmount('1000001')).toBeNull()
    expect(parseAmount('0')).toBe(0)
    expect(parseAmount('   ')).toBeNull()
    expect(parseAmount('2000.50')).toBeNull()
    expect(parseAmount('+2000')).toBeNull()
  })
})

// ─── Полнота ─────────────────────────────────────────────────────────────────

const base: CheckInput = {
  questions: [],
  answers: {},
  hidden: [],
  unanswered: [],
  report: {
    waiter_name: 'Официант',
    visit_started_at: '2026-12-20T07:00:00Z',
    visit_ended_at: '2026-12-20T08:00:00Z',
    guests: 2,
    review: 'Отзыв',
    receipt_amount: 1,
    receipt_path: 'g1/a/r.jpg',
  },
}

describe('полнота: чек и отзыв (#80, п. 2)', () => {
  it('сумма 0 не принимается, 1 сом — принимается', () => {
    expect(missingParts({ ...base, report: { ...base.report, receipt_amount: 0 } })).toMatchObject({
      receiptAmount: true,
    })
    expect(isComplete(missingParts(base))).toBe(true)
  })

  it('чек на телефоне засчитывается, только пока он в очереди', () => {
    const noReceipt = { ...base, report: { ...base.report, receipt_path: null } }
    expect(missingParts({ ...noReceipt, receiptPending: false }).receiptPhoto).toBe(true)
    expect(missingParts(noReceipt).receiptPhoto).toBe(true)
    expect(missingParts({ ...noReceipt, receiptPending: true }).receiptPhoto).toBe(false)
  })

  it('гостей 0 — данные визита не заполнены', () => {
    expect(missingParts({ ...base, report: { ...base.report, guests: 0 } }).visit).toBe(true)
  })
})

// ─── Экран и сервер на одних данных ──────────────────────────────────────────

const q = (patch: Partial<FullQuestion> & { id: string }): FullQuestion => ({
  section_id: 's1',
  category_id: 'k1',
  text: patch.id,
  hints: [],
  not_applicable: 'forbidden',
  photo: 'none',
  note_required_below: null,
  show_if_question_id: null,
  show_if_option_ids: null,
  position: 1,
  question_options: [
    { id: `${patch.id}-0`, points: 0, label: 'Нет', position: 1 },
    { id: `${patch.id}-3`, points: 3, label: 'Да', position: 2 },
  ],
  ...patch,
})

/**
 * Опросник со всеми правилами раздела 4: порог примечания, обязательное фото, условный вопрос
 * с обязательным фото, «Неприменимо» в обоих режимах, штраф, шкала без нуля.
 */
const sections: FullSection[] = [
  {
    id: 's1',
    title: 'Вход',
    position: 1,
    questions: [
      q({ id: 'greet', note_required_below: 3, photo: 'required' }),
      q({
        id: 'kids',
        show_if_question_id: 'greet',
        show_if_option_ids: ['greet-0'],
        photo: 'required',
        note_required_below: 3,
      }),
      q({ id: 'mirror', not_applicable: 'max' }),
      q({ id: 'busy', not_applicable: 'exclude', category_id: 'k2' }),
    ],
  },
  {
    id: 's2',
    title: 'Зал',
    position: 2,
    questions: [
      q({
        id: 'menu',
        category_id: 'k2',
        question_options: [
          { id: 'menu-0', points: 0, label: 'Вовремя', position: 1 },
          { id: 'menu-m5', points: -5, label: 'Позже 10 минут', position: 2 },
        ],
      }),
      q({
        id: 'dish',
        question_options: [3, 4, 5].map((p) => ({
          id: `dish-${p}`,
          points: p,
          label: String(p),
          position: p,
        })),
      }),
    ],
  },
]

const pick = (option: string | null, patch: Partial<AnswerMap[string]> = {}) => ({
  option_id: option,
  not_applicable: false,
  note: null,
  ...patch,
})

const fullAnswers: AnswerMap = {
  greet: pick('greet-3'),
  mirror: pick(null, { not_applicable: true }),
  busy: pick(null, { not_applicable: true }),
  menu: pick('menu-m5'),
  dish: pick('dish-4'),
}

const visitOf = (answers: AnswerMap, report: Partial<Visit['report']> = {}): Visit => ({
  task: { id: 'g1', status: 'in_progress', check_limit: 2000 } as AgentTask,
  report: {
    id: 'r1',
    waiter_name: 'Официант',
    visit_started_at: '2026-12-20T07:00:00Z',
    visit_ended_at: '2026-12-20T08:00:00Z',
    guests: 2,
    review: 'Отзыв',
    receipt_amount: 2340,
    receipt_path: 'g1/agent/receipt.jpg',
    ...report,
  },
  sections,
  categories: [],
  answers,
})

const AGENT = '30000000-0000-0000-0000-000000000001'
const TASK = 'a0000000-0000-0000-0000-000000000001'

/** Те же данные, как их прочитает функция submit-report из базы. */
function serverOf(visit: Visit, photos: string[]) {
  const tables: Record<string, Record<string, unknown>[]> = {
    assignments: [{ id: TASK, agent_id: AGENT, status: 'in_progress' }],
    reports: [{ ...visit.report, assignment_id: TASK, questionnaire_version_id: 'v1' }],
    questions: visit.sections.flatMap((s) => s.questions.map((x) => ({ ...x, version_id: 'v1' }))),
    answers: Object.entries(visit.answers).map(([id, a]) => ({
      report_id: 'r1',
      question_id: id,
      ...a,
    })),
    photos: photos.map((id) => ({ report_id: 'r1', question_id: id })),
  }
  const rpc: Record<string, unknown>[] = []
  const from = (table: string) => {
    const filters: [string, unknown][] = []
    const rows = () => tables[table]!.filter((r) => filters.every(([k, v]) => r[k] === v))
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
    rpc: (_name: string, args: Record<string, unknown>) => {
      rpc.push(args)
      return Promise.resolve({ data: 'curator_review', error: null })
    },
    auth: { getUser: () => Promise.resolve({ data: { user: { id: AGENT } } }) },
  }
  return { admin, rpc }
}

// Путь через переменную: функция живёт в Deno, typecheck приложения её не видит.
const HANDLER = '../../supabase/functions/submit-report/handler.ts'

async function serverAnswer(visit: Visit, photos: string[]) {
  const { createHandler } = (await import(/* @vite-ignore */ HANDLER)) as {
    createHandler: (admin: unknown) => (request: Request) => Promise<Response>
  }
  const server = serverOf(visit, photos)
  const response = await createHandler(server.admin)(
    new Request('https://x/functions/v1/submit-report', {
      method: 'POST',
      headers: { Authorization: 'Bearer token' },
      body: JSON.stringify({ assignment: TASK, request: 'b0000000-0000-0000-0000-000000000001' }),
    }),
  )
  const json = (await response.json()) as { missing?: Missing }
  return { status: response.status, missing: json.missing, rpc: server.rpc[0] }
}

// photos: [] сервер добавляет для старых приложений; фото отправку не задерживают.
const sorted = (m: Missing & { photos?: string[] }) => {
  const { photos, ...rest } = m
  void photos
  return { ...rest, answers: [...m.answers].sort(), notes: [...m.notes].sort() }
}

const cases: [string, Visit, string[]][] = [
  ['всё заполнено', visitOf(fullAnswers), ['greet']],
  ['вопросы «Всегда фото» без фото — отправить можно', visitOf(fullAnswers), []],
  [
    'низкий балл открыл условный вопрос: нужны ответ и примечание, фото — нет',
    visitOf({ ...fullAnswers, greet: pick('greet-0') }),
    [],
  ],
  [
    'условный вопрос отвечен ниже порога без примечания',
    visitOf({ ...fullAnswers, greet: pick('greet-0', { note: 'Молча' }), kids: pick('kids-0') }),
    ['greet', 'kids'],
  ],
  [
    'ответ на скрытый вопрос остался в черновике — не учитывается',
    visitOf({ ...fullAnswers, kids: pick('kids-0') }),
    ['greet'],
  ],
  [
    '«Неприменимо» там, где запрещено, и одно примечание',
    visitOf({
      ...fullAnswers,
      dish: pick(null, { not_applicable: true }),
      menu: pick(null, { note: 'Не помню' }),
    }),
    ['greet'],
  ],
  [
    'чек, сумма, отзыв, время ухода',
    visitOf(fullAnswers, {
      receipt_path: null,
      receipt_amount: 0,
      review: '   ',
      visit_ended_at: null,
    }),
    ['greet'],
  ],
]

describe('экран и сервер на одних данных (#80, п. 5)', () => {
  it.each(cases)('%s: одинаковый список недостающего', async (_name, visit, photos) => {
    const screen = visitMissing(visit, false)
    const server = await serverAnswer(visit, photos)
    if (isComplete(screen)) {
      expect(server.status).toBe(200)
    } else {
      expect(server.status).toBe(422)
      expect(sorted(server.missing!)).toEqual(sorted(screen))
    }
  })

  it('балл на сервере совпадает с баллом на экране', async () => {
    const visit = visitOf(fullAnswers)
    const server = await serverAnswer(visit, ['greet'])
    const screen = score(visit.sections, visit.answers)
    // greet 3, mirror «максимум» 3, busy исключён, menu −5 при максимуме 0, dish 4 из 5.
    expect([screen.total.points, screen.total.max]).toEqual([5, 11])
    expect([server.rpc?.points, server.rpc?.maximum]).toEqual([5, 11])
    expect(server.rpc?.details).toEqual({
      byCategory: screen.byCategory,
      bySection: screen.bySection,
    })
  })

  it('чек ещё на телефоне: экран пускает, сервер — нет, пока чек не дошёл', async () => {
    const visit = visitOf(fullAnswers, { receipt_path: null })
    expect(isComplete(visitMissing(visit, true))).toBe(true)
    const server = await serverAnswer(visit, ['greet'])
    expect(server.status).toBe(422)
    expect(server.missing?.receiptPhoto).toBe(true)
  })
})

// ─── Ответ функции ───────────────────────────────────────────────────────────

const httpError = (status: number, body: unknown) =>
  new FunctionsHttpError(new Response(JSON.stringify(body), { status }))

describe('submitReport: ответы submit-report', () => {
  beforeEach(() => invoke.mockReset())

  it('успех: статус; задание и request уходят в теле', async () => {
    invoke.mockResolvedValue({ data: { status: 'curator_review' }, error: null })
    expect(await submitReport(TASK, 'req-1')).toEqual({ status: 'curator_review', error: null })
    expect(invoke).toHaveBeenCalledWith('submit-report', {
      body: { assignment: TASK, request: 'req-1' },
    })
  })

  it('срок прошёл, чужое задание, неверный переход — свои коды', async () => {
    for (const code of ['deadline_passed', 'forbidden', 'invalid_transition', 'not_found']) {
      invoke.mockResolvedValue({ data: null, error: httpError(409, { error: code }) })
      expect(await submitReport(TASK, 'req')).toMatchObject({ status: null, error: code })
    }
  })

  it('неполный отчёт: список недостающего от сервера', async () => {
    const missing = { ...missingParts(base), review: true }
    invoke.mockResolvedValue({
      data: null,
      error: httpError(422, { error: 'incomplete', missing }),
    })
    expect(await submitReport(TASK, 'req')).toEqual({ status: null, error: 'incomplete', missing })
  })

  it('незнакомый код и ответ не JSON — «server»; обрыв — «network»', async () => {
    invoke.mockResolvedValue({ data: null, error: httpError(500, { error: 'boom' }) })
    expect((await submitReport(TASK, 'req')).error).toBe('server')
    invoke.mockResolvedValue({
      data: null,
      error: new FunctionsHttpError(new Response('<html>', { status: 502 })),
    })
    expect((await submitReport(TASK, 'req')).error).toBe('server')
    invoke.mockResolvedValue({ data: null, error: new FunctionsFetchError('Failed to fetch') })
    expect((await submitReport(TASK, 'req')).error).toBe('network')
  })
})
