import { assert, assertEquals } from 'jsr:@std/assert@1'
import { demoSummary } from './demo.ts'

const BASE = {
  month: '2026-02',
  venue: { brand: 'Нават', address: 'Ахунбаева, 129', city: 'Бишкек' },
  visits: 2,
  percent: 88,
  previousMonthPercent: 85,
  changeToPreviousMonth: 3,
  brandAveragePercent: 81,
  networkAveragePercent: 79,
  categories: [
    { name: 'СО · обслуживание', percent: 72 },
    { name: 'СБ · безопасность', percent: 95 },
  ],
  strongQuestions: [{ text: 'Приветствие', percent: 100 }],
  weakQuestions: [{ text: 'Подача меню', percent: 40 }],
  notes: [{ question: 'Подача меню', note: 'Меню через 7 минут' }],
}

Deno.test('демо: факты из отчёта — балл, динамика, бренд, слабые места', () => {
  const r = demoSummary(BASE)
  assertEquals(
    r.summary,
    'Нават, Ахунбаева, 129: средний балл за месяц — 88% по 2 визитам. Это на 3 п. п. выше, чем в прошлом месяце (85%). Средний балл бренда — 81%, заведение выше на 7 п. п. Лучше всего получается: «Приветствие». Требуют внимания: «Подача меню».',
  )
  assertEquals(r.recommendations.split('\n').length, 3)
  assert(r.recommendations.includes('«СО · обслуживание» (72%)'))
})

Deno.test('демо: без визитов и без слабых мест', () => {
  assert(
    demoSummary({ ...BASE, percent: null, visits: 0 }).summary.includes(
      'проверок за месяц не было',
    ),
  )
  const fine = demoSummary({
    ...BASE,
    visits: 1,
    changeToPreviousMonth: null,
    weakQuestions: [],
    notes: [],
    categories: [{ name: 'СО', percent: 98 }],
  })
  assert(fine.summary.includes('по 1 визиту'))
  assertEquals(
    fine.recommendations,
    '— Сохранить текущий уровень сервиса и отметить команду за хороший результат.',
  )
})
