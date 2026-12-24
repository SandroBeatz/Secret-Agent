import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { CREDENTIALS, fakeSupabase, INVITE_CODE, signInAs } from './supabase'

const paths: { path: string; role?: 'admin' | 'curator' | 'agent' }[] = [
  { path: '/login' },
  { path: '/login/reset' },
  { path: '/login/agent' },
  { path: `/i/${INVITE_CODE}` },
  { path: '/i/NOPE-NOPE-NOPE-NOPE' },
  { path: '/ui' },
  { path: '/no-such-page' },
  { path: '/admin', role: 'admin' },
  { path: '/admin/more', role: 'admin' },
  { path: '/curator', role: 'curator' },
  { path: '/agent', role: 'agent' },
]

for (const { path, role } of paths) {
  test(`${path}: без ошибок, прокрутки вбок и проблем доступности`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

    if (role) await signInAs(page, role)
    else await fakeSupabase(page)
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(errors).toEqual([])
  })
}

test('админ входит и доходит до опросников через меню своего экрана', async ({ page }, info) => {
  await fakeSupabase(page)
  await page.goto('/')
  await page.getByLabel('Email').fill(CREDENTIALS.admin.email)
  await page.getByLabel('Пароль').fill(CREDENTIALS.admin.password)
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Аналитика сети' })).toBeVisible()

  const menu = page.getByRole('navigation', { name: 'Главное меню' })
  if (info.project.name === 'phone') await menu.getByRole('link', { name: 'Ещё' }).click()
  await page.getByRole('link', { name: 'Опросники' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'Опросники' })).toBeVisible()

  if (info.project.name === 'phone') {
    await expect(menu.getByRole('link', { name: 'Ещё' })).toHaveAttribute('aria-current', 'true')
    await page.getByRole('link', { name: 'К разделу «Ещё»' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Ещё' })).toBeVisible()
  }
})

for (const theme of ['light', 'dark'] as const) {
  test(`витрина в теме «${theme}»: контраст и доступность`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    await page.goto('/ui')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await page.getByRole('button', { name: 'Открыть диалог' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })
}

test('системная тёмная тема включается без выбора', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/ui')
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(bg).toBe('rgb(30, 31, 33)')
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
})

test('выбранная тема переживает перезагрузку и побеждает систему', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await signInAs(page, 'admin')
  await page.goto('/admin/settings')
  await page.getByText('Светлая', { exact: true }).click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(bg).toBe('rgb(239, 237, 232)')
  await expect(page.getByRole('radio', { name: 'Светлая' })).toBeChecked()
})

test('телефон: потянуть вниз обновляет экран, на подстранице нижней панели нет', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'phone', 'жест и нижняя панель — только на телефоне')
  await signInAs(page, 'agent')
  await page.goto('/agent')
  const menu = page.getByRole('navigation', { name: 'Главное меню' })
  await expect(menu).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Мои задания' })).toBeVisible()

  const cdp = await context.newCDPSession(page)
  const at = (y: number) => [{ x: 200, y }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(150) })
  for (let y = 170; y <= 430; y += 20)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(y) })
  await expect(page.locator('.pull-refresh')).toHaveAttribute('data-ready', '')
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.locator('.pull-refresh-status')).toHaveText('Данные обновлены')
  await expect(page.locator('.pull-refresh')).toHaveCount(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  await page.goto('/agent/tasks/g1')
  await expect(page.getByRole('link', { name: 'К заданиям' })).toBeVisible()
  await expect(menu).toHaveCount(0)
})
