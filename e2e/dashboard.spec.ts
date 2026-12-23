import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { signInAs } from './supabase'

// Дашборд сети (#32). Показатели подставляет сам тест: их считает база (#31).

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const CATS = [
  { id: 'c-so', code: 'СО', name: 'Система обслуживания' },
  { id: 'c-sb', code: 'СБ', name: 'Система безопасности' },
  { id: 'c-su', code: 'СУ', name: 'Система уборки' },
]

function overview(reports: number) {
  return {
    period: 'p2',
    previousPeriod: 'p1',
    score: {
      percent: 78.4,
      points: 156.2,
      maximum: 200,
      reports,
      previous: 74.1,
      previousReports: 3,
    },
    visits: {
      total: 22,
      planned: 0,
      inWork: 0,
      submitted: 18,
      curatorReview: 2,
      adminReview: 2,
      approved: 14,
      returned: 1,
      declined: 1,
      overdue: 2,
    },
    payouts: { pending: 14, amount: 27400 },
    cities: [],
    brands: [],
    categories: [
      { ...CATS[0], percent: 79, reports, previous: 80, locations: 5, low: 1 },
      { ...CATS[1], percent: 87, reports, previous: 85, locations: 5, low: 0 },
      { ...CATS[2], percent: 71, reports, previous: 77, locations: 5, low: 4 },
    ],
  }
}

async function fakeAnalytics(page: Page, reports = 5) {
  const calls: string[] = []
  await page.route('**/rest/v1/rpc/analytics_*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!
    const args = route.request().postDataJSON() as Record<string, string> | null
    calls.push(`${name} ${JSON.stringify(args ?? {})}`)
    if (name === 'analytics_periods')
      return json(route, [
        { id: 'p2', starts_on: '2026-02-01', ends_on: '2026-02-15', reports },
        { id: 'p1', starts_on: '2026-01-16', ends_on: '2026-01-31', reports: 3 },
      ])
    if (name === 'analytics_overview') return json(route, overview(reports))
    if (name === 'analytics_locations')
      return json(
        route,
        reports === 0
          ? []
          : [
              {
                location_id: 'l1',
                brand_name: 'Нават',
                address: 'Ахунбаева',
                city_name: 'Бишкек',
                percent: 91.2,
                points: 182,
                maximum: 200,
                reports: 1,
                previous: 85,
                categories: { 'c-so': 88, 'c-sb': 93, 'c-su': 90 },
                place: 1,
              },
              {
                location_id: 'l2',
                brand_name: 'Капито',
                address: 'Фрунзе',
                city_name: 'Ош',
                percent: 44,
                points: 88,
                maximum: 200,
                reports: 1,
                previous: null,
                categories: { 'c-so': 61, 'c-sb': null, 'c-su': 38 },
                place: 2,
              },
            ],
      )
    if (name === 'analytics_questions')
      return json(route, [
        {
          lineage_id: 'q1',
          question_text: 'Презентация официанта, рекомендация блюд',
          category_id: 'c-so',
          category_code: 'СО',
          section_title: 'Обслуживание',
          percent: 38,
          previous: 45,
          answers: 5,
          locations: 5,
          low_locations: 4,
        },
      ])
    if (name === 'analytics_trend')
      return json(route, [
        {
          period_id: 'p0',
          starts_on: '2026-01-01',
          ends_on: '2026-01-15',
          percent: null,
          reports: 0,
        },
        {
          period_id: 'p1',
          starts_on: '2026-01-16',
          ends_on: '2026-01-31',
          percent: 74.1,
          reports: 3,
        },
        { period_id: 'p2', starts_on: '2026-02-01', ends_on: '2026-02-15', percent: 78.4, reports },
      ])
    return json(route, { message: 'unknown' }, 404)
  })
  return calls
}

test('дашборд: сводка, рейтинг, системы, проблемные места, динамика', async ({ page }) => {
  await signInAs(page, 'admin')
  const calls = await fakeAnalytics(page)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { level: 1, name: 'Аналитика сети' })).toBeVisible()

  const summary = page.getByRole('region', { name: 'Ключевые показатели' })
  await expect(summary.locator('.metric').first()).toHaveText('78%')
  await expect(summary.getByText('+4%', { exact: true })).toBeVisible()
  await expect(summary.getByText('156 из 200 баллов в среднем')).toBeVisible()
  await expect(summary.getByText('2 у куратора · 2 у вас')).toBeVisible()
  await expect(summary.getByText('14 компенсаций ждут отправки')).toBeVisible()
  await expect(summary.getByText('2 просрочено')).toBeVisible()

  const rating = page.getByRole('region', { name: 'Рейтинг локаций' })
  await expect(rating.getByText('Нават · Ахунбаева')).toBeVisible()
  await expect(rating.getByText('91%')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Системы по сети' })).toContainText(
    'Слабее всего СУ: −6% к прошлому периоду. Проседает в 4 из 5 локаций.',
  )
  await expect(page.getByRole('region', { name: 'Где проседает сеть' })).toContainText(
    'Презентация официанта, рекомендация блюд',
  )
  await expect(page.getByRole('region', { name: 'Динамика по периодам' })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  // Фильтр города — в адресе и в запросе.
  await page.getByLabel('Город').selectOption({ label: 'Бишкек' })
  await expect(page).toHaveURL(/city=/)
  await expect
    .poll(() => calls.some((c) => c.startsWith('analytics_overview') && c.includes('city')))
    .toBe(true)
  await expect(page.getByText('Средний балл', { exact: true })).toBeVisible()
})

test('дашборд по системам на десктопе', async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), 'на телефоне рейтинг — список без колонок систем')
  await signInAs(page, 'admin')
  await fakeAnalytics(page)
  await page.goto('/admin')
  const rating = page.getByRole('region', { name: 'Рейтинг локаций' })
  await rating.getByText('По системам').click()
  await expect(rating.getByRole('columnheader', { name: 'СБ' })).toBeVisible()
  await expect(rating.getByRole('cell', { name: '93%' })).toBeVisible()
})

test('дашборд без принятых отчётов', async ({ page }) => {
  await signInAs(page, 'admin')
  await fakeAnalytics(page, 0)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Пока нечего показать' })).toBeVisible()
  await expect(page.getByText('Принятых отчётов пока нет')).toBeVisible()
})

test('выгрузка аналитики в Excel', async ({ page }) => {
  await signInAs(page, 'admin')
  await fakeAnalytics(page)
  await page.route('**/rest/v1/rpc/analytics_export_answers', (route) =>
    json(route, [
      {
        visited_at: '2026-02-07T13:00:00Z',
        city_name: 'Бишкек',
        brand_name: 'Нават',
        address: 'Ахунбаева',
        section_title: 'Обслуживание',
        category_code: 'СО',
        question_text: 'Подача меню',
        points: 3,
        maximum: 5,
        percent: 60,
        note: 'Через 7 минут',
      },
    ]),
  )
  await page.goto('/admin')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Выгрузить в Excel' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('analytics-2026-02-01.xlsx')
  const path = await file.path()
  const { readFileSync } = await import('node:fs')
  const { unzipSync, strFromU8 } = await import('fflate')
  const book = unzipSync(readFileSync(path))
  expect(strFromU8(book['xl/workbook.xml']!)).toContain('Рейтинг локаций')
  expect(strFromU8(book['xl/worksheets/sheet2.xml']!)).toContain('Через 7 минут')
})
