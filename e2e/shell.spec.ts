import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const paths = ['/', '/admin', '/admin/more', '/curator', '/agent', '/no-such-page']

for (const path of paths) {
  test(`${path}: без ошибок, прокрутки вбок и проблем доступности`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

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

test('админ доходит до опросников через меню своего экрана', async ({ page }, info) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Админ' }).click()

  const menu = page.getByRole('navigation', { name: 'Главное меню' })
  if (info.project.name === 'phone') await menu.getByRole('link', { name: 'Ещё' }).click()
  await page.getByRole('link', { name: 'Опросники' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'Опросники' })).toBeVisible()

  if (info.project.name === 'phone') {
    await expect(menu.getByRole('link', { name: 'Ещё' })).toHaveAttribute('aria-current', 'true')
    await page.getByRole('link', { name: 'Назад' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Ещё' })).toBeVisible()
  }
})
