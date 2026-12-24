import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Route } from '@playwright/test'
import { signInAs } from './supabase'

// Управляющий заведения (#41): отправленные отчёты своих заведений, тренд, PDF.
// Данные отбирает база (manager_reports, manager_report), здесь их подставляет тест.

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const ROWS = [
  {
    id: 'r2',
    location_id: 'l1',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    month: '2026-02-01',
    percent: 88,
    sent_at: '2026-03-02T10:00:00Z',
  },
  {
    id: 'r1',
    location_id: 'l1',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    month: '2026-01-01',
    percent: 81,
    sent_at: '2026-02-02T10:00:00Z',
  },
]

const REPORT = {
  id: 'r2',
  month: '2026-02-01',
  status: 'sent',
  location: { id: 'l1', brand_name: 'Нават', address: 'Ахунбаева, 129', city_name: 'Бишкек' },
  periods: [{ id: 'p1', starts_on: '2026-02-01', ends_on: '2026-02-15', selected: true }],
  percent: 88,
  reports: 1,
  previous: 81,
  brand: 80,
  network: 79,
  categories: [{ id: 'c1', code: 'СО', name: 'обслуживание', percent: 90 }],
  visits: [
    {
      assignment_id: '1',
      starts_on: '2026-02-01',
      ends_on: '2026-02-15',
      started_at: '2026-02-07T12:00:00+06:00',
      ended_at: null,
      percent: 88,
    },
  ],
  strengths: [{ text: 'Приветствие по стандарту', percent: 100 }],
  weaknesses: [{ text: 'Подача меню', percent: 40 }],
  notes: [
    {
      key: '1',
      visited_at: '2026-02-07T12:00:00+06:00',
      question: 'Подача меню',
      section: 'Обслуживание',
      note: 'Меню через 7 минут',
      photos: [],
      hidden: false,
    },
  ],
  summary: 'Хороший месяц.',
  recommendations: '— Ускорить подачу меню',
  reviewed: true,
  show_time: false,
  sent_at: '2026-03-02T10:00:00Z',
}

test('управляющий: свои отчёты, балл по месяцам, отчёт без агента и PDF', async ({ page }) => {
  await signInAs(page, 'manager')
  await page.route('**/rest/v1/rpc/manager_reports', (route) => json(route, ROWS))
  await page.route('**/rest/v1/rpc/manager_report', (route) => json(route, REPORT))
  await page.goto('/')

  await expect(page).toHaveURL(/\/manager$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Отчёты по заведениям' })).toBeVisible()
  const venue = page.getByRole('region', { name: 'Нават · Ахунбаева, 129' })
  await expect(
    venue.getByRole('list', { name: 'Балл по месяцам' }).getByRole('listitem'),
  ).toHaveCount(2)
  // Новые сверху.
  const links = venue.getByRole('link')
  await expect(links.first()).toContainText('февраль 2026')
  await expect(links.first()).toContainText('88')
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  await links.first().click()
  await expect(page).toHaveURL(/\/manager\/reports\/r2$/)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Нават · Ахунбаева, 129' }),
  ).toBeVisible()
  await expect(page.getByText('Хороший месяц.')).toBeVisible()
  await expect(page.getByText('Меню через 7 минут')).toBeVisible()
  // Логотипа у бренда нет: в шапке отчёта его название, не логотип сети.
  const top = page.getByRole('article', { name: 'Отчёт для заведения' }).locator('header')
  await expect(top.getByText('Нават', { exact: true })).toBeVisible()
  await expect(page.locator('img[src*="navat-logo"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Скачать PDF' })).toBeVisible()
  // Управляющему ничего не отправить и не поменять.
  await expect(page.getByRole('button', { name: /Отправить|Отметить/ })).toHaveCount(0)
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  // В админку не пускает.
  await page.goto('/admin/venue-reports')
  await expect(page).not.toHaveURL(/\/admin/)
})

