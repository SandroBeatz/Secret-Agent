import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

test.describe('опросники', () => {
  test('список, копия с брендом, просмотр версии, правка опубликованного', async ({ page }) => {
    await signInAs(page, 'admin')
    await page.goto('/admin/questionnaires')
    await expect(page.getByRole('heading', { level: 1, name: 'Опросники' })).toBeVisible()
    const navat = page.getByRole('article', { name: 'Нават — основной' })
    await expect(navat.getByText('Опубликован')).toBeVisible()
    await expect(navat.getByText('Бренды: Нават')).toBeVisible()
    // Максимум: 3 за приветствие, штраф в максимум не входит.
    await expect(navat.locator('dd').nth(2)).toHaveText('3')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(page.viewportSize()!.width)

    // Копия для Капито: черновик, бренд ждёт публикации.
    await page.getByRole('button', { name: 'Создать из копии' }).click()
    const dialog = page.getByRole('dialog', { name: 'Создать из копии' })
    await expect(dialog.getByText('1 раздел · 2 вопроса · максимум 3')).toBeVisible()
    await dialog.getByLabel('Название нового опросника').fill('Капито')
    await dialog.getByRole('checkbox', { name: 'Капито' }).check()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await dialog.getByRole('button', { name: 'Создать черновик' }).click()

    await expect(page.getByRole('heading', { level: 1, name: 'Капито' })).toBeVisible()
    await expect(page.getByText('после публикации: Капито')).toBeVisible()
    await expect(page.getByLabel('Версия')).toHaveValue('q2-v1')
    await expect(page.getByText('Гостя поприветствовали')).toBeVisible()
    await expect(page.getByText(/Это черновик/)).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Исходник: правка опубликованного создаёт черновик версии 2.
    await page.getByRole('link', { name: 'Все опросники' }).click()
    await page.getByRole('button', { name: 'Редактировать: Нават — основной' }).click()
    await expect(page).toHaveURL(/\/admin\/questionnaires\/q1\?v=q1-v2$/)
    await expect(page.getByLabel('Версия')).toHaveValue('q1-v2')
    await page.getByLabel('Версия').selectOption('v1')
    await expect(page.getByText(/Опубликованную версию не изменить/)).toBeVisible()
    await expect(page.getByText('-5 — Да · штраф')).toBeVisible()
  })
})
