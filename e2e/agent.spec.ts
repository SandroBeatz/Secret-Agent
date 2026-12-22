import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { fakeSupabase, INVITE_CODE } from './supabase'

test('агент открывает приглашение, задаёт пароль и потом входит по телефону', async ({ page }) => {
  const calls = await fakeSupabase(page)
  await page.goto(`/i/${INVITE_CODE.toLowerCase()}`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Добро пожаловать в команду' }),
  ).toBeVisible()
  await expect(page.getByText('Айгерим приглашает вас')).toBeVisible()
  await expect(page.getByLabel('Телефон')).toHaveValue('+996 000 00 00 01')
  await page.getByLabel('Придумайте пароль').fill('my-new-pass')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await expect(page).toHaveURL(/\/agent$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Мои задания' })).toBeVisible()
  expect(calls.invite.at(-1)).toMatchObject({ action: 'accept', password: 'my-new-pass' })

  // Выход и вход по телефону с новым паролем.
  await page.goto('/agent/profile')
  await page.getByRole('button', { name: 'Выйти из аккаунта' }).click()
  await expect(page).toHaveURL(/\/login\/agent$/)
  await page.getByLabel('Телефон').fill('0000 000 001')
  await page.getByLabel('Пароль').fill('my-new-pass')
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page).toHaveURL(/\/agent$/)

  // Ссылка одноразовая.
  await page.goto(`/i/${INVITE_CODE}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Ссылка не работает' })).toBeVisible()
})

test('неизвестная ссылка объясняет, что делать', async ({ page }) => {
  await fakeSupabase(page)
  await page.goto('/i/AAAA-BBBB-CCCC-DDDD')
  await expect(page.getByRole('alert')).toContainText('Такой ссылки нет')
  await page.getByRole('link', { name: 'Войти по телефону' }).click()
  await expect(page).toHaveURL(/\/login\/agent$/)
})

for (const theme of ['light', 'dark'] as const) {
  test(`приглашение и вход агента в теме «${theme}»: доступность, без прокрутки вбок`, async ({
    page,
  }) => {
    await fakeSupabase(page)
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    for (const path of [`/i/${INVITE_CODE}`, '/login/agent']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await page.getByRole('button').last().click()
      expect((await new AxeBuilder({ page }).analyze()).violations, path).toEqual([])
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, path).toBe(0)
    }
  })
}
