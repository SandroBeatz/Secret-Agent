import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { serverVisits, signInAs } from './supabase'

// Колокольчик (#27) и настройки (#29). Уведомления подставляет сам тест.

const CURATOR = '00000000-0000-4000-8000-00000000000c'
const AGENT = '00000000-0000-4000-8000-00000000000e'

const now = new Date()
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString()

test.describe('уведомления', () => {
  test('куратор: счётчик, непрочитанные, «Прочитать все», переход к отчёту', async ({
    page,
  }, info) => {
    await signInAs(page, 'curator')
    const store = serverVisits(page)
    store.notes.push(
      {
        id: 'n1',
        user_id: CURATOR,
        type: 'report_submitted',
        payload: {
          assignmentId: 'task-7',
          brandName: 'Нават',
          address: 'Советская 7',
          agentName: 'Бекзат Т.',
          resubmitted: false,
        },
        read_at: null,
        created_at: minutesAgo(5),
      },
      {
        id: 'n2',
        user_id: CURATOR,
        type: 'agent_declined',
        payload: {
          assignmentId: 'task-8',
          brandName: 'Капито',
          address: 'Карпинка 31',
          agentName: 'Данияр К.',
          reason: 'заболел',
        },
        read_at: null,
        created_at: minutesAgo(60),
      },
      {
        id: 'n3',
        user_id: CURATOR,
        type: 'admin_decision',
        payload: {
          assignmentId: 'task-9',
          brandName: 'Скайберри',
          address: 'Исанова 2',
          decision: 'approved',
        },
        read_at: minutesAgo(10),
        created_at: '2026-02-06T05:00:00Z',
      },
    )
    await page.goto('/curator')
    const phone = info.project.name.includes('phone')
    const bell = page.getByRole('link', { name: 'Уведомления: 2 непрочитанных' })
    await expect(bell.first()).toBeVisible()
    await bell.first().click()

    await expect(page.getByRole('heading', { level: 1, name: 'Уведомления' })).toBeVisible()
    await expect(
      page.getByText('Бекзат Т. · Нават, Советская 7 · ждёт вашей проверки'),
    ).toBeVisible()
    await expect(page.getByText('причина: заболел')).toBeVisible()
    await expect(page.getByText('Админ принял отчёт')).toBeVisible()
    if (!phone) await expect(page.getByRole('heading', { name: 'Куда присылать' })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.getByRole('tab', { name: 'Непрочитанные · 2' }).click()
    await expect(page).toHaveURL(/filter=unread/)
    await expect(page.getByText('Админ принял отчёт')).toBeHidden()

    await page.getByRole('button', { name: 'Прочитать все' }).click()
    await expect(page.getByText('Всё прочитано')).toBeVisible()
    expect(store.notes.every((n) => n.read_at)).toBe(true)

    await page.getByRole('tab', { name: 'Все' }).click()
    await page.getByRole('button', { name: /Отчёт сдан/ }).click()
    await expect(page).toHaveURL(/\/curator\/review\/task-7$/)
  })

  test('агент: счётчик на вкладке и переход к заданию', async ({ page }) => {
    await signInAs(page, 'agent')
    serverVisits(page).notes.push(
      {
        id: 'a1',
        user_id: AGENT,
        type: 'report_returned',
        payload: {
          assignmentId: 'g1',
          brandName: 'Нават',
          address: 'Ахунбаева 129',
          comment: 'уточните подачу напитков',
        },
        read_at: null,
        created_at: minutesAgo(3),
      },
      {
        id: 'a2',
        user_id: AGENT,
        type: 'deadline_soon',
        payload: {
          assignmentId: 'g1',
          brandName: 'Нават',
          address: 'Ахунбаева 129',
          days: 3,
          deadline: '2027-01-01T00:00:00+06:00',
        },
        read_at: '2026-12-20T00:00:00Z',
        created_at: minutesAgo(30),
      },
    )
    await page.goto('/agent')
    await page.getByRole('link', { name: 'Уведомления: 1 непрочитанное' }).click()
    await expect(page.getByText('Нават, Ахунбаева 129: уточните подачу напитков')).toBeVisible()
    // Дедлайн — полночь после последнего дня: показываем сам последний день.
    await expect(page.getByText('До дедлайна 3 дня')).toBeVisible()
    await expect(page.getByText('Сдайте отчёт по Нават, Ахунбаева 129 до 31 декабря')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Куда присылать' })).toBeHidden()
    await page.getByRole('button', { name: /Отчёт возвращён/ }).click()
    await expect(page).toHaveURL(/\/agent\/tasks\/g1$/)
    // В карточке задания нижней панели нет: назад — кнопкой экрана, и там счётчик уже пуст.
    await expect(page.getByRole('navigation', { name: 'Главное меню' })).toHaveCount(0)
    await page.getByRole('link', { name: 'К заданиям' }).click()
    await expect(page.getByRole('link', { name: 'Уведомления', exact: true })).toBeVisible()
  })

  test('пусто', async ({ page }) => {
    await signInAs(page, 'admin')
    await page.goto('/admin/notifications')
    await expect(page.getByText('Уведомлений пока нет')).toBeVisible()
  })
})

test.describe('настройки', () => {
  test('куратор: имя, телефон, пароль, пуши, тема, выход', async ({ page }) => {
    await signInAs(page, 'curator')
    const store = serverVisits(page)
    await page.goto('/curator/settings')
    await expect(page.getByRole('heading', { level: 1, name: 'Настройки' })).toBeVisible()
    await expect(page.getByLabel('Email для входа')).toHaveValue('curator@navat.test')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.getByLabel('Имя').fill('Айгерим Касымова')
    await page.getByLabel('Телефон', { exact: true }).fill('0555 12 34 56')
    await page.getByRole('button', { name: 'Сохранить' }).click()
    await expect(page.getByText('Профиль сохранён.')).toBeVisible()
    await expect(page.getByLabel('Телефон', { exact: true })).toHaveValue('+996 555 12 34 56')
    expect(store.settings[0]).toEqual({
      rpc: 'update_my_profile',
      full_name: 'Айгерим Касымова',
      phone: '+996555123456',
    })

    await page.getByLabel('Телефон', { exact: true }).fill('12')
    await page.getByRole('button', { name: 'Сохранить' }).click()
    await expect(page.getByText('Телефон в формате +996 555 00 00 00.')).toBeVisible()

    await page.getByLabel('Текущий пароль').fill('wrong-pass')
    await page.getByLabel('Новый пароль').fill('brand-new-pass')
    await page.getByRole('button', { name: 'Сменить пароль' }).click()
    await expect(page.getByText('Текущий пароль не подходит.')).toBeVisible()
    await page.getByLabel('Текущий пароль').fill('curator-pass')
    await page.getByRole('button', { name: 'Сменить пароль' }).click()
    await expect(page.getByText('Пароль изменён.')).toBeVisible()
    await expect(page.getByLabel('Текущий пароль')).toHaveValue('')

    await page.getByRole('switch', { name: 'Отчёт сдан' }).click()
    await expect(page.getByRole('switch', { name: 'Отчёт сдан' })).not.toBeChecked()
    expect(store.settings.at(-1)).toEqual({
      rpc: 'set_notify_prefs',
      prefs: { events: { report_submitted: false } },
    })
    await page.getByRole('switch', { name: 'Пуш на телефон' }).click()
    await expect(page.getByRole('switch', { name: 'Новый план периода' })).toBeDisabled()

    await page.getByText('Тёмная', { exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.getByRole('button', { name: 'Выйти из аккаунта' }).click()
    await expect(page).toHaveURL(/\/login/)
  })

  test('агент: телефон для входа не меняется, куратор виден', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/profile')
    await expect(page.getByRole('heading', { level: 1, name: 'Профиль' })).toBeVisible()
    await expect(page.getByLabel('Телефон', { exact: true })).toHaveAttribute('readonly', '')
    await expect(page.getByLabel('Куратор')).toHaveValue('Айгерим К.')
    await expect(page.getByRole('switch', { name: 'Напоминание о дедлайне' })).toBeChecked()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })
})
