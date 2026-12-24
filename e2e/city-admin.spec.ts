import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

// Админ города (#42): разделы админа в границах своего города, без сетевого.
test.describe('админ города', () => {
  test('аналитика города без фильтра городов, команда только своего города', async ({ page }) => {
    await signInAs(page, 'city_admin')
    await page.goto('/')
    await expect(page).toHaveURL(/\/admin$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Аналитика города' })).toBeVisible()
    await expect(page.getByLabel('Бренд')).toBeVisible()
    await expect(page.getByLabel('Город')).toHaveCount(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.goto('/admin/team')
    await expect(page.getByRole('heading', { level: 1, name: 'Команда' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Агенты · 2' })).toBeVisible()
    await expect(page.getByText('Нурлан С.')).toBeHidden()
    await expect(page.getByText('Айжан Б.')).toBeHidden()
    await expect(page.getByRole('heading', { name: /Админы городов/ })).toHaveCount(0)
    await expect(page.getByLabel('Город')).toHaveCount(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(page.viewportSize()!.width)
  })

  test('опросники только просмотр, в справочниках одни локации', async ({ page }) => {
    await signInAs(page, 'city_admin')
    await page.goto('/admin/questionnaires')
    await expect(page.getByRole('heading', { level: 1, name: 'Опросники' })).toBeVisible()
    await expect(page.getByText(/их ведёт админ сети/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Создать из копии' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Новый опросник' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Редактировать/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Просмотр: Нават — основной' })).toBeVisible()

    // Прямая ссылка на конструктор не открывается.
    await page.goto('/admin/questionnaires/q1/edit')
    await expect(page.getByRole('heading', { name: 'Страница не найдена' })).toBeVisible()

    await page.goto('/admin/locations?tab=cities')
    await expect(page.getByRole('heading', { level: 1, name: 'Локации' })).toBeVisible()
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect(page.getByRole('tab', { name: /^Локации/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Добавить город' })).toHaveCount(0)
  })

  test('админ сети приглашает админа города и отключает его', async ({ page }) => {
    await signInAs(page, 'admin')
    await page.goto('/admin/team')
    const block = page.getByRole('region', { name: 'Админы городов · 1' })
    await expect(block).toBeVisible()
    await expect(block.getByText('Админ Бишкека')).toBeVisible()

    await block.getByRole('button', { name: 'Пригласить админа города' }).click()
    const invite = page.getByRole('dialog', { name: 'Новый админ города' })
    await invite.getByRole('button', { name: 'Создать приглашение' }).click()
    await expect(invite.getByText('Выберите город')).toBeVisible()
    await invite.getByLabel('Имя').fill('Админ Оша')
    await invite.getByLabel('Email').fill('osh-admin@navat.test')
    await invite.getByLabel('Город').selectOption({ label: 'Ош' })
    await invite.getByRole('button', { name: 'Создать приглашение' }).click()
    await expect(invite.getByText('https://auth.e2e.invalid/verify?token=e2e')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await invite.getByRole('button', { name: 'Закрыть' }).click()
    await expect(page.getByRole('region', { name: 'Админы городов · 2' })).toBeVisible()

    await page.getByRole('button', { name: /Админ Оша/ }).click()
    const manage = page.getByRole('dialog', { name: 'Админ Оша' })
    await manage.getByRole('button', { name: 'Новая ссылка' }).click()
    await expect(manage.getByText('https://auth.e2e.invalid/verify?token=e2e')).toBeVisible()
    await manage.getByRole('button', { name: 'Отключить' }).click()
    await expect(manage.getByText(/не сможет войти/)).toBeVisible()
    await manage.getByRole('button', { name: 'Да, отключить' }).click()
    await expect(manage).toBeHidden()
    await expect(
      page.getByRole('button', { name: /Админ Оша/ }).getByText('Отключён'),
    ).toBeVisible()
  })
})
