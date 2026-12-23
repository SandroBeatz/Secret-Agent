import AxeBuilder from '@axe-core/playwright'
import { devices, expect, test } from '@playwright/test'
import { signInAs } from './supabase'

// Приглашение включить пуши и установка на экран «Домой» (#28).

test.describe('пуши', () => {
  // Headless Chromium сразу отвечает «запрещено»: подставляем браузер, который ещё не спрашивал.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'Notification', {
        value: { permission: 'default', requestPermission: async () => 'default' },
      })
    })
  })

  test('агент: объяснение, «Позже» прячет приглашение', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent')
    const prompt = page.getByRole('region', { name: 'Включите уведомления' })
    await expect(prompt).toBeVisible()
    await expect(prompt.getByRole('button', { name: 'Разрешить уведомления' })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await prompt.getByRole('button', { name: 'Позже' }).click()
    await expect(prompt).toBeHidden()
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(prompt).toBeHidden()
  })

  test('настройки: состояние пушей на этом устройстве', async ({ page }) => {
    await signInAs(page, 'curator')
    await page.goto('/curator/settings')
    await expect(page.getByText('Пуши на это устройство не включены.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Разрешить уведомления' })).toBeVisible()
  })
})

test('отказ в окне разрешения: карточка остаётся и объясняет', async ({ page }) => {
  await page.addInitScript(() => {
    const fake = { permission: 'default', requestPermission: async () => 'denied' }
    fake.requestPermission = async () => {
      fake.permission = 'denied'
      return 'denied'
    }
    Object.defineProperty(window, 'Notification', { value: fake })
  })
  await signInAs(page, 'agent')
  await page.goto('/agent')
  const prompt = page.getByRole('region', { name: 'Включите уведомления' })
  await prompt.getByRole('button', { name: 'Разрешить уведомления' }).click()
  await expect(
    prompt.getByText('Уведомления запрещены в настройках браузера.', { exact: false }),
  ).toBeVisible()
  await prompt.getByRole('button', { name: 'Понятно' }).click()
  await expect(prompt).toBeHidden()
})

test('уведомления запрещены в браузере — объясняем, приглашения нет', async ({ page }) => {
  await signInAs(page, 'agent')
  await page.goto('/agent/profile')
  await expect(
    page.getByText('Уведомления запрещены в настройках браузера.', { exact: false }),
  ).toBeVisible()
  await page.goto('/agent')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Включите уведомления' })).toBeHidden()
})

test.describe('iPhone в Safari', () => {
  test.use({ userAgent: devices['iPhone 13'].userAgent })

  test('шаги «На экран Домой» вместо кнопки разрешения', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent')
    const prompt = page.getByRole('region', { name: 'Включите уведомления' })
    await prompt.getByText('Как добавить на экран «Домой»').click()
    await expect(prompt.getByText('Выберите «На экран Домой»')).toBeVisible()
    await expect(prompt.getByRole('button', { name: 'Разрешить уведомления' })).toBeHidden()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })
})