test('управляющий: логотип бренда его отчёта', async ({ page }) => {
  await signInAs(page, 'manager')
  await page.route('**/rest/v1/rpc/manager_report', (route) => json(route, REPORT))
  const asked: unknown[] = []
  await page.route('**/rest/v1/rpc/venue_report_logo', (route) => {
    asked.push(route.request().postDataJSON())
    return json(route, 'b1/logo.png')
  })
  await page.route('**/storage/v1/object/authenticated/brand-logos/b1/logo.png', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    }),
  )
  await page.goto('/manager/reports/r2')
  const top = page.getByRole('article', { name: 'Отчёт для заведения' }).locator('header')
  await expect(top.getByRole('img', { name: 'Логотип Нават' })).toBeVisible()
  expect(asked).toContainEqual({ report: 'r2' })
})

test('управляющий: пока отчётов нет — понятное пустое состояние', async ({ page }) => {
  await signInAs(page, 'manager')
  await page.route('**/rest/v1/rpc/manager_reports', (route) => json(route, []))
  await page.goto('/manager')
  await expect(page.getByText('Отчётов пока нет')).toBeVisible()
})

test('админ приглашает управляющего с заведениями', async ({ page }) => {
  await signInAs(page, 'admin')
  const calls: Record<string, unknown>[] = []
  await page.route('**/functions/v1/curator-invite', (route) => {
    calls.push(route.request().postDataJSON() as Record<string, unknown>)
    return json(route, {
      manager_id: 'm1',
      link: 'https://navat.test/login/new-password?token_hash=h',
    })
  })
  await page.goto('/admin/team')

  const section = page.getByRole('region', { name: /Управляющие заведений/ })
  await expect(section.getByText('Управляющих пока нет')).toBeVisible()
  await section.getByRole('button', { name: 'Пригласить управляющего' }).click()
  const dialog = page.getByRole('dialog', { name: 'Новый управляющий' })
  await dialog.getByLabel('Имя').fill('Бакыт')
  await dialog.getByLabel('Email').fill('bakyt@example.com')
  // Единственное заведение отмечено сразу; без заведений приглашение не создать.
  await dialog.getByRole('checkbox').first().uncheck()
  await dialog.getByRole('button', { name: 'Создать приглашение' }).click()
  await expect(dialog.getByText('Отметьте хотя бы одно заведение')).toBeVisible()
  expect(calls).toHaveLength(0)

  await dialog.getByRole('checkbox').first().check()
  await dialog.getByRole('button', { name: 'Создать приглашение' }).click()
  await expect(dialog.getByText('Ссылка готова: Бакыт')).toBeVisible()
  expect(calls[0]).toMatchObject({
    action: 'create',
    role: 'manager',
    full_name: 'Бакыт',
    email: 'bakyt@example.com',
  })
  expect((calls[0]!.location_ids as string[]).length).toBe(1)
})

test('управляющий: скелетон отчёта на месте листа, данные встают туда же', async ({ page }) => {
  await signInAs(page, 'manager')
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/rest/v1/rpc/manager_report', async (route) => {
    await gate
    await json(route, REPORT)
  })
  await page.goto('/manager/reports/r2')
  await expect(page.locator('[data-skeleton]')).toBeVisible()
  await expect(page.getByRole('link', { name: 'К отчётам' })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  const selectors = ['.page-title h1', '.venue-paper', '.venue-paper-head', '.venue-paper-bars']
  const box = (s: string) => page.locator(s).first().boundingBox()
  const before = await Promise.all(selectors.map(box))
  release()
  await expect(page.getByRole('button', { name: 'Скачать PDF' })).toBeVisible()
  await expect(page.locator('[data-skeleton]')).toHaveCount(0)
  const after = await Promise.all(selectors.map(box))
  selectors.forEach((s, i) => {
    expect(Math.abs(after[i]!.x - before[i]!.x), `${s}: x`).toBeLessThanOrEqual(4)
    expect(Math.abs(after[i]!.y - before[i]!.y), `${s}: y`).toBeLessThanOrEqual(4)
  })
})
