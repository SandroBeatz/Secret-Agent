import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './supabase'

const LIGHT_BG = 'rgb(239, 237, 232)'
const DARK_BG = 'rgb(30, 31, 33)'

const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
const barColor = (page: Page) => page.locator('meta[name="theme-color"]').getAttribute('content')

test.describe('тема', () => {
  test('«как в системе» следует за системой без перезагрузки', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/ui')
    await expect(page.getByRole('radio', { name: 'Как в системе' })).toBeChecked()
    expect(await bodyBg(page)).toBe(LIGHT_BG)
    expect(await barColor(page)).toBe('#EFEDE8')

    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => bodyBg(page)).toBe(DARK_BG)
    await expect.poll(() => barColor(page)).toBe('#1E1F21')
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/)

    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => barColor(page)).toBe('#EFEDE8')
  })

  test('ручной выбор не меняется при смене системной темы', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/ui')
    await page.getByText('Тёмная', { exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await page.emulateMedia({ colorScheme: 'light' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.emulateMedia({ colorScheme: 'light' })
    expect(await bodyBg(page)).toBe(DARK_BG)
    expect(await barColor(page)).toBe('#1E1F21')
  })

  test('сохранённая тёмная тема стоит на <html> до запуска приложения', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
    await page.emulateMedia({ colorScheme: 'light' })
    // Без скриптов приложения: остаётся только ранний скрипт из index.html.
    await page.route('**/src/**', (route) => route.abort())
    await page.route('**/assets/*.js', (route) => route.abort())
    await page.goto('/ui')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })

  test('мусор в хранилище не ставит тему', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('theme', 'purple'))
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/ui')
    await expect(page.getByRole('radio', { name: 'Как в системе' })).toBeChecked()
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/)
    expect(await bodyBg(page)).toBe(LIGHT_BG)
  })

  test('переключатель темы работает с клавиатуры', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/ui')
    const html = page.locator('html')
    await page.getByRole('radio', { name: 'Как в системе' }).focus()

    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Светлая' })).toBeChecked()
    await expect(page.getByRole('radio', { name: 'Светлая' })).toBeFocused()
    await expect(html).toHaveAttribute('data-theme', 'light')

    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
    await expect(html).toHaveAttribute('data-theme', 'dark')

    // По кругу обратно к «как в системе».
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Как в системе' })).toBeChecked()
    await expect(html).not.toHaveAttribute('data-theme', /.*/)

    await page.keyboard.press('ArrowLeft')
    await expect(page.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
    await page.reload()
    await expect(html).toHaveAttribute('data-theme', 'dark')
  })

  test('фокус на переключателе темы виден', async ({ page }) => {
    await page.goto('/ui')
    const radio = page.getByRole('radio', { name: 'Как в системе' })
    await radio.focus()
    await page.keyboard.press('ArrowRight')
    const option = page.locator('.segmented-option', {
      has: page.getByRole('radio', { name: 'Светлая' }),
    })
    const outline = await option.evaluate((el) => {
      const own = getComputedStyle(el)
      const input = el.querySelector('input') as HTMLElement
      const inner = getComputedStyle(input)
      const span = getComputedStyle(el.querySelector('span') as HTMLElement)
      return [own, inner, span].some(
        (s) => (s.outlineStyle !== 'none' && s.outlineWidth !== '0px') || s.boxShadow !== 'none',
      )
    })
    expect(outline).toBe(true)
  })
})

