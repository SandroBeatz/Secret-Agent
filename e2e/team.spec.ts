import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

test.describe('команда', () => {
  test('куратор: список, фильтры, новый агент со ссылкой, отключение', async ({ page }, info) => {
    await signInAs(page, 'curator')
    await page.goto('/curator/agents')
    await expect(page.getByRole('heading', { level: 1, name: 'Агенты' })).toBeVisible()
    await expect(page.getByText('Нават · Ахунбаева, 129 · в работе').first()).toBeVisible()
    // Статистика (#34): средний балл и метка «щедрый» видны куратору.
    await expect(page.getByText('щедрый').first()).toBeVisible()
    await expect(page.getByText('92%').first()).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(page.viewportSize()!.width)

    await page.getByRole('tab', { name: 'Свободны · 1' }).click()
    await expect(page.getByText('Арсен М.')).toBeHidden()
    await expect(page.getByText('Алина С.')).toBeVisible()
    await page.getByRole('tab', { name: 'Все · 2' }).click()

    // Новый агент: ссылка готова, её можно отправить в мессенджер.
    const phone = info.project.name === 'phone'
    await page.getByRole('button', { name: phone ? 'Новый агент' : 'Пригласить агента' }).click()
    const dialog = page.getByRole('dialog', { name: 'Новый агент' })
    await dialog.getByLabel('Имя').fill('Тимур')
    await dialog.getByLabel('Телефон').fill('0555 12 34 56')
    await dialog.getByRole('button', { name: 'Создать приглашение' }).click()
    await expect(dialog.getByText(/\/i\/NEWA-GENT-CODE-XXXX$/)).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\//,
    )
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await dialog.getByRole('button', { name: 'Закрыть' }).click()
    await expect(page.getByRole('tab', { name: 'Приглашены · 1' })).toBeVisible()

    // Агента в работе не отключить.
    await page.getByRole('button', { name: /Арсен М\./ }).click()
    const manage = page.getByRole('dialog', { name: 'Арсен М.' })
    await manage.getByRole('button', { name: 'Отключить' }).click()
    await manage.getByRole('button', { name: 'Да, отключить' }).click()
    await expect(manage.getByText(/выполняет задание/)).toBeVisible()
    await manage.getByRole('button', { name: 'Закрыть' }).click()

    // Свободного — можно.
    await page.getByRole('button', { name: /Алина С\./ }).click()
    const alina = page.getByRole('dialog', { name: 'Алина С.' })
    await alina.getByRole('button', { name: 'Новая ссылка' }).click()
    await expect(alina.getByText(/\/i\/RESE-TPAS-SWOR-DXXX$/)).toBeVisible()
    await alina.getByRole('button', { name: 'Отключить' }).click()
    await alina.getByRole('button', { name: 'Да, отключить' }).click()
    await expect(page.getByRole('tab', { name: 'Отключены · 1' })).toBeVisible()
  })

  test('админ: кураторы, приглашение куратора, отключение с передачей дел', async ({
    page,
  }, info) => {
    await signInAs(page, 'admin')
    await page.goto('/admin/team')
    await expect(page.getByRole('heading', { level: 1, name: 'Команда' })).toBeVisible()
    await expect(page.getByText('Бишкек · 2 агента')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Агенты · 3' })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(page.viewportSize()!.width)

    await page.getByLabel('Город', { exact: true }).selectOption({ label: 'Ош' })
    await expect(page.getByRole('heading', { name: 'Агенты · 1' })).toBeVisible()
    await page.getByLabel('Город', { exact: true }).selectOption({ label: 'Все города' })

    await page.getByRole('button', { name: 'Пригласить куратора' }).click()
    const invite = page.getByRole('dialog', { name: 'Новый куратор' })
    await invite.getByLabel('Имя').fill('Бакыт Т.')
    await invite.getByLabel('Email').fill('bakyt@navat.test')
    await invite.getByLabel('Город').selectOption({ label: 'Бишкек' })
    await invite.getByRole('button', { name: 'Создать приглашение' }).click()
    await expect(invite.getByText('https://auth.e2e.invalid/verify?token=e2e')).toBeVisible()
    await invite.getByRole('button', { name: 'Закрыть' }).click()

    // Айгерим уходит: её агенты переходят к Бакыту.
    await page.getByRole('button', { name: /Айгерим К\./ }).click()
    const manage = page.getByRole('dialog', { name: 'Айгерим К.' })
    await manage.getByRole('button', { name: 'Отключить' }).click()
    await expect(manage.getByLabel('Кому передать дела')).toHaveValue('curator-3')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await manage.getByRole('button', { name: 'Да, отключить' }).click()
    await expect(manage).toBeHidden()
    await expect(
      page.getByRole('button', { name: /Айгерим К\./ }).getByText('Отключён'),
    ).toBeVisible()
    await expect(page.getByText('Бишкек · 2 агента')).toBeVisible()
    if (info.project.name === 'phone') {
      await page.getByRole('link', { name: 'К разделу «Ещё»' }).click()
      await expect(page).toHaveURL(/\/admin\/more$/)
    }
  })
})
