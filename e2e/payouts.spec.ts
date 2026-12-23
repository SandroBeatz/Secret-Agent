import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { signInAs } from './supabase'

// Реестр выплат и история агента (#26). Данные подставляет сам тест.

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const base = {
  assignment_id: 'a',
  brand_name: 'Капито',
  address: 'Карпинка, 31',
  city_name: 'Бишкек',
  visit_at: '2026-02-03T13:00:00Z',
  check_limit: 2000,
  sent_at: null,
  received_at: null,
}

function fakePayouts(page: Page) {
  const state = {
    rows: [
      {
        ...base,
        id: 'p1',
        agent_id: 'd1',
        agent_name: 'Данияр К.',
        receipt_amount: 1450,
        amount: 1450,
        status: 'pending',
      },
      {
        ...base,
        id: 'p2',
        agent_id: 'd2',
        agent_name: 'Бекзат Т.',
        receipt_amount: 2340,
        amount: 2000,
        status: 'pending',
      },
      {
        ...base,
        id: 'p3',
        agent_id: 'd3',
        agent_name: 'Айжан Б.',
        receipt_amount: 1700,
        amount: 1700,
        status: 'sent',
      },
    ] as Record<string, unknown>[],
    marks: [] as { payouts: string[]; action: string }[],
  }
  void page.route('**/rest/v1/rpc/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/rest/v1/rpc/', '')
    const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
    if (path === 'payout_periods')
      return json(route, [
        {
          id: 'per1',
          starts_on: '2026-02-01',
          ends_on: '2026-02-15',
          pending: 2,
        },
      ])
    if (path === 'payouts_register') return json(route, state.rows)
    if (path === 'mark_payouts') {
      const mark = body as { payouts: string[]; action: string }
      state.marks.push(mark)
      const next = { send: 'sent', unsend: 'pending', receive: 'received' }[mark.action]!
      for (const r of state.rows) if (mark.payouts.includes(r.id as string)) r.status = next
      return json(route, mark.payouts.length)
    }
    if (path === 'agent_history')
      return json(route, [
        {
          id: 'h1',
          status: 'curator_review',
          brand_name: 'Нават',
          address: 'Ахунбаева, 129',
          period_starts_on: '2026-02-01',
          period_ends_on: '2026-02-15',
          submitted_at: null,
          score_points: null,
          score_max: null,
          receipt_amount: 2340,
          check_limit: 2000,
          payout_id: null,
          payout_amount: null,
          payout_status: null,
          sent_at: null,
          received_at: null,
        },
        {
          id: 'h2',
          status: 'approved',
          brand_name: 'Капито',
          address: 'Карпинка, 31',
          period_starts_on: '2026-01-16',
          period_ends_on: '2026-01-31',
          submitted_at: null,
          score_points: 86,
          score_max: 100,
          receipt_amount: 1860,
          check_limit: 2000,
          payout_id: 'p9',
          payout_amount: 1860,
          payout_status: state.marks.some((m) => m.action === 'receive') ? 'received' : 'sent',
          sent_at: '2026-02-02T05:00:00Z',
          received_at: null,
        },
      ])
    return route.fallback()
  })
  return state
}

test.describe('выплаты', () => {
  test('реестр: суммы, отметка пачкой и отмена', async ({ page }) => {
    await signInAs(page, 'admin')
    const state = fakePayouts(page)
    await page.goto('/admin/payouts')
    await expect(page.getByRole('heading', { level: 1, name: 'Выплаты' })).toBeVisible()
    const cards = page.getByRole('region', { name: 'Итоги периода' })
    await expect(cards).toContainText('3 450')
    await expect(cards).toContainText('340')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.getByLabel('Выбрать все к выплате').check()
    await expect(page.getByText('Выбрано 2 · 3 450 сом')).toBeVisible()
    await page.getByRole('button', { name: 'Отметить отправленными' }).click()
    await expect(page.getByText('Отмечено 2 выплаты.')).toBeVisible()
    expect(state.marks[0]).toEqual({ payouts: ['p1', 'p2'], action: 'send' })

    await page.getByRole('tab', { name: 'Отправлено · 3' }).click()
    await page.getByRole('button', { name: 'Отменить' }).first().click()
    expect(state.marks[1]?.action).toBe('unsend')
  })

  test('выгрузка в Excel', async ({ page }) => {
    await signInAs(page, 'admin')
    fakePayouts(page)
    await page.goto('/admin/payouts')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Выгрузить в Excel' }).click()
    expect((await download).suggestedFilename()).toBe('payouts-2026-02-01.csv')
  })

  test('история агента и «Получил»', async ({ page }) => {
    await signInAs(page, 'agent')
    const state = fakePayouts(page)
    await page.goto('/agent/history')
    await expect(page.getByRole('heading', { level: 1, name: 'История' })).toBeVisible()
    const list = page.getByRole('list', { name: 'Визиты' })
    await expect(list.getByRole('listitem').first()).toContainText('на проверке')
    await expect(list.getByRole('listitem').first()).toContainText('2 000')
    await expect(list).toContainText('86%')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.getByRole('button', { name: 'Получил' }).click()
    await expect(page.getByRole('button', { name: 'Получил' })).toBeHidden()
    expect(state.marks[0]).toEqual({ payouts: ['p9'], action: 'receive' })
    await expect(page.getByRole('region', { name: 'Итоги' })).toContainText('1 860')
  })
})
