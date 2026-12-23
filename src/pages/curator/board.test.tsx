import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { BoardAgent, BoardPeriod, BoardTask } from '../../lib/board'
import { BoardPage } from './BoardPage'

const api = vi.hoisted(() => ({
  loadBoardPeriods: vi.fn(),
  loadBoard: vi.fn(),
  loadAgents: vi.fn(),
  saveRequirements: vi.fn(),
}))
const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))
const phone = vi.hoisted(() => ({ value: false }))

vi.mock('../../lib/board', async (original) => ({
  ...(await original<typeof import('../../lib/board')>()),
  ...api,
}))
vi.mock('../../lib/assignments', async (original) => ({
  ...(await original<typeof import('../../lib/assignments')>()),
  ...lifecycle,
}))
vi.mock('../../lib/media', () => ({ usePhone: () => phone.value }))

const b = ru.board

const PERIOD: BoardPeriod = {
  id: 'p1',
  starts_on: '2026-12-16',
  ends_on: '2026-12-31',
  deadline: '2026-12-31T18:00:00Z',
}

function task(patch: Partial<BoardTask>): BoardTask {
  return {
    id: 't1',
    status: 'planned',
    location_id: 'l1',
    brand_name: 'Капито',
    address: 'Фрунзе, 112',
    city_name: 'Бишкек',
    curator_id: 'k1',
    agent_id: null,
    agent_name: null,
    reason: null,
    return_comment: null,
    late_until: null,
    check_limit: 2000,
    requirements: ['Оплата картой'],
    questions: 56,
    answered: 0,
    score_points: null,
    score_max: null,
    receipt_amount: null,
    photos: null,
    updated_at: '2026-12-20T08:00:00Z',
    ...patch,
  }
}

const TASKS = [
  task({}),
  task({
    id: 't2',
    status: 'declined',
    brand_name: 'Нават',
    address: 'Карпинка, 31',
    agent_id: 'a2',
    agent_name: 'Данияр К.',
    reason: 'Заболел',
    requirements: [],
  }),
  task({
    id: 't3',
    status: 'in_progress',
    address: 'Ахунбаева, 129',
    agent_id: 'a3',
    agent_name: 'Арсен М.',
    answered: 34,
    requirements: [],
  }),
  task({
    id: 't4',
    status: 'curator_review',
    address: 'Чуй, 155',
    agent_id: 'a1',
    agent_name: 'Алина С.',
    score_points: 61,
    score_max: 100,
    receipt_amount: 2340,
    photos: 14,
    requirements: [],
  }),
]

const AGENTS: BoardAgent[] = [
  { id: 'a1', full_name: 'Алина С.', phone: null, active_tasks: 1, last_visit_at: null },
  {
    id: 'a2',
    full_name: 'Бекзат Т.',
    phone: null,
    active_tasks: 0,
    last_visit_at: '2026-12-02T08:00:00Z',
  },
]

function open() {
  const router = createMemoryRouter([{ path: '/curator', element: <BoardPage /> }], {
    initialEntries: ['/curator'],
  })
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  phone.value = false
  vi.clearAllMocks()
  api.loadBoardPeriods.mockResolvedValue({ data: [PERIOD], error: null })
  api.loadBoard.mockResolvedValue({ data: TASKS, error: null })
  api.loadAgents.mockResolvedValue({ data: AGENTS, error: null })
  api.saveRequirements.mockResolvedValue(null)
  lifecycle.changeAssignment.mockResolvedValue({ status: 'assigned', error: null })
})

