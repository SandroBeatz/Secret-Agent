import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import { getQueryClient } from '../../lib/query'
import type { PlanPeriod, PlanRow } from '../../lib/plan'
import { PlanPage } from './PlanPage'

/** Фоновое обновление всех запросов, как при возврате на вкладку; ждём, пока экран его покажет. */
async function refetchAll() {
  await act(async () => {
    await getQueryClient().refetchQueries()
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const api = vi.hoisted(() => ({
  loadPeriods: vi.fn(),
  loadPlan: vi.fn(),
  savePlan: vi.fn(),
  sendPlan: vi.fn(),
  setDeadline: vi.fn(),
}))
const phone = vi.hoisted(() => ({ value: false }))

vi.mock('../../lib/plan', async (original) => ({
  ...(await original<typeof import('../../lib/plan')>()),
  ...api,
}))
vi.mock('../../lib/media', () => ({ usePhone: () => phone.value }))

const p = ru.plan

const PERIODS: PlanPeriod[] = [
  {
    id: 'p1',
    starts_on: '2026-12-16',
    ends_on: '2026-12-31',
    deadline: '2026-12-31T18:00:00Z',
    plan_sent_at: null,
  },
  {
    id: 'p2',
    starts_on: '2027-01-01',
    ends_on: '2027-01-15',
    deadline: '2027-01-15T18:00:00Z',
    plan_sent_at: null,
  },
]

function row(patch: Partial<PlanRow>): PlanRow {
  return {
    location_id: 'l1',
    city_id: 'c1',
    city_name: 'Бишкек',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    location_active: true,
    location_curator_id: 'k1',
    has_questionnaire: true,
    check_limit: 2000,
    template: ['Горячее + десерт'],
    item_included: null,
    item_curator_id: null,
    item_requirements: null,
    item_changed: null,
    assignment_id: null,
    assignment_status: null,
    assignment_curator_id: null,
    assignment_requirements: null,
    cancelled: false,
    last_visit_at: '2026-12-07T08:00:00Z',
    last_score_points: 91,
    last_score_max: 100,
    ...patch,
  }
}

const ROWS: PlanRow[] = [
  row({}),
  row({
    location_id: 'l2',
    brand_name: 'Капито',
    address: 'Фрунзе, 112',
    check_limit: 2500,
    last_visit_at: null,
    last_score_points: null,
    last_score_max: null,
  }),
  row({
    location_id: 'l3',
    brand_name: 'Скайберри',
    address: 'Токтогула, 98',
    location_active: false,
  }),
  row({
    location_id: 'l4',
    city_id: 'c2',
    city_name: 'Ош',
    address: 'Ленина, 33',
    location_curator_id: null,
  }),
]

const CURATORS = [
  { id: 'k1', full_name: 'Айгерим', city_id: 'c1' },
  { id: 'k3', full_name: 'Бакыт', city_id: 'c1' },
  { id: 'k2', full_name: 'Нурлан', city_id: 'c2' },
]

function open() {
  const router = createMemoryRouter([{ path: '/admin/plan', element: <PlanPage /> }], {
    initialEntries: ['/admin/plan'],
  })
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  phone.value = false
  vi.clearAllMocks()
  api.loadPeriods.mockResolvedValue({ data: PERIODS, error: null })
  api.loadPlan.mockResolvedValue({ data: { rows: ROWS, curators: CURATORS }, error: null })
  api.savePlan.mockResolvedValue(null)
  api.sendPlan.mockResolvedValue({ data: 3, error: null })
})

describe('план периода', () => {
  it('текущий период, итоги и строки по городам', async () => {
    open()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'План: 16–31 декабря' }),
    ).toBeVisible()
    expect(api.loadPlan).toHaveBeenCalledWith('p1')
    const included = screen.getByRole('heading', { name: p.stats.included }).closest('section')!
    expect(included).toHaveTextContent('3 из 4')
    const money = screen.getByRole('heading', { name: p.stats.compensation }).closest('section')!
    expect(money).toHaveTextContent('6 500')
    expect(screen.getByText('Айгерим · Бишкек · 2')).toBeInTheDocument()
    const bishkek = screen.getByRole('region', { name: 'Локации — Бишкек' })
    expect(
      within(bishkek).getByRole('checkbox', { name: 'В плане: Скайберри, Токтогула, 98' }),
    ).not.toBeChecked()
    expect(within(bishkek).getAllByText('91%')).toHaveLength(2)
    expect(screen.getByText('2 из 3 в плане')).toBeInTheDocument()
    expect(screen.getAllByText(p.problem.no_curator).length).toBeGreaterThan(0)
  })

  it('нельзя отправить, пока у локации нет куратора: список проблем', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: p.send }))
    const dialog = await screen.findByRole('dialog', { name: p.problemsTitle })
    expect(
      within(dialog).getByText(`Нават, Ленина, 33: ${p.problem.no_curator}`),
    ).toBeInTheDocument()
    expect(api.sendPlan).not.toHaveBeenCalled()
  })

  it('убрать локацию, сменить куратора, требования — сохранить и отправить', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' }))
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Куратор: Капито, Фрунзе, 112' }),
      'k3',
    )
    await user.click(
      screen.getByRole('button', { name: /изменить требования: Капито, Фрунзе, 112/ }),
    )
    const dialog = await screen.findByRole('dialog', { name: p.requirementsTitle })
    const field = within(dialog).getByLabelText(p.requirementsField)
    await user.clear(field)
    await user.type(field, 'Оплата картой{enter}Прийти вдвоём')
    await user.click(within(dialog).getByRole('button', { name: p.apply }))
    expect(
      screen.getByRole('button', { name: /изменить требования: Капито, Фрунзе, 112/ }),
    ).toHaveTextContent('Оплата картой + Прийти вдвоём')

    await user.click(screen.getByRole('button', { name: p.send }))
    const confirm = await screen.findByRole('dialog', { name: p.sendTitle })
    await user.click(within(confirm).getByRole('button', { name: p.sendConfirm }))
    await waitFor(() => expect(api.sendPlan).toHaveBeenCalledWith('p1'))
    const [period, , choices] = api.savePlan.mock.calls[0]!
    expect(period).toBe('p1')
    expect(Object.fromEntries(choices as Map<string, unknown>)).toEqual({
      l4: { included: false, curatorId: null, requirements: null },
      l2: { included: true, curatorId: 'k3', requirements: ['Оплата картой', 'Прийти вдвоём'] },
    })
    expect(await screen.findByText('Отправлено. Изменились 3 локации.')).toBeInTheDocument()
  })

  it('ошибка отправки показывается сверху', async () => {
    api.sendPlan.mockResolvedValue({ data: null, error: 'assignment_started' })
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' }))
    await user.click(screen.getByRole('button', { name: p.send }))
    await user.click(
      within(await screen.findByRole('dialog', { name: p.sendTitle })).getByRole('button', {
        name: p.sendConfirm,
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(p.errors.assignment_started)
  })

  it('дедлайн: не раньше начала периода', async () => {
    api.setDeadline.mockResolvedValue({
      data: { ...PERIODS[0]!, deadline: '2026-12-29T18:00:00Z' },
      error: null,
    })
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: p.stats.deadlineEdit }))
    const dialog = await screen.findByRole('dialog', { name: p.deadlineTitle })
    const field = within(dialog).getByLabelText(p.deadlineField)
    expect(field).toHaveValue('2026-12-31')
    await user.clear(field)
    await user.type(field, '2026-12-01')
    await user.click(within(dialog).getByRole('button', { name: p.deadlineSave }))
    expect(within(dialog).getByText(p.errors.deadline_early)).toBeInTheDocument()
    await user.clear(field)
    await user.type(field, '2026-12-29')
    await user.click(within(dialog).getByRole('button', { name: p.deadlineSave }))
    await waitFor(() => expect(api.setDeadline).toHaveBeenCalledWith('p1', '2026-12-29'))
    const card = screen.getByRole('heading', { name: p.stats.deadline }).closest('section')!
    expect(card).toHaveTextContent('29 дек')
  })

  it('план текущего периода отправлен — открывается следующий; переход сохраняет правки', async () => {
    api.loadPeriods.mockResolvedValue({
      data: [{ ...PERIODS[0]!, plan_sent_at: '2026-12-16T04:00:00Z' }, PERIODS[1]],
      error: null,
    })
    open()
    const user = userEvent.setup()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'План: 1–15 января' }),
    ).toBeVisible()
    await user.click(screen.getByRole('checkbox', { name: 'В плане: Нават, Ахунбаева, 129' }))
    await user.click(screen.getByRole('radio', { name: /Текущий период/ }))
    await waitFor(() => expect(api.savePlan).toHaveBeenCalledTimes(1))
    expect(api.savePlan.mock.calls[0]![0]).toBe('p2')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'План: 16–31 декабря' }),
    ).toBeVisible()
  })

  it('фоновое обновление с отправленным планом не уводит правки на следующий период', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' }))
    // План текущего периода отправили в другой вкладке: по умолчанию теперь открылся бы следующий.
    api.loadPeriods.mockResolvedValue({
      data: [{ ...PERIODS[0]!, plan_sent_at: '2026-12-20T08:00:00Z' }, PERIODS[1]!],
      error: null,
    })
    await refetchAll()
    expect(screen.getByRole('heading', { level: 1, name: 'План: 16–31 декабря' })).toBeVisible()
    expect(screen.getByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' })).not.toBeChecked()
    expect(api.loadPlan).not.toHaveBeenCalledWith('p2')
    expect(screen.getByRole('button', { name: p.save })).toBeEnabled()
  })

  it('фоновое обновление не удалось: план и несохранённые правки остаются на экране', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' }))
    api.loadPeriods.mockResolvedValue({ data: null, error: 'network' })
    api.loadPlan.mockResolvedValue({ data: null, error: 'network' })
    await refetchAll()
    expect(screen.queryByText(p.errors.network)).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' })).not.toBeChecked()
    // Правки всё ещё несохранённые: кнопка доступна, уход со страницы переспросит.
    expect(screen.getByRole('button', { name: p.save })).toBeEnabled()
  })

  it('уход в другой раздел с несохранёнными правками — спрашиваем', async () => {
    const router = createMemoryRouter(
      [
        { path: '/admin/plan', element: <PlanPage /> },
        { path: '/admin/locations', element: <h1>Локации</h1> },
      ],
      { initialEntries: ['/admin/plan'] },
    )
    render(<RouterProvider router={router} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' }))
    void router.navigate('/admin/locations')
    const dialog = await screen.findByRole('dialog', { name: p.leaveTitle })
    await user.click(within(dialog).getByRole('button', { name: p.stay }))
    expect(screen.getByRole('checkbox', { name: 'В плане: Нават, Ленина, 33' })).not.toBeChecked()
    void router.navigate('/admin/locations')
    await user.click(
      within(await screen.findByRole('dialog', { name: p.leaveTitle })).getByRole('button', {
        name: p.leaveConfirm,
      }),
    )
    expect(await screen.findByRole('heading', { name: 'Локации' })).toBeVisible()
  })

  it('правку опередил агент — её можно отменить', async () => {
    api.loadPlan.mockResolvedValue({
      data: {
        rows: [
          row({
            item_included: false,
            item_changed: true,
            assignment_id: 'a1',
            assignment_status: 'assigned',
            assignment_curator_id: 'k1',
            assignment_requirements: [],
          }),
        ],
        curators: CURATORS,
      },
      error: null,
    })
    open()
    const user = userEvent.setup()
    expect(await screen.findByText(p.problem.assignment_started)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Отменить правку/ }))
    expect(screen.queryByText(p.problem.assignment_started)).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'В плане: Нават, Ахунбаева, 129' })).toBeChecked()
    // Флажок заблокирован (агент назначен): фокус — на ячейку с адресом.
    await waitFor(() =>
      expect(screen.getByRole('rowheader', { name: /Ахунбаева, 129/ })).toHaveFocus(),
    )
  })

  it('у отправленного задания «Вернуть шаблон бренда» записывает шаблон явно', async () => {
    api.loadPlan.mockResolvedValue({
      data: {
        rows: [
          row({
            assignment_id: 'a1',
            assignment_status: 'planned',
            assignment_curator_id: 'k1',
            assignment_requirements: ['Своё'],
          }),
        ],
        curators: CURATORS,
      },
      error: null,
    })
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /изменить требования/ }))
    const dialog = await screen.findByRole('dialog', { name: p.requirementsTitle })
    await user.click(within(dialog).getByRole('button', { name: p.useTemplate }))
    await user.click(within(dialog).getByRole('button', { name: p.apply }))
    await user.click(screen.getByRole('button', { name: p.save }))
    await waitFor(() => expect(api.savePlan).toHaveBeenCalled())
    const choices = api.savePlan.mock.calls[0]![2] as Map<string, { requirements: unknown }>
    expect(choices.get('l1')?.requirements).toEqual(['Горячее + десерт'])
  })

  it('на телефоне — только просмотр', async () => {
    phone.value = true
    open()
    // Пометку «только просмотр» показывает уже скелетон: ждём сами данные.
    expect(await screen.findByRole('list', { name: 'Бишкек' })).toHaveTextContent('Ахунбаева, 129')
    expect(screen.getByText(p.readOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: p.send })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })
})
