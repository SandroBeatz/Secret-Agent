import { expect, test } from '@playwright/test'
import { serverVisits, setNetwork, signInAs } from './supabase'

// Работа без интернета (#21). Service worker в этих тестах выключен (кроме последнего):
// подделка Supabase перехватывает запросы страницы, а не service worker.

test.describe('без интернета', () => {
  test('ответы копятся на телефоне и уходят, когда появилась сеть', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent')
    // Опросник задания в работе уже на телефоне: список его подгрузил.
    await expect(page.getByRole('heading', { level: 2, name: 'Сейчас в работе' })).toBeVisible()
    await page.goto('/agent/tasks/g1/form/s1')
    await expect(page.getByRole('heading', { name: 'Входная группа', level: 1 })).toBeVisible()

    await setNetwork(page, false)
    const second = page.getByRole('group', { name: 'Меню подали позже 10 минут' })
    await second.getByRole('button', { name: /Нет/ }).click()
    await expect(page.getByText('Нет интернета. Ответы сохраняются на телефоне')).toBeVisible()
    await expect(page.getByText(/^Нет интернета. Ответы сохраняются/)).toBeVisible()

    // Без сети можно уйти к разделам: ответ на месте.
    await page.getByRole('link', { name: 'К разделам', exact: true }).click()
    await expect(page.getByText('2 из 2 ответов')).toBeVisible()
    expect(serverVisits(page).answers.some((a) => a.question_id === 'x2')).toBe(false)

    await setNetwork(page, true)
    await expect(page.getByText('Сохранено', { exact: true })).toBeVisible()
    expect(serverVisits(page).answers.find((a) => a.question_id === 'x2')).toMatchObject({
      report_id: 'r-g1',
      option_id: 'o3',
    })
  })

  test('визит начат без сети: задание в работе, отчёт создаётся потом', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g2')
    await page.getByRole('button', { name: 'Принять' }).click()
    await expect(page.getByRole('link', { name: 'Начать визит' })).toBeVisible()
    // Опросник принятого задания кладём на телефон, открыв список.
    await page.goto('/agent')
    await expect(page.getByRole('heading', { level: 2, name: 'Сейчас в работе' })).toBeVisible()
    await page.goto('/agent/tasks/g2/visit')
    await expect(page.getByLabel('Имя официанта')).toBeVisible()

    await setNetwork(page, false)
    await page.getByLabel('Имя официанта').fill('Нурсултан')
    await page.getByRole('button', { name: 'Начать опросник' }).click()
    await expect(page.getByText('0 из 2 ответов')).toBeVisible()
    await page.getByRole('link', { name: 'Продолжить: Входная группа' }).click()
    await page
      .getByRole('group', { name: 'Гостя поприветствовали' })
      .getByRole('button', { name: /Да/ })
      .click()
    await expect(page.getByText(/^Нет интернета. Ответы сохраняются/)).toBeVisible()
    expect(serverVisits(page).reports.some((r) => r.assignment_id === 'g2')).toBe(false)

    await setNetwork(page, true)
    await expect(page.getByText('Сохранено', { exact: true })).toBeVisible()
    expect(serverVisits(page).reports.find((r) => r.assignment_id === 'g2')).toMatchObject({
      waiter_name: 'Нурсултан',
    })
    expect(serverVisits(page).answers.find((a) => a.report_id === 'r-g2')).toMatchObject({
      question_id: 'x1',
      option_id: 'o2',
    })
  })

  test.describe('приложение без сети', () => {
    test.use({ serviceWorkers: 'allow' })

    test('закрыть и открыть снова в авиарежиме: задания и черновик на месте', async ({ page }) => {
      await signInAs(page, 'agent')
      await page.goto('/agent')
      await expect(page.getByRole('heading', { level: 2, name: 'Сейчас в работе' })).toBeVisible()
      // Ждём, пока service worker положит приложение в кеш и возьмёт страницу под контроль.
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready
      })
      await page.reload()
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
      await page.goto('/agent/tasks/g1/form/s1')
      await expect(page.getByRole('heading', { name: 'Входная группа', level: 1 })).toBeVisible()

      await setNetwork(page, false)
      await page
        .getByRole('group', { name: 'Меню подали позже 10 минут' })
        .getByRole('button', { name: /Да/ })
        .click()
      await expect(page.getByText(/^Нет интернета. Ответы сохраняются/)).toBeVisible()

      // Прошло больше часа: токен доступа истёк, обновить его без сети нельзя.
      await page.evaluate(() => {
        for (const name of Object.keys(localStorage)) {
          if (!/^sb-.+-auth-token$/.test(name)) continue
          const session = JSON.parse(localStorage.getItem(name)!) as Record<string, unknown>
          localStorage.setItem(
            name,
            JSON.stringify({ ...session, expires_at: Math.floor(Date.now() / 1000) - 60 }),
          )
        }
      })
      // «Закрыли» приложение и открыли снова без сети.
      await page.goto('/agent')
      await expect(
        page.getByText('Нет интернета. Показаны задания, сохранённые на телефоне.'),
      ).toBeVisible()
      await expect(page.getByText(/1 изменение ждёт отправки/)).toBeVisible()
      await page.goto('/agent/tasks/g1/form/s1')
      await expect(
        page
          .getByRole('group', { name: 'Меню подали позже 10 минут' })
          .getByRole('button', { name: /Да/ }),
      ).toHaveAttribute('aria-pressed', 'true')

      await setNetwork(page, true)
      await expect(page.getByText('Сохранено', { exact: true })).toBeVisible()
      expect(serverVisits(page).answers.find((a) => a.question_id === 'x2')).toMatchObject({
        option_id: 'o4',
      })
    })
  })
})
