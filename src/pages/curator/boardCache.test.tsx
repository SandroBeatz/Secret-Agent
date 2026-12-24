import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { BoardPeriod, BoardTask } from '../../lib/board'
import { BoardPage } from './BoardPage'

// Доска куратора на кэше запросов (PR #112, tester): после действия доска свежая, у каждого
// периода — свои задания, поздний ответ старого периода не перетирает новый.

const api = vi.hoisted(() => ({
  loadBoardPeriods: vi.fn(),
  loadBoard: vi.fn(),
  loadAgents: vi.fn(),
  saveRequirements: vi.fn(),
}))
const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))

vi.mock('../../lib/board', async (original) => ({
  ...(await original<typeof import('../../lib/board')>()),
  ...api,
}))
vi.mock('../../lib/assignments', async (original) => ({
  ...(await original<typeof import('../../lib/assignments')>()),
  ...lifecycle,
}))
vi.mock('../../lib/media', () => ({ usePhone: () => false }))

const b = ru.board

const DEC: BoardPeriod = {
  id: 'dec',
  starts_on: '2026-12-16',
  ends_on: '2026-12-31',
  deadline: '2026-12-31T18:00:00Z',
  overdue: 0,
}
const NOV: BoardPeriod = {
  id: 'nov',
  starts_on: '2026-11-16',
  ends_on: '2026-11-30',
  deadline: '2026-11-30T18:00:00Z',
  overdue: 1,
}

function task(patch: Partial<BoardTask>): BoardTask {
  return {
    id: 't1',
    status: 'planned',
    location_id: 'l1',
    brand_name: 'Капито',
    address: 'Тестовая, 1',
    city_name: 'Бишкек',
    curator_id: 'k1',
    agent_id: null,
    agent_name: null,
    reason: null,
    return_comment: null,
    late_until: null,
    check_limit: 2000,
    requirements: [],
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

const DEC_TASKS = [
  task({ id: 'd1', address: 'Декабрьская, 1' }),
  task({
    id: 'd2',
    status: 'assigned',
    address: 'Декабрьская, 2',
    agent_id: 'a1',
    agent_name: 'Агент А.',
  }),
]
const NOV_TASKS = [task({ id: 'n1', address: 'Ноябрьская, 1' })]

function open() {
  const router = createMemoryRouter([{ path: '/curator', element: <BoardPage /> }], {
    initialEntries: ['/curator'],
  })
  return render(<RouterProvider router={router} />)
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.loadBoardPeriods.mockResolvedValue({ data: [DEC, NOV], error: null })
  api.loadBoard.mockImplementation(async (id: string) => ({
    data: id === 'nov' ? NOV_TASKS : DEC_TASKS,
    error: null,
  }))
  api.saveRequirements.mockResolvedValue(null)
})

describe('доска после действия', () => {
  it('отмена: снятое задание пропадает без перезагрузки, периоды тоже свежие', async () => {
    const user = userEvent.setup()
    open()
    await user.click(
      await screen.findByRole('button', { name: 'Отменить задание: Капито, Декабрьская, 2' }),
    )
    const dialog = await screen.findByRole('dialog', { name: b.cancelDialog.title })
    await user.type(within(dialog).getByLabelText(b.cancelDialog.reason), 'Ремонт')
    // База уже без отменённого задания.
    lifecycle.changeAssignment.mockResolvedValue({ status: 'cancelled', error: null })
    api.loadBoard.mockResolvedValue({ data: [DEC_TASKS[0]], error: null })
    const periodsBefore = api.loadBoardPeriods.mock.calls.length
    await user.click(within(dialog).getByRole('button', { name: b.cancelDialog.confirm }))
    expect(await screen.findByText(b.done.cancel)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Декабрьская, 2')).not.toBeInTheDocument())
    expect(screen.getByText('Декабрьская, 1')).toBeInTheDocument()
    // Счётчик просрочки других периодов мог измениться: список периодов перезапрошен.
    expect(api.loadBoardPeriods.mock.calls.length).toBeGreaterThan(periodsBefore)
  })

  it('назначение: карточка переезжает в «Назначено» с именем агента', async () => {
    api.loadAgents.mockResolvedValue({
      data: [
        { id: 'a2', full_name: 'Агент Б.', phone: null, active_tasks: 0, last_visit_at: null },
      ],
      error: null,
    })
    lifecycle.changeAssignment.mockResolvedValue({ status: 'assigned', error: null })
    const user = userEvent.setup()
    open()
    await user.click(
      await screen.findByRole('button', { name: 'Назначить: Капито, Декабрьская, 1' }),
    )
    const dialog = await screen.findByRole('dialog', { name: b.assignDialog.title })
    await user.click(await within(dialog).findByRole('radio', { name: /Агент Б\./ }))
    api.loadBoard.mockResolvedValue({
      data: [
        task({ ...DEC_TASKS[0], status: 'assigned', agent_id: 'a2', agent_name: 'Агент Б.' }),
        DEC_TASKS[1],
      ],
      error: null,
    })
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Агент Б.' }))
    const assigned = screen.getByRole('region', { name: new RegExp(b.columns.assigned) })
    expect(await within(assigned).findByText('Декабрьская, 1')).toBeInTheDocument()
    const planned = screen.getByRole('region', { name: new RegExp(b.columns.planned) })
    expect(within(planned).queryByText('Декабрьская, 1')).not.toBeInTheDocument()
  })
})

describe('смена периода', () => {
  it('у каждого периода свои задания; возврат к прошлому — сразу из кэша', async () => {
    const user = userEvent.setup()
    open()
    expect(await screen.findByText('Декабрьская, 1')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText(b.periodLabel), 'nov')
    expect(await screen.findByText('Ноябрьская, 1')).toBeInTheDocument()
    expect(screen.queryByText('Декабрьская, 1')).not.toBeInTheDocument()
    expect(api.loadBoard).toHaveBeenLastCalledWith('nov')

    // Декабрь уже загружали: показываем сразу, пока идёт тихое обновление.
    const late = deferred<unknown>()
    api.loadBoard.mockReturnValue(late.promise)
    await user.selectOptions(screen.getByLabelText(b.periodLabel), 'dec')
    expect(await screen.findByText('Декабрьская, 1')).toBeInTheDocument()
    expect(screen.queryByText('Ноябрьская, 1')).not.toBeInTheDocument()
    late.resolve({ data: DEC_TASKS, error: null })
  })

  it('пока грузится новый период, задания прошлого не показываются под его названием', async () => {
    const user = userEvent.setup()
    open()
    expect(await screen.findByText('Декабрьская, 1')).toBeInTheDocument()
    const slowNov = deferred<unknown>()
    api.loadBoard.mockImplementation((id: string) =>
      id === 'nov' ? slowNov.promise : Promise.resolve({ data: DEC_TASKS, error: null }),
    )
    await user.selectOptions(screen.getByLabelText(b.periodLabel), 'nov')
    await waitFor(() => expect(api.loadBoard).toHaveBeenLastCalledWith('nov'))
    expect(screen.queryByText('Декабрьская, 1')).not.toBeInTheDocument()
    slowNov.resolve({ data: NOV_TASKS, error: null })
    expect(await screen.findByText('Ноябрьская, 1')).toBeInTheDocument()
    expect(screen.getByLabelText(b.periodLabel)).toHaveValue('nov')
  })
})
