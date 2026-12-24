import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { AgentTask } from '../../lib/agentTasks'
import { getQueryClient, queryKeys } from '../../lib/query'
import type { Visit } from '../../lib/visit'
import { VisitCheckPage } from './VisitCheckPage'

// Отправка отчёта агентом (tester, PR #114): после отправки задание уходит на проверку, и
// список заданий, карточка и история (выплаты) агента не должны показать его прежним.
// Обрыв сети посреди отправки: кэш не трогаем, повтор идёт с тем же номером запроса.

const submit = vi.hoisted(() => ({ submitReport: vi.fn() }))
vi.mock('../../lib/submit', async (original) => ({
  ...(await original<typeof import('../../lib/submit')>()),
  ...submit,
  visitMissing: () => ({
    visit: false,
    answers: [],
    notes: [],
    receiptPhoto: false,
    receiptAmount: false,
    review: false,
  }),
}))
const offline = vi.hoisted(() => ({
  sync: vi.fn(),
  syncState: vi.fn(),
  rememberSubmitted: vi.fn(),
}))
vi.mock('../../lib/offline', async (original) => ({
  ...(await original<typeof import('../../lib/offline')>()),
  ...offline,
}))
vi.mock('./Photos', () => ({ PhotoPicker: () => null }))

function task(): AgentTask {
  return {
    id: 'g1',
    status: 'in_progress',
    period_starts_on: '2026-12-16',
    period_ends_on: '2026-12-31',
    deadline: '2026-12-31T18:00:00Z',
    brand_name: 'Тестовый бренд',
    address: 'Тестовая, 1',
    city_name: 'Бишкек',
    check_limit: 2000,
    questionnaire_version_id: 'v1',
    questions: 0,
    answered: 0,
    requirements: [],
    curator_name: 'Куратор К.',
    return_comment: null,
    updated_at: '2026-12-20T08:00:00Z',
  }
}

const VISIT: Visit = {
  task: task(),
  report: {
    id: 'r1',
    waiter_name: 'Официант',
    visit_started_at: '2026-12-20T07:00:00Z',
    visit_ended_at: '2026-12-20T08:00:00Z',
    guests: 2,
    review: 'Отзыв',
    receipt_amount: 1500,
    receipt_path: 'g1/r1/receipt.jpg',
  },
  sections: [],
  categories: [],
  answers: {},
  photos: [],
  requirements: [],
}

vi.mock('./useVisit', async (original) => ({
  ...(await original<typeof import('./useVisit')>()),
  useVisit: () => ({
    load: { state: 'ready', visit: VISIT },
    reload: async () => {},
    save: 'saved',
    online: true,
    setAnswer: () => {},
    persist: () => {},
    setDetails: () => {},
    setRequirement: () => {},
  }),
}))

/** Экраны агента, которые уже открывали: их данные лежат в кэше. */
const AGENT_KEYS = [
  queryKeys.agentTasks.list(),
  queryKeys.agentTasks.detail('g1'),
  queryKeys.payouts.history(),
]

function open() {
  const router = createMemoryRouter(
    [
      { path: '/agent/tasks/:id/check', element: <VisitCheckPage /> },
      { path: '/agent/tasks/:id/submitted', element: <h1>submitted</h1> },
    ],
    { initialEntries: ['/agent/tasks/g1/check'] },
  )
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  vi.clearAllMocks()
  offline.sync.mockResolvedValue(undefined)
  offline.syncState.mockReturnValue('saved')
  for (const key of AGENT_KEYS) getQueryClient().setQueryData(key, { tasks: [], offline: false })
})

const s = ru.submit

describe('отправка отчёта и кэш запросов (tester)', () => {
  it('отправлен: список заданий, карточка и история агента устарели', async () => {
    const user = userEvent.setup()
    submit.submitReport.mockResolvedValue({ status: 'curator_review', error: null })
    const router = open()
    await user.click(await screen.findByRole('button', { name: new RegExp(s.send) }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent/tasks/g1/submitted'))
    expect(offline.rememberSubmitted).toHaveBeenCalledWith('g1', 'curator_review')
    for (const key of AGENT_KEYS)
      expect(getQueryClient().getQueryState(key)?.isInvalidated, String(key)).toBe(true)
  })

  it('сеть пропала посреди отправки: кэш прежний, повтор — с тем же номером запроса', async () => {
    const user = userEvent.setup()
    submit.submitReport.mockResolvedValueOnce({ status: null, error: 'network' })
    const router = open()
    const send = await screen.findByRole('button', { name: new RegExp(s.send) })
    await user.click(send)
    expect(await screen.findByRole('alert')).toHaveTextContent(s.errors.network)
    expect(router.state.location.pathname).toBe('/agent/tasks/g1/check')
    expect(offline.rememberSubmitted).not.toHaveBeenCalled()
    for (const key of AGENT_KEYS)
      expect(getQueryClient().getQueryState(key)?.isInvalidated, String(key)).toBe(false)

    submit.submitReport.mockResolvedValueOnce({ status: 'curator_review', error: null })
    await user.click(send)
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent/tasks/g1/submitted'))
    const [first, second] = submit.submitReport.mock.calls
    // Первая попытка могла дойти: тот же номер не создаст второй отчёт.
    expect(second![1]).toBe(first![1])
    expect(getQueryClient().getQueryState(queryKeys.agentTasks.list())?.isInvalidated).toBe(true)
  })

  it('правки не дошли до сервера: отчёт не отправляется, кэш прежний', async () => {
    const user = userEvent.setup()
    offline.syncState.mockReturnValue('local')
    open()
    await user.click(await screen.findByRole('button', { name: new RegExp(s.send) }))
    expect(await screen.findByRole('alert')).toHaveTextContent(s.errors.unsent)
    expect(submit.submitReport).not.toHaveBeenCalled()
    expect(getQueryClient().getQueryState(queryKeys.agentTasks.list())?.isInvalidated).toBe(false)
  })
})
