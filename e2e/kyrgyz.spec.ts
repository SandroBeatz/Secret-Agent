import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ky } from '../src/i18n/ky'
import { ru } from '../src/i18n/ru'
import { signInAs } from './supabase'

/** Кыргызский выбран на устройстве заранее: так экран сразу открывается на нём. */
async function chooseKyrgyz(page: Page) {
  await page.addInitScript(() => localStorage.setItem('lang', 'ky'))
}

// Кыргызские строки бывают длиннее русских: проверяем, что экраны не разъезжаются (#44).
const paths: { path: string; role: 'admin' | 'curator' | 'agent' }[] = [
  { path: '/agent', role: 'agent' },
  { path: '/agent/history', role: 'agent' },
  { path: '/agent/notifications', role: 'agent' },
  { path: '/agent/profile', role: 'agent' },
  { path: '/curator', role: 'curator' },
  { path: '/curator/review', role: 'curator' },
  { path: '/curator/settings', role: 'curator' },
  { path: '/admin', role: 'admin' },
  { path: '/admin/more', role: 'admin' },
  { path: '/admin/plan', role: 'admin' },
  { path: '/admin/payouts', role: 'admin' },
  { path: '/admin/settings', role: 'admin' },
]

for (const { path, role } of paths) {
  test(`${path} на кыргызском: без ошибок, прокрутки вбок и проблем доступности`, async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    // Данных для этих экранов поддельный Supabase отдаёт не все (404): здесь важна вёрстка.
    page.on(
      'console',
      (m) =>
        m.type() === 'error' &&
        !m.text().startsWith('Failed to load resource') &&
        errors.push(m.text()),
    )

    await chooseKyrgyz(page)
    await signInAs(page, role)
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'ky')

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(errors).toEqual([])
  })
}

test('агент переключает язык в профиле: сразу, без перезагрузки, и выбор остаётся', async ({
  page,
}) => {
  await signInAs(page, 'agent')
  await page.goto('/agent/profile')
  await expect(page.getByRole('heading', { level: 1, name: ru.nav.profile })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru')

  const language = page.getByRole('group', { name: ru.language.label })
  await expect(language.getByRole('radio', { name: ru.language.ru })).toBeChecked()
  await expect(page.getByText(ru.language.draft)).toBeVisible()

  await language.getByText(ky.language.ky, { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: ky.nav.profile })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ky')
  await expect(page.getByText(ky.language.draft)).toBeVisible()
  await expect(
    page.getByRole('navigation', { name: ky.nav.main }).getByRole('link', { name: ky.nav.tasks }),
  ).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: ky.nav.profile })).toBeVisible()

  await page
    .getByRole('group', { name: ky.language.label })
    .getByText(ru.language.ru, { exact: true })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: ru.nav.profile })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
})