test.describe('диалог', () => {
  const opener = (page: Page) => page.getByRole('button', { name: 'Открыть диалог' })

  test('после Escape открывается снова, фокус возвращается на кнопку', async ({ page }) => {
    await page.goto('/ui')
    for (let round = 0; round < 3; round++) {
      await opener(page).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(opener(page)).toBeFocused()
    }
  })

  test('двойной Escape не ломает повторное открытие', async ({ page }) => {
    await page.goto('/ui')
    await opener(page).click()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await opener(page).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  })

  test('кнопка внутри и клик по затемнению закрывают, потом открывается снова', async ({
    page,
  }) => {
    await page.goto('/ui')
    await opener(page).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Назад' }).click()
    await expect(dialog).toBeHidden()

    await opener(page).click()
    await expect(dialog).toBeVisible()
    // Верхний левый угол экрана — затемнение и на телефоне (окно снизу), и на компьютере (по центру).
    await page.mouse.click(4, 4)
    await expect(dialog).toBeHidden()

    await opener(page).click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('heading').click()
    await expect(dialog).toBeVisible()
  })

  test('пока окно открыто, страница под ним недоступна', async ({ page }) => {
    await page.goto('/ui')
    await opener(page).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    // Открыто через showModal: остальная страница инертна, фокус не уходит из окна.
    expect(await page.evaluate(() => document.querySelector('dialog')?.matches(':modal'))).toBe(
      true,
    )
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      // С последней кнопки фокус уходит в интерфейс браузера (body), но не на страницу под окном.
      const outside = await page.evaluate(() => {
        const el = document.activeElement
        return !!el && el !== document.body && !el.closest('dialog')
      })
      expect(outside).toBe(false)
    }
  })
})

test.describe('вкладки', () => {
  test('клавиатура: Tab заходит в выбранную, стрелки переключают', async ({ page }) => {
    await page.goto('/ui')
    const tablist = page.getByRole('tablist')
    const [first, second] = [tablist.getByRole('tab').nth(0), tablist.getByRole('tab').nth(1)]
    await first.focus()
    await page.keyboard.press('ArrowRight')
    await expect(second).toBeFocused()
    await expect(second).toHaveAttribute('aria-selected', 'true')
    const panel = page.getByRole('tabpanel')
    await expect(panel).toHaveAttribute('aria-labelledby', (await second.getAttribute('id')) ?? '')

    await page.keyboard.press('Home')
    await expect(first).toBeFocused()
    await expect(first).toHaveAttribute('aria-selected', 'true')
  })
})

test.describe('исправления после проверки', () => {
  test('выделение текста в диалоге, отпущенное на затемнении, окно не закрывает', async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'phone', 'выделение мышью — только десктоп')
    await page.goto('/ui')
    await page.getByRole('button', { name: 'Открыть диалог' }).click()
    const text = page.getByRole('dialog').getByText('Куратор увидит причину')
    const box = (await text.boundingBox())!
    await page.mouse.move(box.x + 5, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(5, 5, { steps: 5 })
    await page.mouse.up()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.mouse.click(5, 5)
    await expect(page.getByRole('dialog')).toBeHidden()
  })

  for (const width of [320, 360]) {
    test(`на ${width} px переключатели темы и языка в одну строку и не вылезают`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 })
      // На обоих языках (#44): кыргызские подписи длиннее.
      for (const lang of ['ru', 'ky']) {
        for (const [path, role] of [
          ['/agent/profile', 'agent'],
          ['/admin/settings', 'admin'],
          ['/ui', null],
        ] as const) {
          if (role) await signInAs(page, role)
          await page.goto(path)
          await page.evaluate((value) => localStorage.setItem('lang', value), lang)
          await page.reload()
          // Переключатели темы и языка; на /ui есть ещё образец переключателя во всю ширину.
          const switches = page.locator('.segmented:not(.segmented-block)')
          await expect(switches.first()).toBeVisible()
          for (const theme of await switches.all()) {
            const options = (await theme.locator('.segmented-options').boundingBox())!
            const card = (await theme.locator('xpath=ancestor::section[1]').boundingBox())!
            expect(options.height, `${path} ${lang}`).toBeLessThan(60)
            expect(options.x + options.width, `${path} ${lang}`).toBeLessThanOrEqual(
              card.x + card.width,
            )
          }
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          )
          expect(overflow, `${path} ${lang}`).toBe(0)
        }
      }
    })
  }

  test('последняя карточка не прячется под нижней панелью', async ({ page }) => {
    await page.goto('/ui')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const card = page.getByRole('heading', { name: 'Нижняя панель', exact: true }).locator('..')
    const cardBottom = (await card.boundingBox())!
    const bar = (await page.locator('.bottom-bar-inner').boundingBox())!
    expect(cardBottom.y + cardBottom.height).toBeLessThanOrEqual(bar.y)
  })
})