describe('доска периода', () => {
  it('колонки, карточки и отказ сверху', async () => {
    open()
    expect(await screen.findByRole('heading', { level: 1, name: b.title })).toBeInTheDocument()
    const review = screen.getByRole('region', { name: new RegExp(b.columns.review) })
    expect(
      within(review).getByText('Чек 2 340 сом, выше лимита на 340 сом · 14 фото'),
    ).toBeVisible()
    expect(within(review).getByText('61%')).toBeInTheDocument()
    const working = screen.getByRole('region', { name: new RegExp(b.columns.working) })
    expect(within(working).getByText('Черновик · 34 из 56 вопросов')).toBeInTheDocument()
    expect(
      screen.getByText('Данияр К. отказался от Нават, Карпинка, 31: Заболел'),
    ).toBeInTheDocument()
    // Сданный отчёт не отменить.
    expect(
      within(review).queryByRole('button', { name: /Отменить задание/ }),
    ).not.toBeInTheDocument()
  })

  it('назначение: повтор предупреждает, требования сохраняются до назначения', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'Назначить: Капито, Фрунзе, 112' }))
    const dialog = await screen.findByRole('dialog', { name: b.assignDialog.title })
    await user.click(await within(dialog).findByRole('radio', { name: /Бекзат Т\./ }))
    expect(within(dialog).getByText(/Агент уже был здесь 2 декабря\./)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('radio', { name: /Алина С\./ }))
    const requirements = within(dialog).getByLabelText(b.assignDialog.requirements)
    await user.type(requirements, '\nПрийти вдвоём')
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    expect(api.saveRequirements).toHaveBeenCalledWith('t1', ['Оплата картой', 'Прийти вдвоём'])
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith(
      't1',
      'assign',
      expect.objectContaining({ agent: 'a1' }),
    )
    expect(await screen.findByText('Назначено: Алина С.')).toBeInTheDocument()
    expect(api.loadBoard).toHaveBeenCalledTimes(2)
  })

  it('без правок требований назначает сразу; ошибку базы показывает в окне', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'invalid_transition' })
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'Назначить: Капито, Фрунзе, 112' }))
    const dialog = await screen.findByRole('dialog', { name: b.assignDialog.title })
    await user.click(await within(dialog).findByRole('radio', { name: /Алина С\./ }))
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    expect(api.saveRequirements).not.toHaveBeenCalled()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      ru.assignment.errors.invalid_transition,
    )
  })

  it('отмена требует причину', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: 'cancelled', error: null })
    const user = userEvent.setup()
    open()
    await user.click(
      await screen.findByRole('button', { name: 'Отменить задание: Капито, Ахунбаева, 129' }),
    )
    const dialog = await screen.findByRole('dialog', { name: b.cancelDialog.title })
    await user.click(within(dialog).getByRole('button', { name: b.cancelDialog.confirm }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      ru.assignment.errors.comment_required,
    )
    expect(lifecycle.changeAssignment).not.toHaveBeenCalled()
    await user.type(within(dialog).getByLabelText(b.cancelDialog.reason), ' Ремонт ')
    await user.click(within(dialog).getByRole('button', { name: b.cancelDialog.confirm }))
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith(
      't3',
      'cancel',
      expect.objectContaining({ comment: 'Ремонт' }),
    )
    expect(await screen.findByText(b.done.cancel)).toBeInTheDocument()
  })

  it('ошибка загрузки и повтор', async () => {
    api.loadBoard.mockResolvedValueOnce({ data: null, error: 'network' })
    const user = userEvent.setup()
    open()
    expect(await screen.findByText(b.errors.network)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByText('Фрунзе, 112')).toBeInTheDocument()
  })

  it('пустая доска', async () => {
    api.loadBoard.mockResolvedValue({ data: [], error: null })
    open()
    expect(await screen.findByText(b.empty)).toBeInTheDocument()
  })

  it('на телефоне колонки — вкладки', async () => {
    phone.value = true
    const user = userEvent.setup()
    open()
    const tab = await screen.findByRole('tab', { name: 'Не назначено · 1' })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Фрунзе, 112')).toBeInTheDocument()
    expect(screen.queryByText('Чуй, 155')).not.toBeInTheDocument()
    // Пустой «Просрочено» не показываем.
    expect(screen.queryByRole('tab', { name: /Просрочено/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'На проверке · 1' }))
    expect(screen.getByText('Чуй, 155')).toBeInTheDocument()
  })
})
