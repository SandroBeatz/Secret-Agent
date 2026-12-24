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
  overdue: 0,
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
    const review = await screen.findByRole('region', { name: new RegExp(b.columns.review) })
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
    expect(await screen.findByText('Назначено: Алина С. — Капито, Фрунзе, 112')).toBeInTheDocument()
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

  it('выбранный агент, скрытый поиском, не назначается вслепую; новый агент — новый id запроса', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'Назначить: Капито, Фрунзе, 112' }))
    const dialog = await screen.findByRole('dialog', { name: b.assignDialog.title })
    await user.click(await within(dialog).findByRole('radio', { name: /Бекзат Т\./ }))
    await user.type(within(dialog).getByLabelText(b.assignDialog.search), 'zzz')
    expect(within(dialog).getByRole('button', { name: b.assignDialog.submitEmpty })).toBeDisabled()
    await user.clear(within(dialog).getByLabelText(b.assignDialog.search))
    lifecycle.changeAssignment.mockResolvedValueOnce({ status: null, error: 'network' })
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Бекзат Т.' }))
    await within(dialog).findByRole('alert')
    await user.click(within(dialog).getByRole('radio', { name: /Алина С\./ }))
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    const [first, second] = lifecycle.changeAssignment.mock.calls.map((c) => c[2].request)
    expect(first).not.toBe(second)
  })

  it('просроченное — плашкой сверху, прежнего агента среди кандидатов нет', async () => {
    api.loadBoard.mockResolvedValue({
      data: [task({ id: 't9', status: 'overdue', agent_id: 'a1', agent_name: 'Алина С.' })],
      error: null,
    })
    const user = userEvent.setup()
    open()
    expect(
      await screen.findByText('Не сдано вовремя: Капито, Фрунзе, 112 (Алина С.)'),
    ).toBeInTheDocument()
    // Кнопка есть и в плашке, и на карточке.
    await user.click(
      screen.getAllByRole('button', { name: 'Переназначить: Капито, Фрунзе, 112' })[0]!,
    )
    const dialog = await screen.findByRole('dialog', { name: b.assignDialog.title })
    expect(await within(dialog).findByRole('radio', { name: /Бекзат Т\./ })).toBeInTheDocument()
    expect(within(dialog).queryByRole('radio', { name: /Алина С\./ })).not.toBeInTheDocument()
    expect(within(dialog).getByText(b.assignDialog.overdueHint)).toBeInTheDocument()
  })

  it('просрочка в другом периоде — плашкой, «Открыть» переключает период', async () => {
    const OLD: BoardPeriod = {
      id: 'p0',
      starts_on: '2026-11-16',
      ends_on: '2026-11-30',
      deadline: '2026-11-30T18:00:00Z',
      overdue: 2,
    }
    api.loadBoardPeriods.mockResolvedValue({ data: [PERIOD, OLD], error: null })
    const user = userEvent.setup()
    open()
    expect(
      await screen.findByText('Период 16–30 ноября: 2 просроченных задания'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Открыть период 16–30 ноября' }))
    await vi.waitFor(() => expect(api.loadBoard).toHaveBeenLastCalledWith('p0'))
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
    const reason = within(dialog).getByLabelText(b.cancelDialog.reason)
    expect(reason).toHaveAttribute('aria-invalid', 'true')
    expect(reason).toHaveFocus()
    expect(within(dialog).getByText(ru.assignment.errors.comment_required)).toBeInTheDocument()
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

// ─── Дополнительно (tester, #18): переназначение просрочки, требования, повтор ─

describe('назначение: края', () => {
  const overdue = task({
    id: 't5',
    status: 'overdue',
    brand_name: 'Супара',
    address: 'Логвиненко, 2',
    agent_id: 'a1',
    agent_name: 'Алина С.',
    requirements: ['Оплата картой'],
  })
  const accepted = task({
    id: 't6',
    status: 'accepted',
    brand_name: 'Супара',
    address: 'Токтогула, 9',
    agent_id: 'a2',
    agent_name: 'Бекзат Т.',
    requirements: ['Прийти вдвоём'],
  })
  const assigned = task({
    id: 't7',
    status: 'assigned',
    brand_name: 'Супара',
    address: 'Киевская, 77',
    agent_id: 'a1',
    agent_name: 'Алина С.',
    requirements: ['Оплата картой'],
  })

  async function openAssign(name: string) {
    const user = userEvent.setup()
    open()
    const buttons = await screen.findAllByRole('button', { name })
    await user.click(buttons.at(-1)!)
    const dialog = await screen.findByRole('dialog', { name: b.assignDialog.title })
    return { user, dialog }
  }

  it('просроченное: прежнего агента в списке нет, требования не правятся, 48 часов', async () => {
    api.loadBoard.mockResolvedValue({ data: [overdue], error: null })
    const { user, dialog } = await openAssign('Переназначить: Супара, Логвиненко, 2')
    expect(within(dialog).getByText(b.assignDialog.overdueHint)).toBeInTheDocument()
    await within(dialog).findByRole('radio', { name: /Бекзат Т\./ })
    expect(within(dialog).queryByRole('radio', { name: /Алина С\./ })).not.toBeInTheDocument()
    expect(within(dialog).queryByLabelText(b.assignDialog.requirements)).not.toBeInTheDocument()
    expect(within(dialog).getByText(b.assignDialog.requirementsLocked)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('radio', { name: /Бекзат Т\./ }))
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Бекзат Т.' }))
    expect(api.saveRequirements).not.toHaveBeenCalled()
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith(
      't5',
      'assign',
      expect.objectContaining({ agent: 'a2' }),
    )
  })

  it('принятое: можно сменить агента, но требования заблокированы', async () => {
    api.loadBoard.mockResolvedValue({ data: [accepted], error: null })
    const { user, dialog } = await openAssign('Переназначить: Супара, Токтогула, 9')
    expect(within(dialog).queryByLabelText(b.assignDialog.requirements)).not.toBeInTheDocument()
    expect(within(dialog).getByText('Прийти вдвоём')).toBeInTheDocument()
    await user.click(await within(dialog).findByRole('radio', { name: /Алина С\./ }))
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    expect(api.saveRequirements).not.toHaveBeenCalled()
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith(
      't6',
      'assign',
      expect.objectContaining({ agent: 'a1' }),
    )
  })

  it('требования: пробелы обрезаются, пустые строки пропадают', async () => {
    const { user, dialog } = await openAssign('Назначить: Капито, Фрунзе, 112')
    await user.click(await within(dialog).findByRole('radio', { name: /Алина С\./ }))
    const field = within(dialog).getByLabelText(b.assignDialog.requirements)
    await user.clear(field)
    await user.type(field, '  Первое  \n\n   \nВторое ')
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    expect(api.saveRequirements).toHaveBeenCalledWith('t1', ['Первое', 'Второе'])
  })

  it('требования не сохранились — агента не назначаем', async () => {
    api.saveRequirements.mockResolvedValue('invalid')
    const { user, dialog } = await openAssign('Назначить: Капито, Фрунзе, 112')
    await user.click(await within(dialog).findByRole('radio', { name: /Алина С\./ }))
    await user.type(within(dialog).getByLabelText(b.assignDialog.requirements), '\nЕщё')
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(b.errors.requirements)
    expect(lifecycle.changeAssignment).not.toHaveBeenCalled()
  })

  it('после сбоя сети: повтор с тем же агентом — тот же запрос, с другим — новый', async () => {
    lifecycle.changeAssignment
      .mockResolvedValueOnce({ status: null, error: 'network' })
      .mockResolvedValueOnce({ status: null, error: 'network' })
    const { user, dialog } = await openAssign('Назначить: Капито, Фрунзе, 112')
    await user.click(await within(dialog).findByRole('radio', { name: /Алина С\./ }))
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(ru.assignment.errors.network)
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Алина С.' }))
    await user.click(within(dialog).getByRole('radio', { name: /Бекзат Т\./ }))
    await user.click(within(dialog).getByRole('button', { name: 'Назначить Бекзат Т.' }))
    const calls = lifecycle.changeAssignment.mock.calls as [
      string,
      string,
      { agent: string; request: string },
    ][]
    const [first, retry, other] = calls.map((c) => c[2])
    expect([first?.agent, retry?.agent, other?.agent]).toEqual(['a1', 'a1', 'a2'])
    expect(retry?.request).toBe(first?.request)
    expect(other?.request).not.toBe(first?.request)
  })

  it('окно требований у назначенного: всё стёрто — требований нет', async () => {
    api.loadBoard.mockResolvedValue({ data: [assigned], error: null })
    const user = userEvent.setup()
    open()
    await user.click(
      await screen.findByRole('button', { name: 'Требования: Супара, Киевская, 77' }),
    )
    const dialog = await screen.findByRole('dialog', { name: b.requirementsDialog.title })
    const field = within(dialog).getByLabelText(b.requirementsDialog.label)
    await user.clear(field)
    await user.type(field, '   \n ')
    await user.click(within(dialog).getByRole('button', { name: b.requirementsDialog.save }))
    expect(api.saveRequirements).toHaveBeenCalledWith('t7', [])
  })

  it('у принятого и в работе нет кнопки требований', async () => {
    api.loadBoard.mockResolvedValue({ data: [accepted, TASKS[2]], error: null })
    open()
    await screen.findByText('Токтогула, 9')
    expect(screen.queryByRole('button', { name: /^Требования:/ })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Переназначить: Капито, Ахунбаева, 129' }),
    ).not.toBeInTheDocument()
  })
})
