import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { signInAs, SUPABASE_URL } from './supabase'

// Скелетоны при первой загрузке повторяют разметку экрана: когда приходят данные, главные
// блоки остаются на месте. Ответы базы держим, пока не снимем мерки со скелетона.

const SHIFT = 4

/** Держит запросы к таблицам и функциям базы (кроме профиля для входа), пока не отпустят. */
async function holdData(page: Page) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(`${SUPABASE_URL}/rest/v1/**`, async (route) => {
    const url = new URL(route.request().url())
    const signIn =
      url.pathname === '/rest/v1/profiles' &&
      url.searchParams.get('select') === 'role,status,full_name,city_id'
    if (!signIn && route.request().method() !== 'HEAD') await gate
    await route.fallback()
  })
  return release
}

const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox()
  expect(b, selector).not.toBeNull()
  return b!
}

async function expectStill(page: Page, selectors: string[]) {
  const before = await Promise.all(selectors.map((s) => box(page, s)))
  return async () => {
    await expect(page.locator('[data-skeleton]')).toHaveCount(0)
    const after = await Promise.all(selectors.map((s) => box(page, s)))
    selectors.forEach((selector, i) => {
      expect(Math.abs(after[i]!.y - before[i]!.y), `${selector}: y`).toBeLessThanOrEqual(SHIFT)
      expect(Math.abs(after[i]!.x - before[i]!.x), `${selector}: x`).toBeLessThanOrEqual(SHIFT)
    })
  }
}

test('задания агента: скелетон на месте карточек, данные встают туда же', async ({ page }) => {
  await signInAs(page, 'agent')
  const release = await holdData(page)
  await page.goto('/agent')
  await expect(page.locator('[data-skeleton]')).toBeVisible()
  // Заголовок известен без данных, диктор слышит одно «Загрузка…».
  await expect(page.getByRole('heading', { level: 1, name: 'Мои задания' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Загрузка…')
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  const check = await expectStill(page, [
    '.agent-period',
    '.agent-task-current',
    '.agent-tasks >> nth=1',
  ])
  const sizes = await box(page, '.agent-task-current')
  release()
  await expect(page.getByRole('heading', { name: 'Нават' })).toBeVisible()
  await check()
  expect(
    Math.abs((await box(page, '.agent-task-current')).height - sizes.height),
  ).toBeLessThanOrEqual(SHIFT)
})

test('доска куратора: колонки скелетона совпадают с колонками доски', async ({
  page,
  isMobile,
}) => {
  // На телефоне колонки — вкладки, над ними плашки об отказах: их число знают только данные.
  test.skip(isMobile, 'колонки доски — на компьютере')
  await signInAs(page, 'curator')
  const release = await holdData(page)
  await page.goto('/curator')
  await expect(page.locator('[data-skeleton]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Доска периода' })).toBeVisible()
  const columns = await Promise.all([0, 5].map((i) => box(page, `.board-column >> nth=${i}`)))
  release()
  await expect(page.getByText('Ахунбаева, 129').first()).toBeVisible()
  await expect(page.locator('[data-skeleton]')).toHaveCount(0)
  // Над доской появилась плашка об отказе: колонки сдвинулись вниз целиком, но не вбок.
  for (const [i, n] of [0, 5].entries()) {
    const after = await box(page, `.board-column >> nth=${n}`)
    expect(Math.abs(after.x - columns[i]!.x)).toBeLessThanOrEqual(SHIFT)
    expect(Math.abs(after.width - columns[i]!.width)).toBeLessThanOrEqual(SHIFT)
  }
})

test('дашборд: показатели остаются на месте', async ({ page, isMobile }) => {
  // В пустом периоде нет кнопки выгрузки, а на телефоне она стоит отдельной строкой.
  test.skip(isMobile, 'на телефоне место показателей зависит от выгрузки')
  await signInAs(page, 'admin')
  const release = await holdData(page)
  await page.goto('/admin')
  await expect(page.locator('[data-skeleton]')).toBeVisible()
  const check = await expectStill(page, ['.dashboard-filters', '.dashboard-kpis'])
  const kpis = await box(page, '.dashboard-kpis')
  release()
  await expect(page.getByRole('region', { name: 'Ключевые показатели' })).toBeVisible()
  await check()
  expect(Math.abs((await box(page, '.dashboard-kpis')).height - kpis.height)).toBeLessThanOrEqual(
    SHIFT,
  )
})

for (const tab of ['locations', 'brands'] as const) {
  test(`справочник (${tab}): таблица или карточки на своём месте`, async ({ page, isMobile }) => {
    await signInAs(page, 'admin')
    const release = await holdData(page)
    await page.goto(tab === 'locations' ? '/admin/locations' : '/admin/locations?tab=brands')
    await expect(page.locator('[data-skeleton]')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const first = isMobile ? '.catalog-cards li' : '.table tbody tr'
    const check = await expectStill(page, ['[role="tablist"]', first])
    release()
    await check()
  })
}

test('конструктор: разделы, вопросы и итоги на своих местах', async ({ page, isMobile }) => {
  test.skip(isMobile, 'конструктор работает на компьютере')
  await signInAs(page, 'admin')
  // Черновик появляется кнопкой «Редактировать», затем конструктор открываем заново.
  await page.goto('/admin/questionnaires')
  await page.getByRole('button', { name: 'Редактировать: Нават — основной' }).click()
  await expect(page.getByLabel('Название раздела')).toHaveValue('Входная группа')
  const release = await holdData(page)
  await page.reload()
  await expect(page.locator('[data-skeleton]')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Все опросники' })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  const check = await expectStill(page, [
    '.builder-sections',
    '.builder-main',
    '.builder-totals',
    '.q-rows',
  ])
  release()
  await expect(page.getByLabel('Название раздела')).toHaveValue('Входная группа')
  await check()
})
