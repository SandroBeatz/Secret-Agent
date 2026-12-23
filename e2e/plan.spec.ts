import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

test.describe('план периода', () => {
  test('черновик, проверка и отправка кураторам', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'План правят на компьютере')
    await signInAs(page, 'admin')
    await page.goto('/admin/plan')
    await expect(page.getByRole('heading', { level: 1, name: 'План: 16–31 декабря' })).toBeVisible()
    await expect(page.getByText('3 из 4')).toBeVisible()
    await expect(page.getByText('Айгерим · Бишкек · 2')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // У локации в Оше нет куратора: отправить нельзя.
    await page.getByRole('button', { name: 'Отправить кураторам' }).click()
    const problems = page.getByRole('dialog', { name: 'Пока нельзя отправить' })
    await expect(problems.getByText('Нават, Ленина, 33: Нет куратора')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await problems.getByRole('button', { name: 'Понятно' }).click()

    // Назначаем куратора на период, меняем требования, сохраняем черновик.
    await page.getByRole('combobox', { name: 'Куратор: Нават, Ленина, 33' }).selectOption('p-osh')
    await page.getByRole('button', { name: /изменить требования: Капито, Фрунзе, 112/ }).click()
    const requirements = page.getByRole('dialog', { name: 'Требования к визиту' })
    await requirements.getByLabel('Требования, по одному в строке').fill('Оплата картой')
    await requirements.getByRole('button', { name: 'Готово' }).click()
    await expect(
      page.getByRole('button', { name: /изменить требования: Капито, Фрунзе, 112/ }),
    ).toContainText('Оплата картой')
    await expect(page.getByText('Есть несохранённые правки.')).toBeVisible()
    await page.getByRole('button', { name: 'Сохранить черновик' }).click()
    await expect(page.getByText('Черновик сохранён.')).toBeVisible()

    // Отправка.
    await page.getByRole('button', { name: 'Отправить кураторам' }).click()
    await page
      .getByRole('dialog', { name: 'Отправить план кураторам?' })
      .getByRole('button', { name: 'Отправить' })
      .click()
    await expect(page.getByText('Отправлено. Изменились 2 локации.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Отправить изменения' })).toBeDisabled()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Дедлайн.
    await page.getByRole('button', { name: 'Изменить дедлайн' }).click()
    const deadline = page.getByRole('dialog', { name: 'Дедлайн сдачи отчётов' })
    await deadline.getByLabel('Последний день сдачи').fill('2026-12-29')
    await deadline.getByRole('button', { name: 'Сохранить' }).click()
    await expect(page.getByText('29 дек', { exact: true })).toBeVisible()
  })

  test('на телефоне план только для просмотра', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'Проверка для телефона')
    await signInAs(page, 'admin')
    await page.goto('/admin/plan')
    await expect(page.getByRole('heading', { level: 1, name: 'План: 16–31 декабря' })).toBeVisible()
    await expect(page.getByText('На телефоне план можно только посмотреть')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Отправить кураторам' })).toHaveCount(0)
    await expect(page.getByRole('list', { name: 'Бишкек' })).toContainText('Ахунбаева, 129')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })
})
