import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { signInAs } from './supabase'

// Карточка локации (#33). Данные подставляет сам тест: их считает база.

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const LOC = 'loc-1'

const CATS = [
  { id: 'c-so', code: 'СО', name: 'обслуживание' },
  { id: 'c-sb', code: 'СБ', name: 'безопасность' },
  { id: 'c-sv', code: 'СВ', name: 'встреча' },
]

const DETAILS = {
  location: {
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    city_name: 'Бишкек',
    questionnaire: 'Нават — основной v3',
  },
  sections: [
    { title: 'Входная группа', percent: 90, reports: 1 },
    { title: 'Обслуживание', percent: 40, reports: 1 },
  ],
  reports: [
    {
      assignment_id: 'a-2',
      period_id: 'p2',
      starts_on: '2026-02-01',
      ends_on: '2026-02-15',
      visited_at: '2026-02-07T13:00:00Z',
      percent: 91,
      waiter_name: 'Эрмек',
    },
    {
      assignment_id: 'a-1',
      period_id: 'p1',
      starts_on: '2026-01-16',
      ends_on: '2026-01-31',
      visited_at: '2026-01-24T13:00:00Z',
      percent: 84,
      waiter_name: 'Айпери',
    },
  ],
  notes: [
    {
      assignment_id: 'a-2',
      visited_at: '2026-02-07T13:00:00Z',
      waiter_name: 'Эрмек',
      question_id: 'q-1',
      question: 'Подача меню',
      section: 'Обслуживание',
      note: 'Меню принесли через 7 минут.',
      photos: [],
    },
    {
      assignment_id: 'a-1',
      visited_at: '2026-01-24T13:00:00Z',
      waiter_name: 'Айпери',
      question_id: null,
      question: null,
      section: null,
      note: 'Отличная презентация блюд.',
      photos: [],
    },
  ],
  waiters: [
    { name: 'Эрмек', visits: 3, percent: 79 },
    { name: 'Айпери', visits: 1, percent: 93 },
  ],
}

async function fakeCard(page: Page, details: unknown = DETAILS) {
  await page.route('**/rest/v1/categories*', (route) => json(route, CATS))
  await page.route('**/rest/v1/rpc/analytics_*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!
    if (name === 'analytics_periods')
      return json(route, [
        { id: 'p2', starts_on: '2026-02-01', ends_on: '2026-02-15', reports: 5 },
        { id: 'p1', starts_on: '2026-01-16', ends_on: '2026-01-31', reports: 3 },
      ])
    if (name === 'analytics_location') return json(route, details)
    if (name === 'analytics_locations')
      return json(route, [
        {
          location_id: LOC,
          brand_name: 'Нават',
          address: 'Ахунбаева, 129',
          city_name: 'Бишкек',
          percent: 91,
          points: 91,
          maximum: 100,
          reports: 1,
          previous: 84,
          categories: { 'c-so': 88, 'c-sb': 95, 'c-sv': 30 },
          place: 1,
        },
        {
          location_id: 'loc-2',
          brand_name: 'Капито',
          address: 'Киевская, 77',
          city_name: 'Бишкек',
          percent: 70,
          points: 70,
          maximum: 100,
          reports: 1,
          previous: null,
          categories: {},
          place: 2,
        },
      ])
    if (name === 'analytics_questions')
      return json(route, [
        {
          lineage_id: 'l-1',
          question_text: 'Подача напитков',
          category_id: 'c-sv',
          category_code: 'СВ',
          section_title: 'Обслуживание',
          percent: 30,
          previous: null,
          answers: 1,
          locations: 1,
          low_locations: 1,
        },
      ])
    if (name === 'analytics_trend')
      return json(route, [
        {
          period_id: 'p1',
          starts_on: '2026-01-16',
          ends_on: '2026-01-31',
          percent: 84,
          reports: 1,
        },
        {
          period_id: 'p2',
          starts_on: '2026-02-01',
          ends_on: '2026-02-15',
          percent: 91,
          reports: 1,
        },
      ])
    return json(route, { message: 'unknown' }, 404)
  })
}

test('карточка локации: тренд, место, системы, разделы, вопросы, примечания, официанты', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  await fakeCard(page)
  await page.goto(`/admin/locations/${LOC}?period=p2`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Нават · Ахунбаева, 129' }),
  ).toBeVisible()
  await expect(page.getByText('Бишкек · опросник «Нават — основной v3»')).toBeVisible()
  await expect(page.getByText('91% · 1 место в сети из 2')).toBeVisible()

  await expect(page.getByRole('region', { name: 'Тренд по периодам' })).toBeVisible()
  const systems = page.getByRole('region', { name: 'Системы' })
  await expect(systems).toContainText('СО · обслуживание')
  await expect(systems).toContainText('30%')
  await expect(page.getByRole('region', { name: 'Разделы' })).toContainText('Обслуживание')
  await expect(page.getByRole('region', { name: 'Худшие вопросы' })).toContainText(
    'Подача напитков',
  )
  const notes = page.getByRole('region', { name: 'Примечания агентов' })
  await expect(notes).toContainText('Меню принесли через 7 минут.')
  await expect(notes).toContainText('Отзыв о визите')
  await expect(page.getByRole('region', { name: 'Официанты в отчётах' })).toContainText(
    '3 визита · 79%',
  )
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  // Исходный отчёт открывается с возвратом в карточку.
  const reports = page.getByRole('region', { name: 'Исходные отчёты' })
  await expect(reports.getByRole('link').first()).toHaveAttribute(
    'href',
    /\/admin\/review\/a-2\?from=%2Fadmin%2Flocations%2Floc-1/,
  )
})

test('из рейтинга дашборда — в карточку локации', async ({ page }) => {
  await signInAs(page, 'admin')
  await fakeCard(page)
  await page.route('**/rest/v1/rpc/analytics_overview', (route) =>
    json(route, {
      period: 'p2',
      previousPeriod: 'p1',
      score: {
        percent: 80,
        points: 80,
        maximum: 100,
        reports: 2,
        previous: null,
        previousReports: 0,
      },
      visits: {
        total: 2,
        planned: 0,
        inWork: 0,
        submitted: 2,
        curatorReview: 0,
        adminReview: 0,
        approved: 2,
        returned: 0,
        declined: 0,
        overdue: 0,
      },
      payouts: { pending: 0, amount: 0 },
      cities: [],
      brands: [],
      categories: [],
    }),
  )
  await page.goto('/admin')
  await page.getByRole('link', { name: 'Нават · Ахунбаева, 129' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/locations/${LOC}\\?period=p2`))
  await expect(
    page.getByRole('heading', { level: 1, name: 'Нават · Ахунбаева, 129' }),
  ).toBeVisible()
  await page.getByRole('link', { name: 'К аналитике' }).click()
  // Шаг назад по истории: аналитика такой, какой её оставили (период p2 там по умолчанию).
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Аналитика сети' })).toBeVisible()
  expect(await page.evaluate(() => (window.history.state as { idx: number }).idx)).toBe(0)
})

test('карточка без принятых отчётов — пустое состояние', async ({ page }) => {
  await signInAs(page, 'admin')
  await fakeCard(page, null)
  await page.goto(`/admin/locations/${LOC}`)
  await expect(page.getByText('За последние 6 периодов принятых отчётов нет')).toBeVisible()
})
