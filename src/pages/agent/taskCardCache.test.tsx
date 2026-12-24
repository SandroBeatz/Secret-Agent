import { onlineManager } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { AgentTask } from '../../lib/agentTasks'
import { getQueryClient, queryKeys } from '../../lib/query'
import { TaskPage } from './TaskPage'
import { TasksPage } from './TasksPage'

// Карточка задания агента на кэше запросов (tester, PR #114; SPEC разд. 9): без сети — не
// вечная загрузка, принять без сети нельзя и статус не меняется, отказ с карточки — список
// после перехода не показывает отказанное задание.

const api = vi.hoisted(() => ({ loadAgentTasks: vi.fn(), loadAgentTask: vi.fn() }))
const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))
vi.mock('../../lib/agentTasks', async (original) => ({
  ...(await original<typeof import('../../lib/agentTasks')>()),
  ...api,
}))
vi.mock('../../lib/assignments', async (original) => ({
  ...(await original<typeof import('../../lib/assignments')>()),
  ...lifecycle,
}))
vi.mock('../../lib/auth', async (original) => ({
  ...(await original<typeof import('../../lib/auth')>()),
  useAuth: () => ({
    status: 'signedIn',
    account: { id: 'a1', role: 'agent', fullName: 'Тестовый Агент' },
  }),
}))

const a = ru.agentTasks

function task(patch: Partial<AgentTask> = {}): AgentTask {
  return {
    id: 'g1',
    status: 'assigned',
    period_starts_on: '2026-12-16',
    period_ends_on: '2026-12-31',
    deadline: '2026-12-31T18:00:00Z',
    brand_name: 'Тестовый бренд',
    address: 'Тестовая, 3',
    city_name: 'Бишкек',
    check_limit: 2000,
    questionnaire_version_id: 'v1',
    questions: 10,
    answered: 0,
    requirements: [],
    curator_name: 'Куратор К.',
    return_comment: null,
    updated_at: '2026-12-20T08:00:00Z',
    ...patch,
  }
}

function open(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/agent', element: <TasksPage /> },
      { path: '/agent/tasks/:id', element: <TaskPage /> },
    ],
    { initialEntries: [path] },
  )
  render(<RouterProvider router={router} />)
  return router
}

function setNetwork(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
  act(() => onlineManager.setOnline(online))
}

beforeEach(() => {
  vi.clearAllMocks()
  api.loadAgentTasks.mockResolvedValue({ data: [task()], error: null })
  api.loadAgentTask.mockResolvedValue({ data: task(), error: null })
})
afterEach(() => setNetwork(true))

describe('карточка задания без сети (tester)', () => {
  it('открыта без сети — задание с телефона, а не вечная загрузка', async () => {
    setNetwork(false)
    open('/agent/tasks/g1')
    expect(
      await screen.findByRole('heading', { level: 1, name: /Тестовая, 3/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: a.accept })).toBeInTheDocument()
    expect(api.loadAgentTask).toHaveBeenCalledWith('g1')
  })

  it('на телефоне задания нет — ошибка с «Повторить», а не загрузка', async () => {
    setNetwork(false)
    api.loadAgentTask.mockResolvedValue({ data: null, error: 'network' })
    open('/agent/tasks/g1')
    expect(await screen.findByText(a.errors.network)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ru.ui.retry })).toBeInTheDocument()
  })

  it('повторный заход без сети: перечитать не удалось — видна карточка из кэша', async () => {
    const router = open('/agent/tasks/g1')
    expect(await screen.findByRole('button', { name: a.accept })).toBeInTheDocument()
    await act(() => router.navigate('/agent'))
    // Адрес есть и в заголовке карточки: ждём именно список.
    expect(await screen.findByText('Привет, Тестовый')).toBeInTheDocument()
    setNetwork(false)
    api.loadAgentTask.mockResolvedValue({ data: null, error: 'network' })
    await act(() => router.navigate('/agent/tasks/g1'))
    await waitFor(() => expect(api.loadAgentTask).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: a.accept })).toBeInTheDocument()
    expect(screen.queryByText(a.errors.network)).toBeNull()
  })

  it('принять без сети: ошибка, статус прежний, список не помечен', async () => {
    getQueryClient().setQueryData(queryKeys.agentTasks.list(), { tasks: [task()], offline: false })
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'network' })
    const user = userEvent.setup()
    open('/agent/tasks/g1')
    await user.click(await screen.findByRole('button', { name: a.accept }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.assignment.errors.network)
    expect(screen.getByRole('button', { name: a.accept })).toBeInTheDocument()
    expect(screen.queryByText(a.detail.accepted)).toBeNull()
    expect(api.loadAgentTask).toHaveBeenCalledTimes(1)
    expect(getQueryClient().getQueryState(queryKeys.agentTasks.list())?.isInvalidated).toBe(false)
  })
})

describe('отказ с карточки (tester)', () => {
  it('после отказа список заданий — свежий, без отказанного задания', async () => {
    const user = userEvent.setup()
    // Список уже открывали: в кэше задание ещё «Новое».
    const router = open('/agent')
    expect(await screen.findByText('Привет, Тестовый')).toBeInTheDocument()
    await act(() => router.navigate('/agent/tasks/g1'))
    // У нового задания «Отказаться» есть и в списке: ждём именно карточку.
    await waitFor(() => expect(screen.queryByText('Привет, Тестовый')).toBeNull())
    await user.click(await screen.findByRole('button', { name: a.decline }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByLabelText(a.declineDialog.reasons.known))
    lifecycle.changeAssignment.mockResolvedValue({ status: 'declined', error: null })
    api.loadAgentTasks.mockResolvedValue({ data: [], error: null })
    await user.click(within(dialog).getByRole('button', { name: a.declineDialog.confirm }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent'))
    expect(await screen.findByText(a.declineDialog.done)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/Тестовая, 3/)).toBeNull())
    expect(api.loadAgentTasks).toHaveBeenCalledTimes(2)
  })
})
