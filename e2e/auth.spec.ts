import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { CREDENTIALS, fakeSupabase, signInAs } from './supabase'

async function logIn(page: import('@playwright/test').Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Пароль').fill(password)
  await page.getByRole('button', { name: 'Войти' }).click()
}

test('куратор входит, попадает на свою доску и выходит', async ({ page }) => {
  await fakeSupabase(page)
  await page.goto('/curator/agents')
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, CREDENTIALS.curator.email, CREDENTIALS.curator.password)
  await expect(page).toHaveURL(/\/curator\/agents$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Агенты' })).toBeVisible()

  // Меню куратора: без разделов админа.
  const menu = page.getByRole('navigation', { name: 'Главное меню' }).locator('visible=true')
  await expect(menu.getByRole('link', { name: 'Доска периода' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Выплаты' })).toHaveCount(0)

  await page.goto('/admin/payouts')
  await expect(page).toHaveURL(/\/curator$/)

  await page.goto('/curator/settings')
  await page.getByRole('button', { name: 'Выйти из аккаунта' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.goto('/curator')
  await expect(page).toHaveURL(/\/login$/)
})

test('неверный пароль и отключённый доступ объясняются по-человечески', async ({ page }) => {
  await fakeSupabase(page)
  await page.goto('/login')
  await logIn(page, CREDENTIALS.admin.email, 'wrong-password')
  await expect(page.getByRole('alert')).toHaveText('Неверный email или пароль.')

  await logIn(page, CREDENTIALS.deactivated.email, CREDENTIALS.deactivated.password)
  await expect(page.getByRole('alert')).toContainText('Доступ отключён')
  await expect(page).toHaveURL(/\/login$/)
})

test('нет сети: просим проверить интернет', async ({ page }) => {
  await page.route('https://supabase.e2e.invalid/**', (route) =>
    route.abort('internetdisconnected'),
  )
  await page.goto('/login')
  await logIn(page, CREDENTIALS.admin.email, CREDENTIALS.admin.password)
  await expect(page.getByRole('alert')).toContainText('Нет связи с сервером')
})

test('забыли пароль: письмо уходит, адрес не раскрывается', async ({ page }) => {
  const calls = await fakeSupabase(page)
  await page.goto('/login')
  await page.getByLabel('Email').fill('someone@navat.test')
  await page.getByRole('link', { name: 'Забыли пароль?' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Сброс пароля' })).toBeVisible()
  await page.getByRole('button', { name: 'Отправить ссылку' }).click()
  await expect(page.getByRole('status')).toContainText('Если такой адрес есть в системе')
  expect(calls.recover).toEqual(['someone@navat.test'])
})

test('устаревшая ссылка из письма предлагает запросить новую', async ({ page }) => {
  await fakeSupabase(page)
  await page.goto('/login/new-password#error=access_denied&error_code=otp_expired')
  await expect(page.getByRole('heading', { level: 1, name: 'Ссылка не работает' })).toBeVisible()
  await page.getByRole('link', { name: 'Запросить новую ссылку' }).click()
  await expect(page).toHaveURL(/\/login\/reset$/)
})

test('вошедшего экран входа сразу пускает в его раздел', async ({ page }) => {
  await signInAs(page, 'agent')
  await page.goto('/login')
  await expect(page).toHaveURL(/\/agent$/)
})

for (const theme of ['light', 'dark'] as const) {
  test(`экран входа в теме «${theme}»: доступность и без прокрутки вбок`, async ({ page }) => {
    await fakeSupabase(page)
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    await page.goto('/login')
    await page.getByRole('button', { name: 'Войти' }).click()
    await expect(page.getByText('Введите email', { exact: true })).toBeVisible()
    await logIn(page, CREDENTIALS.admin.email, 'wrong-password')
    await expect(page.getByRole('alert')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
  })
}
