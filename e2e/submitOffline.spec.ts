import { expect, test, type Page } from '@playwright/test'
import { SUPABASE_URL, serverVisits, setNetwork, signInAs } from './supabase'

// Чек, отзыв и отправка при плохой связи (#23, решения в #80, п. 6–8).

const PHOTO = 'e2e/fixtures/photo.png'

/** Обрывать запросы к Supabase, пока браузер считает, что сеть есть (связь пропала). */
async function dropSupabase(page: Page, drop: (method: string, body: string) => boolean) {
  await page.route(`${SUPABASE_URL}/**`, (route) => {
    const request = route.request()
    return drop(request.method(), request.postData() ?? '')
      ? route.abort('internetdisconnected')
      : route.fallback()
  })
}

test.describe('чек и отзыв при плохой связи', () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, 'agent')
    const server = serverVisits(page)
    server.reports[0]!.visit_ended_at = '2026-12-20T08:30:00Z'
    server.answers.push({
      report_id: 'r-g1',
      question_id: 'x2',
      option_id: 'o3',
      not_applicable: false,
      note: null,
    })
  })

  test('компенсация на границе лимита 2 000', async ({ page }) => {
    await page.goto('/agent/tasks/g1/check')
    const amount = page.getByLabel('Сумма чека, сом')
    const money = page.locator('.check-money')
    for (const [value, paid] of [
      ['1999', '1 999 сом'],
      ['2000', '2 000 сом'],
      ['0', '0 сом'],
    ] as const) {
      await amount.fill(value)
      await expect(money).toContainText(paid)
      await expect(page.locator('.check-over')).toBeHidden()
    }
    await amount.fill('2001')
    await expect(money).toContainText('2 000 сом')
    await expect(page.locator('.check-over')).toContainText('1 сом')
    // Сумма 0 — не сумма чека: отправлять нельзя.
    await amount.fill('0')
    await amount.blur()
    await expect(page.getByRole('region', { name: 'Чтобы отправить, заполните' })).toContainText(
      'Сумма чека',
    )
  })

  test('связь пропала, приложение перезапустили: черновик на месте и уходит при связи', async ({
    page,
  }) => {
    await page.goto('/agent/tasks/g1/check')
    // Визит загружен и сохранён на телефоне.
    await expect(page.getByLabel('Сумма чека, сом')).toBeVisible()
    let cut = true
    await dropSupabase(page, () => cut)

    await page
      .getByRole('list', { name: 'Фото чека' })
      .locator('input[type=file]')
      .setInputFiles(PHOTO)
    await page.getByLabel('Сумма чека, сом').fill('2 340')
    await page.getByLabel('Сумма чека, сом').blur()
    await page.getByRole('checkbox', { name: 'Оплатить картой' }).check()
    await page.getByLabel('Итоговый отзыв').fill('Уютно, но долго ждали меню.')
    await page.getByLabel('Итоговый отзыв').blur()
    await expect(page.getByRole('button', { name: 'Открыть фото чека' })).toBeVisible()

    // Новый запуск, а не reload: браузер не подставит поля формы сам. Сервер недоступен,
    // поэтому загрузка ждёт обрыва запросов.
    await page.goto('/agent/tasks/g1/check')
    await expect(page.getByLabel('Сумма чека, сом')).toHaveValue(/^2\s?340$/, { timeout: 25_000 })
    await expect(page.getByLabel('Итоговый отзыв')).toHaveValue('Уютно, но долго ждали меню.')
    await expect(page.getByRole('checkbox', { name: 'Оплатить картой' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Открыть фото чека' })).toBeVisible()
    const server = serverVisits(page)
    expect(server.reports[0]).not.toMatchObject({ receipt_amount: 2340 })
    expect(server.submits).toHaveLength(0)

    // Связь вернулась: браузер сообщает об этом, черновик уходит сам.
    cut = false
    await setNetwork(page, false)
    await setNetwork(page, true)
    await expect
      .poll(() => serverVisits(page).reports[0])
      .toMatchObject({ receipt_amount: 2340, review: 'Уютно, но долго ждали меню.' })
    await expect.poll(() => serverVisits(page).reports[0]!.receipt_path).toBeTruthy()
    await expect
      .poll(() => serverVisits(page).requirements.find((r) => r.id === 'q-r2')?.is_done)
      .toBe(true)

    const send = page.getByRole('button', { name: 'Отправить куратору' })
    await expect(send).toBeEnabled()
    await send.click()
    await expect(page.getByRole('heading', { name: 'Отчёт отправлен' })).toBeVisible()
    expect(serverVisits(page).submits).toHaveLength(1)
  })

  test('пересняли чек: в отчёте новый снимок, прежний файл удалён', async ({ page }) => {
    await page.goto('/agent/tasks/g1/check')
    const receipt = page.getByRole('list', { name: 'Фото чека' })
    await receipt.locator('input[type=file]').setInputFiles(PHOTO)
    await expect.poll(() => serverVisits(page).reports[0]!.receipt_path).toBeTruthy()
    const first = serverVisits(page).reports[0]!.receipt_path as string

    await receipt.locator('input[type=file]').setInputFiles(PHOTO)
    await expect.poll(() => serverVisits(page).reports[0]!.receipt_path).not.toBe(first)
    const second = serverVisits(page).reports[0]!.receipt_path as string
    await expect.poll(() => serverVisits(page).files).toEqual([second])
    await expect(page.getByRole('button', { name: 'Открыть фото чека' })).toHaveCount(1)
    expect(serverVisits(page).photos).toHaveLength(0)
  })

  test('правка отзыва не дошла до сервера — отправить нельзя, пока не дойдёт', async ({ page }) => {
    await page.goto('/agent/tasks/g1/check')
    await page
      .getByRole('list', { name: 'Фото чека' })
      .locator('input[type=file]')
      .setInputFiles(PHOTO)
    await page.getByLabel('Сумма чека, сом').fill('1800')
    const review = page.getByLabel('Итоговый отзыв')
    await review.fill('Первый вариант')
    await review.blur()
    await expect.poll(() => serverVisits(page).reports[0]!.review).toBe('Первый вариант')
    await expect.poll(() => serverVisits(page).reports[0]!.receipt_path).toBeTruthy()
    const send = page.getByRole('button', { name: 'Отправить куратору' })
    await expect(send).toBeEnabled()

    // Последняя правка не доходит: связь рвётся ровно на ней.
    let cut = true
    await dropSupabase(page, (method, body) => cut && method === 'PATCH' && body.includes('Второй'))
    const seen: unknown[] = []
    await page.route(`${SUPABASE_URL}/functions/v1/submit-report`, (route) => {
      seen.push(serverVisits(page).reports[0]!.review)
      return route.fallback()
    })
    await review.fill('Второй вариант')
    await review.blur()
    // Решение #80, п. 6: отправка — после того, как всё ушло на сервер.
    await expect(send).toBeDisabled()
    await expect(page.getByText('Дождитесь, пока ответы и фото уйдут на сервер.')).toBeVisible()
    expect(serverVisits(page).reports[0]!.review).toBe('Первый вариант')

    cut = false
    await setNetwork(page, false)
    await setNetwork(page, true)
    await expect.poll(() => serverVisits(page).reports[0]!.review).toBe('Второй вариант')
    await expect(send).toBeEnabled()
    await send.click()
    await expect(page.getByRole('heading', { name: 'Отчёт отправлен' })).toBeVisible()
    expect(seen).toEqual(['Второй вариант'])
  })
})
