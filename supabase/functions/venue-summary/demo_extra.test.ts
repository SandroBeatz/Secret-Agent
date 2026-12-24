// Дополнительные проверки демо-резюме (#39/#40): только данные отчёта, скрытое не попадает.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { demoSummary } from './demo.ts'
import { summaryInput, type SummaryReport } from './prompt.ts'
import { createHandler } from './handler.ts'

const REPORT: SummaryReport = {
  month: '2026-02-01',
  status: 'draft',
  location: { brand_name: 'Нават', address: 'Ахунбаева, 129', city_name: 'Бишкек' },
  percent: 70.4,
  previous: 80.2,
  brand: 70.4,
  network: 79,
  reports: 3,
  categories: [
    { code: 'СО', name: 'Обслуживание', percent: 95 },
    { code: 'СБ', name: 'Безопасность', percent: null },
    { code: 'СУ', name: 'Уборка', percent: 60 },
  ],
  strengths: [
    { text: 'С1', percent: 100 },
    { text: 'С2', percent: 100 },
    { text: 'С3', percent: 100 },
    { text: 'С4', percent: 100 },
  ],
  weaknesses: [
    { text: 'В1', percent: null },
    { text: 'В2', percent: 10 },
    { text: 'В3', percent: 20 },
    { text: 'В4', percent: 30 },
  ],
  notes: [{ question: 'Туалет', section: 'Зал', note: 'СКРЫТОЕ ЗАМЕЧАНИЕ', hidden: true }],
}

Deno.test('демо: падение к прошлому месяцу, балл как у бренда, не больше трёх вопросов', () => {
  const r = demoSummary(summaryInput(REPORT))
  assert(r.summary.includes('70% по 3 визитам'), r.summary)
  assert(r.summary.includes('на 10 п. п. ниже, чем в прошлом месяце (80%)'), r.summary)
  assert(r.summary.includes('Балл совпадает со средним по бренду (70%)'), r.summary)
  assert(r.summary.includes('«С3»') && !r.summary.includes('«С4»'), r.summary)
  assert(r.summary.includes('«В3»') && !r.summary.includes('«В4»'), r.summary)
  // Вопрос без процента — без «null%».
  assert(!r.recommendations.includes('null'), r.recommendations)
  assert(r.recommendations.includes('«В1» и отработать'), r.recommendations)
  // Худшая категория — с процентом, категория без процента не выбирается.
  assert(r.recommendations.includes('«СУ · Уборка» (60%)'), r.recommendations)
  assert(!r.recommendations.includes('Безопасность'), r.recommendations)
})

Deno.test('демо: скрытые примечания не попадают ни в текст, ни в рекомендации', () => {
  const r = demoSummary(summaryInput(REPORT))
  const all = r.summary + r.recommendations
  assert(!all.includes('СКРЫТОЕ'))
  assert(!all.includes('Туалет'))
  assert(!all.includes('замечания проверяющих'), r.recommendations)
  const shown = demoSummary(
    summaryInput({ ...REPORT, notes: [{ ...REPORT.notes[0]!, hidden: false }] }),
  )
  assert(shown.recommendations.includes('замечания проверяющих'))
  // Текст самого примечания в шаблон не попадает (это не пересказ модели).
  assert(!(shown.summary + shown.recommendations).includes('СКРЫТОЕ'))
})

Deno.test('демо: без прошлого месяца и бренда — без выдуманной динамики; 0 визитов', () => {
  const r = demoSummary(summaryInput({ ...REPORT, previous: null, brand: null }))
  assert(!r.summary.includes('прошлом месяце'), r.summary)
  assert(!r.summary.includes('бренд'), r.summary)
  const none = demoSummary(summaryInput({ ...REPORT, reports: 0, percent: null }))
  assert(none.summary.startsWith('Нават, Ахунбаева, 129: проверок за месяц не было'))
  assert(!none.summary.includes('%'))
})

Deno.test('демо: 11 и 21 визит — правильные окончания', () => {
  assert(demoSummary(summaryInput({ ...REPORT, reports: 11 })).summary.includes('по 11 визитам'))
  assert(demoSummary(summaryInput({ ...REPORT, reports: 21 })).summary.includes('по 21 визиту'))
})

Deno.test(
  'демо через функцию: отправленный отчёт — 409, лимит — 429, без ключа OpenAI не вызывается',
  async () => {
    const sent: unknown[] = []
    const make = (report: SummaryReport, take: boolean) =>
      createHandler({
        db: () => ({
          rpc: (fn) =>
            Promise.resolve(
              fn === 'venue_report' ? { data: report, error: null } : { data: take, error: null },
            ),
        }),
        apiKey: undefined,
        model: 'm',
        fetch: ((...args: unknown[]) => {
          sent.push(args)
          return Promise.reject(new Error('no network'))
        }) as typeof fetch,
      })
    const req = () =>
      new Request('http://local', {
        method: 'POST',
        headers: { Authorization: 'Bearer u' },
        body: JSON.stringify({ report: 'ee000000-0000-0000-0000-000000000001' }),
      })
    assertEquals((await make({ ...REPORT, status: 'sent' }, true)(req())).status, 409)
    assertEquals((await make(REPORT, false)(req())).status, 429)
    const ok = await make(REPORT, true)(req())
    assertEquals(ok.status, 200)
    assertEquals(sent.length, 0)
  },
)
