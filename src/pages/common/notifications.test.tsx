import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppNotification } from '../../lib/notifications'
import { NotificationsPage } from './NotificationsPage'

// Текст уведомления на экране: какой день сдачи видит агент (#27, SPEC разд. 5 и 10).

const api = vi.hoisted(() => ({ loadNotifications: vi.fn(), markRead: vi.fn() }))
vi.mock('../../lib/notifications', async (original) => ({
  ...(await original<typeof import('../../lib/notifications')>()),
  ...api,
}))

const note = (type: string, payload: AppNotification['payload']): AppNotification => ({
  id: type,
  type,
  payload,
  read_at: null,
  created_at: '2026-12-01T05:00:00Z',
})

function show(items: AppNotification[]) {
  api.loadNotifications.mockResolvedValue({ data: items, error: null })
  const router = createMemoryRouter(
    [{ path: '/agent/notifications', element: <NotificationsPage role="agent" /> }],
    { initialEntries: ['/agent/notifications'] },
  )
  render(<RouterProvider router={router} />)
}

const place = { brandName: 'Нават', address: 'Тестовая, 1', assignmentId: 't1' }

beforeEach(() => {
  api.loadNotifications.mockReset()
  api.markRead.mockResolvedValue(null)
})

describe('напоминание о дедлайне', () => {
  // SPEC разд. 10: «До дедлайна 3 дня / 1 день». На экране — текст, а не ключ перевода.
  it('за 3 дня и за 1 день: заголовок с числом дней и место', async () => {
    show([
      note('deadline_soon', { ...place, days: 3, deadline: '2027-01-02T08:37:00Z' }),
      {
        ...note('deadline_soon', { ...place, days: 1, deadline: '2027-01-02T08:37:00Z' }),
        id: 'd1',
      },
    ])
    expect(await screen.findByText('До дедлайна 3 дня')).toBeInTheDocument()
    expect(screen.getByText('До дедлайна 1 день')).toBeInTheDocument()
    expect(screen.getAllByText(/Сдайте отчёт по Нават, Тестовая, 1/)).toHaveLength(2)
    expect(screen.queryByText(/notifications\.kind/)).not.toBeInTheDocument()
  })
})

describe('день сдачи в тексте уведомления', () => {
  // Дедлайн периода 16–31 декабря хранится как полночь 1 января по Бишкеку (начало
  // следующего дня), а сдать можно весь день 31 декабря. Пример из SPEC разд. 5:
  // «Новое задание: Нават Ахунбаева, до 15 февраля» для периода 1–15 февраля.
  it('новое задание: последний день периода, а не следующий', async () => {
    show([note('task_assigned', { ...place, deadline: '2027-01-01T00:00:00+06:00' })])
    expect(await screen.findByText(/до 31 декабря/)).toBeInTheDocument()
    expect(screen.queryByText(/до 1 января/)).not.toBeInTheDocument()
  })

  it('напоминание о дедлайне: тоже последний день периода', async () => {
    show([note('deadline_soon', { ...place, days: 1, deadline: '2027-01-01T00:00:00+06:00' })])
    expect(await screen.findByText(/до 31 декабря/)).toBeInTheDocument()
  })

  // Продлённый срок (48 часов) кончается посреди дня: это и есть день сдачи.
  it('продлённый срок посреди дня — его день', async () => {
    show([note('task_assigned', { ...place, deadline: '2027-01-02T08:37:00Z' })])
    expect(await screen.findByText(/до 2 января/)).toBeInTheDocument()
  })

  // Полночь по Бишкеку, а устройство в другом поясе: день считается по Бишкеку.
  it('день по Бишкеку, не по поясу устройства', async () => {
    // 2027-01-01 18:30 UTC = 2 января 00:30 в Бишкеке, но ещё 1 января в UTC и западнее.
    show([note('task_assigned', { ...place, deadline: '2027-01-01T18:30:00Z' })])
    expect(await screen.findByText(/до 2 января/)).toBeInTheDocument()
  })
})
