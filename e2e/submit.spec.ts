import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { serverVisits, signInAs } from './supabase'

const PHOTO = 'e2e/fixtures/photo.png'

test.describe('чек, отзыв и отправка отчёта', () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, 'agent')
    // Визит заполнен: время ухода есть, на оба вопроса ответ.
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

  test('чек сверх лимита, требования, отзыв — отправка куратору', async ({ page }) => {
    await page.goto('/agent/tasks/g1/check')
    await expect(page.getByRole('heading', { level: 1, name: 'Чек и отзыв' })).toBeVisible()
    const send = page.getByRole('button', { name: 'Отправить куратору' })
    await expect(send).toBeDisabled()
    const missing = page.getByRole('region', { name: 'Чтобы отправить, заполните' })
    await expect(missing).toContainText('Фото чека')
    await expect(missing).toContainText('Сумма чека')
    await expect(missing).toContainText('Итоговый отзыв')

    await page
      .getByRole('list', { name: 'Фото чека' })
      .locator('input[type=file]')
      .setInputFiles(PHOTO)
    await expect(page.getByRole('button', { name: 'Открыть фото чека' })).toBeVisible()

    const amount = page.getByLabel('Сумма чека, сом')
    await amount.fill('2 3x')
    await expect(page.getByText('Введите сумму цифрами.')).toBeVisible()
    await amount.fill('2 340')
    await expect(page.getByText('К компенсации')).toBeVisible()
    await expect(page.locator('.check-money')).toContainText('2 000 сом')
    await expect(page.locator('.check-over')).toContainText('340 сом')

    await page.getByRole('checkbox', { name: 'Оплатить картой' }).check()
    await page.getByLabel('Итоговый отзыв').fill('Уютно, но долго ждали меню.')
    await page.getByLabel('Итоговый отзыв').blur()

    // Фото визита не обязательны: отчёт уходит и без них.
    await expect(page.getByRole('region', { name: 'Фото визита' })).toContainText('0 из 15')
    await expect(missing).toBeHidden()
    await expect(page.getByText('Требования: 1 из 2')).toBeVisible()
    await expect(send).toBeEnabled()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await send.click()
    await expect(page).toHaveURL(/\/agent\/tasks\/g1\/submitted$/)
    await expect(page.getByRole('heading', { name: 'Отчёт отправлен' })).toBeVisible()
    await expect(page.getByText('Айгерим проверит его')).toBeVisible()
    await expect(page.locator('.submitted-money')).toContainText('2 000 сом')

    const server = serverVisits(page)
    expect(server.submits).toHaveLength(1)
    expect(server.reports[0]).toMatchObject({
      receipt_amount: 2340,
      review: 'Уютно, но долго ждали меню.',
    })
    expect(server.reports[0]!.receipt_path).toMatch(/^g1\/[0-9a-f-]+\/[0-9a-f-]+\.jpg$/)
    expect(server.requirements.find((r) => r.id === 'q-r2')).toMatchObject({ is_done: true })
    expect(server.requirements.find((r) => r.id === 'q-r1')).toMatchObject({ is_done: false })
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // В списке задание теперь на проверке.
    await page.getByRole('link', { name: 'К заданиям' }).click()
    await expect(page.getByText('На проверке', { exact: false }).first()).toBeVisible()
  })
})
