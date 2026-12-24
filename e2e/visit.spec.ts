import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

test.describe('заполнение опросника', () => {
  test('принять, начать визит, ответить и вернуться к разделам', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g2')
    await page.getByRole('button', { name: 'Принять' }).click()
    await page.getByRole('link', { name: 'Начать визит' }).click()

    await expect(page.getByRole('heading', { name: 'Начало визита' })).toBeVisible()
    await expect(page.getByText('Опросник: 1 раздел, 2 вопроса')).toBeVisible()
    await page.getByLabel('Имя официанта').fill('Нурсултан')
    await page.getByLabel('Пришли в').fill('13:05')
    await page.getByLabel('Ушли в').fill('12:00')
    await expect(
      page.getByText('Визит длиннее 8 часов: проверьте время прихода и ухода.'),
    ).toBeVisible()
    await page.getByLabel('Ушли в').fill('14:20')
    await page.getByText('2', { exact: true }).click()
    await page.getByRole('button', { name: 'Начать опросник' }).click()

    await expect(page.getByRole('heading', { name: 'Опросник', level: 1 })).toBeVisible()
    await expect(page.getByText('0 из 2 ответов')).toBeVisible()
    await page.getByRole('link', { name: 'Продолжить: Входная группа' }).click()

    await expect(page.getByRole('heading', { name: 'Входная группа', level: 1 })).toBeVisible()
    const first = page.getByRole('group', { name: 'Гостя поприветствовали' })
    await first.getByRole('button', { name: /Да/ }).click()
    await expect(first.getByRole('button', { name: /Да/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible()
    await expect(page.locator('.visit-score strong')).toHaveText('3')
    const axe = await new AxeBuilder({ page }).analyze()
    expect(axe.violations).toEqual([])

    await page.getByRole('link', { name: 'К разделам', exact: true }).click()
    await expect(page.getByText('1 из 2 ответов')).toBeVisible()
    await expect(page.getByText('1 вопрос без ответа')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // После перезагрузки ответ на месте.
    await page.reload()
    await expect(page.getByText('1 из 2 ответов')).toBeVisible()
  })

  test('задание в работе открывается на разделах', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1')
    await page.getByRole('link', { name: 'Продолжить опросник' }).click()
    await expect(page.getByText('1 из 2 ответов')).toBeVisible()
    await expect(
      page.getByRole('link', { name: 'Данные визита: официант, время, гости' }),
    ).toBeVisible()
  })
})
