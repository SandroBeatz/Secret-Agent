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

test.describe('чужие разделы закрыты', () => {
  for (const href of ['/admin', '/admin/payouts', '/curator/agents']) {
    test(`гость на ${href} попадает на вход`, async ({ page }) => {
      await fakeSupabase(page)
      await page.goto(href)
      await expect(page).toHaveURL(/\/login$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Вход' })).toBeVisible()
    })
  }

  test('гость на /agent/history попадает на вход по телефону', async ({ page }) => {
    await fakeSupabase(page)
    await page.goto('/agent/history')
    await expect(page).toHaveURL(/\/login\/agent$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Тайный гость' })).toBeVisible()
  })

  const cases = [
    { role: 'agent', href: '/admin/payouts', home: '/agent' },
    { role: 'agent', href: '/curator/review', home: '/agent' },
    { role: 'admin', href: '/agent/profile', home: '/admin' },
    { role: 'admin', href: '/curator/agents', home: '/admin' },
    { role: 'curator', href: '/agent', home: '/curator' },
  ] as const
  for (const { role, href, home } of cases) {
    test(`${role} на ${href} попадает на свою главную`, async ({ page }) => {
      await signInAs(page, role)
      await page.goto(href)
      await expect(page).toHaveURL(new RegExp(`${home}$`))
    })
  }
})

test('после неверного пароля верный пароль пускает без старой ошибки', async ({ page }) => {
  await fakeSupabase(page)
  await page.goto('/admin/team')
  await logIn(page, CREDENTIALS.admin.email, 'wrong-password')
  await expect(page.getByRole('alert')).toHaveText('Неверный email или пароль.')
  await logIn(page, CREDENTIALS.admin.email, CREDENTIALS.admin.password)
  await expect(page).toHaveURL(/\/admin\/team$/)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('админ выходит, куратор входит без перезагрузки и не видит разделов админа', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  await page.goto('/admin/settings')
  await page.getByRole('button', { name: 'Выйти из аккаунта' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, CREDENTIALS.curator.email, CREDENTIALS.curator.password)
  await expect(page).toHaveURL(/\/curator$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Доска периода' })).toBeVisible()
  const menu = page.getByRole('navigation', { name: 'Главное меню' }).locator('visible=true')
  await expect(menu.getByRole('link', { name: 'Выплаты' })).toHaveCount(0)
})

test.describe('сброс пароля: ответ сервера не раскрывает адрес', () => {
  async function requestReset(page: import('@playwright/test').Page) {
    await page.goto('/login/reset')
    await page.getByLabel('Email').fill('nobody@navat.test')
    await page.getByRole('button', { name: 'Отправить ссылку' }).click()
  }

  for (const [name, status, body] of [
    ['адреса нет', 404, { code: 'user_not_found', error_code: 'user_not_found', msg: 'x' }],
    [
      'сбой сервера',
      500,
      { code: 'unexpected_failure', error_code: 'unexpected_failure', msg: 'x' },
    ],
  ] as const) {
    test(`${name}: то же сообщение, что и при успехе`, async ({ page }) => {
      await fakeSupabase(page)
      await page.route('https://supabase.e2e.invalid/auth/v1/recover**', (route) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
      )
      await requestReset(page)
      await expect(page.getByRole('status')).toContainText('Если такой адрес есть в системе')
      await expect(page.getByRole('alert')).toHaveCount(0)
    })
  }

  test('нет сети: просим проверить интернет', async ({ page }) => {
    await fakeSupabase(page)
    await page.route('https://supabase.e2e.invalid/auth/v1/recover**', (route) =>
      route.abort('internetdisconnected'),
    )
    await requestReset(page)
    await expect(page.getByRole('alert')).toContainText('Нет связи с сервером')
  })

  test('лимит писем на этот адрес: то же сообщение, что и при успехе', async ({ page }) => {
    await fakeSupabase(page)
    await page.route('https://supabase.e2e.invalid/auth/v1/recover**', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        // Как отвечает GoTrue: код ошибки в error_code, у новых версий API ещё и в code.
        headers: { 'x-supabase-api-version': '2024-01-01' },
        body: JSON.stringify({
          code: 'over_email_send_rate_limit',
          error_code: 'over_email_send_rate_limit',
          msg: 'Too many',
        }),
      }),
    )
    await requestReset(page)
    await expect(page.getByRole('status')).toContainText('Если такой адрес есть в системе')
  })

  test('лимит запросов: просим подождать', async ({ page }) => {
    await fakeSupabase(page)
    await page.route('https://supabase.e2e.invalid/auth/v1/recover**', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'x-supabase-api-version': '2024-01-01' },
        body: JSON.stringify({
          code: 'over_request_rate_limit',
          error_code: 'over_request_rate_limit',
          msg: 'Too many',
        }),
      }),
    )
    await requestReset(page)
    await expect(page.getByRole('alert')).toContainText('Слишком много попыток')
  })
})

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 960, height: 800 },
]) {
  test(`на ${viewport.width}×${viewport.height} кнопка «Войти» видна без прокрутки`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await fakeSupabase(page)
    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Войти' })).toBeInViewport({ ratio: 1 })
  })
}

test('ссылки на экране входа удобно нажимать пальцем', async ({ page }) => {
  await fakeSupabase(page)
  await page.goto('/login')
  const forgot = (await page.getByRole('link', { name: 'Забыли пароль?' }).boundingBox())!
  expect(forgot.height).toBeGreaterThanOrEqual(44)
  await page.getByLabel('Email').fill('me@navat.test')
  await page.getByRole('link', { name: 'Забыли пароль?' }).click()
  const back = page.getByRole('link', { name: 'Вернуться ко входу' })
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await back.click()
  await expect(page.getByLabel('Email')).toHaveValue('me@navat.test')
})
