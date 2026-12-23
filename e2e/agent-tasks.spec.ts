import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

test.describe('задания агента', () => {
  test('список, карточка, чтение опросника и принятие', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent')
    await expect(page.getByRole('heading', { level: 1, name: 'Мои задания' })).toBeVisible()
    await expect(page.getByText(/^Привет, /)).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Сейчас в работе' })).toBeVisible()
    await expect(page.getByText('34 / 56')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.getByRole('link', { name: 'Открыть задание: Скайберри, Исанова, 2' }).click()
    await expect(
      page.getByRole('heading', { level: 1, name: 'Скайберри, Исанова, 2' }),
    ).toBeVisible()
    await expect(page.getByText('Пицца или паста + напиток')).toBeVisible()
    await page.getByRole('button', { name: 'Прочитать опросник' }).click()
    await expect(page.getByRole('heading', { level: 3, name: /Входная группа/ })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.getByRole('button', { name: 'Принять' }).click()
    await expect(page.getByText(/Задание принято/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Принять' })).toHaveCount(0)
  })

  test('отказ с причиной из списка', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent')
    await page.getByRole('button', { name: 'Отказаться от задания: Капито, Карпинка, 31' }).click()
    const dialog = page.getByRole('dialog', { name: 'Почему отказываетесь?' })
    await expect(dialog.getByText('Айгерим увидит причину')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Отказаться' })).toBeDisabled()
    await dialog.getByText('Другое').click()
    await dialog.getByRole('button', { name: 'Отказаться' }).click()
    await expect(dialog.getByText('Для «Другое» напишите, что случилось.')).toBeVisible()
    await dialog.getByText('Меня там знают в лицо').click()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await dialog.getByRole('button', { name: 'Отказаться' }).click()
    await expect(page.getByText('Вы отказались от задания')).toBeVisible()
    await expect(page.getByText('Карпинка, 31')).toHaveCount(0)
  })
})
