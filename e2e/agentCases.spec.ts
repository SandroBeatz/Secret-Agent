import { expect, test, type Page } from '@playwright/test'
import { fakeSupabase, INVITE_CODE, SUPABASE_URL } from './supabase'

// Крайние случаи приглашения и входа агента (#9) в настоящем браузере.

/** Сеть к Supabase пропадает и возвращается (подделка отвечает и при setOffline). */
async function network(page: Page) {
  let down = false
  await page.route(`${SUPABASE_URL}/**`, (route) =>
    down ? route.abort('internetdisconnected') : route.fallback(),
  )
  return (value: boolean) => (down = !value)
}

/** Подменить ответы agent-invite поверх общей подделки (последний page.route главнее). */
async function inviteAnswers(page: Page, answer: (body: Record<string, unknown>) => unknown) {
  await page.route(`${SUPABASE_URL}/functions/v1/agent-invite`, async (route) => {
    const result = answer(route.request().postDataJSON() as Record<string, unknown>)
    if (result === undefined) return route.fallback()
    const { status, body } = result as { status: number; body: unknown }
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

test('пропала сеть при отправке пароля: сообщение, введённое на месте, после сети — вход', async ({
  page,
}) => {
  const calls = await fakeSupabase(page)
  const online = await network(page)
  await page.goto(`/i/${INVITE_CODE}`)
  await page.getByLabel('Придумайте пароль').fill('my-new-pass')
  online(false)
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await expect(page.getByRole('alert')).toContainText('Нет связи с сервером')
  await expect(page.getByLabel('Придумайте пароль')).toHaveValue('my-new-pass')
  expect(calls.invite.filter((b) => b.action === 'accept')).toHaveLength(0)

  online(true)
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await expect(page).toHaveURL(/\/agent$/)
  expect(calls.invite.filter((b) => b.action === 'accept')).toHaveLength(1)
})

test('истёкшая ссылка объясняет, что просить новую, и ведёт ко входу', async ({ page }) => {
  await fakeSupabase(page)
  await inviteAnswers(page, (body) =>
    body.action === 'info' ? { status: 200, body: { status: 'expired' } } : undefined,
  )
  await page.goto(`/i/${INVITE_CODE}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Ссылка не работает' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Срок ссылки истёк')
  await expect(page.getByLabel('Придумайте пароль')).toHaveCount(0)
})

test('слишком много попыток: сообщение и «Повторить», форма появляется после паузы', async ({
  page,
}) => {
  await fakeSupabase(page)
  let limited = true
  await inviteAnswers(page, (body) =>
    body.action === 'info' && limited
      ? { status: 429, body: { error: 'rate_limited' } }
      : undefined,
  )
  await page.goto(`/i/${INVITE_CODE}`)
  await expect(page.getByText('Слишком много попыток')).toBeVisible()
  limited = false
  await page.getByRole('button', { name: 'Повторить' }).click()
  await expect(page.getByLabel('Придумайте пароль')).toBeVisible()
})

test('занятый номер: ошибка у поля телефона, после смены номера вход проходит', async ({
  page,
}) => {
  const calls = await fakeSupabase(page)
  await inviteAnswers(page, (body) =>
    body.action === 'accept' && body.phone === '+996000000001'
      ? { status: 409, body: { error: 'phone_taken' } }
      : undefined,
  )
  await page.goto(`/i/${INVITE_CODE}`)
  await page.getByLabel('Придумайте пароль').fill('my-new-pass')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  const phone = page.getByLabel('Телефон')
  await expect(phone).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('Этот номер уже есть в системе')).toBeVisible()

  await phone.fill('0700 12 34 56')
  await expect(phone).not.toHaveAttribute('aria-invalid', 'true')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await expect(page).toHaveURL(/\/agent$/)
  expect(calls.invite.at(-1)).toMatchObject({ action: 'accept', phone: '+996700123456' })
})

test('ошибки полей приглашения видны до отправки, на сервер ничего не уходит', async ({ page }) => {
  const calls = await fakeSupabase(page)
  await page.goto(`/i/${INVITE_CODE}`)
  await page.getByLabel('Имя').fill(' ')
  await page.getByLabel('Телефон').fill('123')
  await page.getByLabel('Придумайте пароль').fill('1234567')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await expect(page.getByText('Введите имя')).toBeVisible()
  await expect(page.getByText('Пароль должен быть не короче 8 символов')).toBeVisible()
  await expect(page.getByLabel('Телефон')).toHaveAttribute('aria-invalid', 'true')
  expect(calls.invite.filter((b) => b.action === 'accept')).toHaveLength(0)
})

test('вход агента: неверный пароль — про телефон, нет сети — про связь', async ({ page }) => {
  await fakeSupabase(page)
  const online = await network(page)
  await page.goto('/login/agent')
  await page.getByLabel('Телефон').fill('+996 000 000 001')
  await page.getByLabel('Пароль').fill('wrong-pass')
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.getByRole('alert')).toHaveText('Неверный телефон или пароль.')

  await page.getByLabel('Пароль').fill('agent-pass')
  online(false)
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.getByRole('alert')).toContainText('Нет связи с сервером')

  online(true)
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page).toHaveURL(/\/agent$/)
})
