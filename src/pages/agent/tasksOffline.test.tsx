import { onlineManager } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { AgentTask } from '../../lib/agentTasks'
import { TasksPage } from './TasksPage'

// Задания агента без сети на кэше запросов (PR #112, tester; SPEC разд. 9, #21): список
// из телефона, а не вечная загрузка, даже когда TanStack Query считает, что сети нет.

const api = vi.hoisted(() => ({ loadAgentTasks: vi.fn() }))
vi.mock('../../lib/agentTasks', async (original) => ({
  ...(await original<typeof import('../../lib/agentTasks')>()),
  ...api,
}))
vi.mock('../../lib/auth', async (original) => ({
  ...(await original<typeof import('../../lib/auth')>()),
  useAuth: () => ({
    status: 'signedIn',
    account: { id: 'a1', role: 'agent', fullName: 'Тестовый Агент' },
  }),
}))

const a = ru.agentTasks

const TASK: AgentTask = {
  id: 'g1',
  status: 'in_progress',
  period_starts_on: '2026-12-16',
  period_ends_on: '2026-12-31',
  deadline: '2026-12-31T18:00:00Z',
  brand_name: 'Нават',
  address: 'Тестовая, 7',
  city_name: 'Бишкек',
  check_limit: 2000,
  questionnaire_version_id: 'v1',
  questions: 50,
  answered: 10,
  requirements: [],
  curator_name: 'Куратор',
  return_comment: null,
  updated_at: '2026-12-20T08:00:00Z',
}

function open() {
  const router = createMemoryRouter([{ path: '/agent', element: <TasksPage /> }], {
    initialEntries: ['/agent'],
  })
  render(<RouterProvider router={router} />)
}

function setNetwork(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
  act(() => onlineManager.setOnline(online))
}

beforeEach(() => {
  vi.clearAllMocks()
  setNetwork(false)
})
afterEach(() => setNetwork(true))

describe('задания без сети', () => {
  it('список с телефона и плашка «нет интернета», без бесконечной загрузки', async () => {
    api.loadAgentTasks.mockResolvedValue({ data: [TASK], error: null, offline: true })
    open()
    expect(await screen.findByText(/Тестовая, 7/)).toBeInTheDocument()
    expect(screen.getByText(a.offline)).toBeInTheDocument()
    expect(api.loadAgentTasks).toHaveBeenCalledTimes(1)
  })

  it('на телефоне ничего нет — ошибка с «Повторить», а не загрузка', async () => {
    api.loadAgentTasks.mockResolvedValue({ data: null, error: 'network' })
    open()
    expect(await screen.findByText(a.errors.network)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ru.ui.retry })).toBeInTheDocument()
  })

  it('сеть вернулась — следующий заход на экран берёт список с сервера', async () => {
    api.loadAgentTasks.mockResolvedValue({ data: [TASK], error: null, offline: true })
    const first = createMemoryRouter([{ path: '/agent', element: <TasksPage /> }], {
      initialEntries: ['/agent'],
    })
    const view = render(<RouterProvider router={first} />)
    expect(await screen.findByText(a.offline)).toBeInTheDocument()
    view.unmount()
    api.loadAgentTasks.mockResolvedValue({
      data: [TASK, { ...TASK, id: 'g2', status: 'assigned', address: 'Тестовая, 8' }],
      error: null,
    })
    setNetwork(true)
    open()
    expect(await screen.findByText(/Тестовая, 8/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(a.offline)).not.toBeInTheDocument())
  })

  it('«Повторить» без сети снова спрашивает телефон, а не ждёт сеть', async () => {
    api.loadAgentTasks.mockResolvedValueOnce({ data: null, error: 'network' })
    open()
    const retry = await screen.findByRole('button', { name: ru.ui.retry })
    api.loadAgentTasks.mockResolvedValue({ data: [TASK], error: null, offline: true })
    await userEvent.setup().click(retry)
    expect(await screen.findByText(/Тестовая, 7/)).toBeInTheDocument()
  })
})
