import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { TeamAgent, TeamCurator } from '../../lib/team'
import { TeamPage } from '../admin/TeamPage'
import { AgentsPage } from '../curator/AgentsPage'

const api = vi.hoisted(() => ({
  loadAgents: vi.fn(),
  loadCurators: vi.fn(),
  setActive: vi.fn(),
  deactivateCurator: vi.fn(),
  inviteCurator: vi.fn(),
  curatorLink: vi.fn(),
  createAgent: vi.fn(),
  issueInvite: vi.fn(),
  phone: false,
}))

vi.mock('../../lib/team', async (original) => ({
  ...(await original<typeof import('../../lib/team')>()),
  loadAgents: api.loadAgents,
  loadCurators: api.loadCurators,
  setActive: api.setActive,
  deactivateCurator: api.deactivateCurator,
  inviteCurator: api.inviteCurator,
  curatorLink: api.curatorLink,
}))
vi.mock('../../lib/invites', async (original) => ({
  ...(await original<typeof import('../../lib/invites')>()),
  createAgent: api.createAgent,
  issueInvite: api.issueInvite,
}))
vi.mock('../../lib/media', () => ({ usePhone: () => api.phone }))

const BISHKEK = 'c1'
const OSH = 'c2'
const CITIES = [
  { id: BISHKEK, name: 'Бишкек' },
  { id: OSH, name: 'Ош' },
]

function agent(over: Partial<TeamAgent>): TeamAgent {
  return {
    id: 'a',
    full_name: 'Агент',
    phone: '+996555000002',
    city_id: BISHKEK,
    curator_id: 'k1',
    status: 'active',
    joined: true,
    invite_expires_at: null,
    task_label: null,
    task_status: null,
    visits: 0,
    ...over,
  }
}

const AGENTS: TeamAgent[] = [
  agent({
    id: 'a1',
    full_name: 'Арсен М.',
    task_label: 'Нават · Ахунбаева, 129',
    task_status: 'in_progress',
    visits: 12,
  }),
  agent({ id: 'a2', full_name: 'Алина С.', phone: '+996555000003', visits: 9 }),
  agent({
    id: 'a3',
    full_name: 'Тимур А.',
    phone: '+996555000006',
    joined: false,
    invite_expires_at: '2026-12-30T10:00:00Z',
  }),
  agent({ id: 'a4', full_name: 'Айжан Б.', city_id: OSH, curator_id: 'k2', visits: 6 }),
  agent({ id: 'a5', full_name: 'Данияр К.', status: 'deactivated' }),
]

const CURATORS: TeamCurator[] = [
  {
    id: 'k1',
    full_name: 'Айгерим К.',
    email: 'k1@example.test',
    city_id: BISHKEK,
    status: 'active',
    joined: true,
    agents: 4,
    open_tasks: 0,
  },
  {
    id: 'k3',
    full_name: 'Бакыт Т.',
    email: 'k3@example.test',
    city_id: BISHKEK,
    status: 'active',
    joined: false,
    agents: 0,
    open_tasks: 0,
  },
  {
    id: 'k2',
    full_name: 'Нурлан С.',
    email: 'k2@example.test',
    city_id: OSH,
    status: 'active',
    joined: true,
    agents: 1,
    open_tasks: 0,
  },
]

const tm = ru.team

function open(element: React.ReactElement) {
  const router = createMemoryRouter([{ path: '/', element }])
  render(<RouterProvider router={router} />)
}

beforeEach(() => {
  api.phone = false
  for (const fn of Object.values(api)) if (typeof fn === 'function') fn.mockReset()
  api.loadAgents.mockResolvedValue({ data: { agents: AGENTS, cities: CITIES }, error: null })
  api.loadCurators.mockResolvedValue({ data: CURATORS, error: null })
})

describe('агенты куратора', () => {
  it('список: текущее задание, «свободен», «ещё не вошёл»; отключённые скрыты', async () => {
    open(<AgentsPage />)
    const row = (await screen.findByRole('rowheader', { name: 'Арсен М.' })).closest('tr')!
    expect(within(row).getByText('Нават · Ахунбаева, 129 · в работе')).toBeInTheDocument()
    expect(within(row).getByText('12')).toBeInTheDocument()
    const free = screen.getByRole('rowheader', { name: 'Алина С.' }).closest('tr')!
    expect(within(free).getByText(tm.free)).toBeInTheDocument()
    const invited = screen.getByRole('rowheader', { name: 'Тимур А.' }).closest('tr')!
    expect(within(invited).getByText(tm.notJoined)).toBeInTheDocument()
    expect(within(invited).getByText(tm.status.invited)).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: 'Данияр К.' })).not.toBeInTheDocument()
  })

  it('фильтры со счётчиками и поиск по имени и телефону', async () => {
    open(<AgentsPage />)
    const user = userEvent.setup()
    await screen.findByRole('rowheader', { name: 'Арсен М.' })
    await user.click(screen.getByRole('tab', { name: 'Свободны · 2' }))
    expect(screen.getAllByRole('rowheader').map((r) => r.textContent)).toEqual([
      'Алина С.',
      'Айжан Б.',
    ])
    await user.click(screen.getByRole('tab', { name: 'Приглашены · 1' }))
    expect(screen.getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Тимур А.'])
    await user.click(screen.getByRole('tab', { name: 'Отключены · 1' }))
    expect(screen.getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Данияр К.'])
    await user.click(screen.getByRole('tab', { name: 'Все · 4' }))
    await user.type(screen.getByLabelText(tm.search), '0555 00 00 06')
    expect(screen.getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Тимур А.'])
    await user.clear(screen.getByLabelText(tm.search))
    await user.type(screen.getByLabelText(tm.search), 'али')
    expect(screen.getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Алина С.'])
  })

  it('новый агент: проверка полей, затем ссылка с копированием и мессенджерами', async () => {
    api.createAgent.mockResolvedValue({
      data: { agent_id: 'new', code: 'ABCD-EFGH-JKMN-PQRS', expires_at: '' },
      error: null,
    })
    open(<AgentsPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: tm.inviteAgent }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: tm.create }))
    expect(within(dialog).getByText(tm.invalid.name)).toBeInTheDocument()
    expect(within(dialog).getByText(tm.invalid.phone)).toBeInTheDocument()
    expect(api.createAgent).not.toHaveBeenCalled()

    await user.type(within(dialog).getByLabelText(tm.name), 'Тимур')
    await user.type(within(dialog).getByLabelText(tm.phone), '0555 12 34 56')
    await user.click(within(dialog).getByRole('button', { name: tm.create }))
    expect(api.createAgent).toHaveBeenCalledWith({ full_name: 'Тимур', phone: '+996555123456' })
    const card = await within(dialog).findByRole('region', { name: 'Ссылка готова: Тимур' })
    const url = `${window.location.origin}/i/ABCD-EFGH-JKMN-PQRS`
    expect(within(card).getByText(url)).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: tm.copy }))
    // user-event подменяет буфер обмена своим: читаем из него.
    expect(await navigator.clipboard.readText()).toBe(url)
    expect(within(card).getByRole('button', { name: tm.copied })).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: tm.whatsapp })).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/?text='),
    )
    expect(within(card).getByRole('link', { name: tm.telegram })).toHaveAttribute(
      'href',
      expect.stringContaining(encodeURIComponent(url)),
    )
    expect(api.loadAgents).toHaveBeenCalledTimes(2)
  })

  it('занятый номер — понятная ошибка, окно не закрывается', async () => {
    api.createAgent.mockResolvedValue({ data: null, error: 'phone_taken' })
    open(<AgentsPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: tm.inviteAgent }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText(tm.name), 'Тимур')
    await user.type(within(dialog).getByLabelText(tm.phone), '+996555000002')
    await user.click(within(dialog).getByRole('button', { name: tm.create }))
    expect(await within(dialog).findByText(ru.invite.errors.phone_taken)).toBeInTheDocument()
  })

  it('управление агентом: новая ссылка и отключение с подтверждением', async () => {
    api.issueInvite.mockResolvedValue({
      data: { agent_id: 'a2', code: 'WXYZ-WXYZ-WXYZ-WXYZ', expires_at: '' },
      error: null,
    })
    api.setActive.mockResolvedValue(null)
    open(<AgentsPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Управлять: Алина С.' }))
    const dialog = await screen.findByRole('dialog', { name: 'Алина С.' })
    await user.click(within(dialog).getByRole('button', { name: tm.newLink }))
    expect(api.issueInvite).toHaveBeenCalledWith('a2')
    expect(await within(dialog).findByText(/\/i\/WXYZ-WXYZ-WXYZ-WXYZ$/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: tm.deactivate }))
    expect(within(dialog).getByText(tm.deactivateAgentText)).toBeInTheDocument()
    expect(api.setActive).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: tm.deactivateSure }))
    expect(api.setActive).toHaveBeenCalledWith('a2', false)
  })

  it('агента в работе не отключить: объяснение', async () => {
    api.setActive.mockResolvedValue('agent_busy')
    open(<AgentsPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Управлять: Арсен М.' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: tm.deactivate }))
    await user.click(within(dialog).getByRole('button', { name: tm.deactivateSure }))
    expect(await within(dialog).findByText(tm.errors.agent_busy)).toBeInTheDocument()
  })

  it('отключённого можно включить снова', async () => {
    api.setActive.mockResolvedValue(null)
    open(<AgentsPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('tab', { name: 'Отключены · 1' }))
    await user.click(screen.getByRole('button', { name: 'Управлять: Данияр К.' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: tm.newLink })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: tm.activate }))
    expect(api.setActive).toHaveBeenCalledWith('a5', true)
  })

  it('на телефоне — карточки, всё доступно', async () => {
    api.phone = true
    open(<AgentsPage />)
    const list = await screen.findByRole('list', { name: ru.nav.agents })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(
      within(list).getByText('Нават · Ахунбаева, 129 · в работе · 12 визитов'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: tm.newAgent })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Тимур А\./ })).toBeInTheDocument()
  })

  it('пусто и ошибка загрузки', async () => {
    api.loadAgents.mockResolvedValueOnce({ data: null, error: 'server' })
    open(<AgentsPage />)
    const user = userEvent.setup()
    expect(await screen.findByText(tm.errors.load)).toBeInTheDocument()
    api.loadAgents.mockResolvedValueOnce({ data: { agents: [], cities: CITIES }, error: null })
    await user.click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByText(tm.emptyAgents)).toBeInTheDocument()
  })
})

describe('команда у админа', () => {
  it('кураторы с городом и числом агентов, агенты всех городов с фильтром', async () => {
    open(<TeamPage />)
    const curator = await screen.findByRole('button', { name: /^Айгерим К\./ })
    expect(within(curator).getByText('Бишкек · 4 агента')).toBeInTheDocument()
    expect(
      within(screen.getByRole('button', { name: /^Бакыт Т\./ })).getByText(tm.status.invited),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Агенты · 5' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.selectOptions(screen.getByLabelText(tm.cityFilter), 'Ош')
    expect(screen.getByRole('heading', { name: 'Агенты · 1' })).toBeInTheDocument()
    const row = screen.getByRole('rowheader', { name: 'Айжан Б.' }).closest('tr')!
    expect(within(row).getByText('Нурлан С.')).toBeInTheDocument()
  })

  it('приглашение куратора: проверка полей и ссылка', async () => {
    api.inviteCurator.mockResolvedValue({
      data: { link: 'https://auth.example/v?t=1' },
      error: null,
    })
    open(<TeamPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: tm.inviteCurator }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: tm.create }))
    expect(within(dialog).getByText(tm.invalid.name)).toBeInTheDocument()
    expect(within(dialog).getByText(tm.invalid.email)).toBeInTheDocument()
    expect(within(dialog).getByText(tm.invalid.city)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText(tm.name), 'Бакыт')
    await user.type(within(dialog).getByLabelText(tm.email), 'b@example.kg')
    await user.selectOptions(within(dialog).getByLabelText(tm.city), 'Ош')
    await user.click(within(dialog).getByRole('button', { name: tm.create }))
    expect(api.inviteCurator).toHaveBeenCalledWith({
      full_name: 'Бакыт',
      email: 'b@example.kg',
      city_id: OSH,
    })
    expect(await within(dialog).findByText('https://auth.example/v?t=1')).toBeInTheDocument()
    expect(within(dialog).getByText(tm.curatorLinkNote)).toBeInTheDocument()
  })

  it('занятый email', async () => {
    api.inviteCurator.mockResolvedValue({ data: null, error: 'email_taken' })
    open(<TeamPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: tm.inviteCurator }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText(tm.name), 'Бакыт')
    await user.type(within(dialog).getByLabelText(tm.email), 'k1@example.test')
    await user.selectOptions(within(dialog).getByLabelText(tm.city), 'Бишкек')
    await user.click(within(dialog).getByRole('button', { name: tm.create }))
    expect(await within(dialog).findByText(tm.errors.email_taken)).toBeInTheDocument()
  })

  it('отключение куратора с передачей дел преемнику того же города', async () => {
    api.deactivateCurator.mockResolvedValue(null)
    open(<TeamPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Айгерим К\./ }))
    const dialog = await screen.findByRole('dialog', { name: 'Айгерим К.' })
    await user.click(within(dialog).getByRole('button', { name: tm.deactivate }))
    const successor = within(dialog).getByLabelText(tm.successor)
    // Преемник — только кураторы того же города; единственный подставлен сам.
    expect(
      within(successor)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([tm.choose, 'Бакыт Т.'])
    expect(successor).toHaveValue('k3')
    await user.click(within(dialog).getByRole('button', { name: tm.deactivateSure }))
    expect(api.deactivateCurator).toHaveBeenCalledWith('k1', 'k3')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('у куратора есть агенты, а преемника не выбрали — подсказка, без запроса', async () => {
    open(<TeamPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Айгерим К\./ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: tm.deactivate }))
    await user.selectOptions(within(dialog).getByLabelText(tm.successor), tm.choose)
    await user.click(within(dialog).getByRole('button', { name: tm.deactivateSure }))
    expect(within(dialog).getByText(tm.invalid.successor)).toBeInTheDocument()
    expect(api.deactivateCurator).not.toHaveBeenCalled()
  })

  it('единственного куратора города с агентами отключить нельзя: некому передать', async () => {
    open(<TeamPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Нурлан С\./ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: tm.deactivate }))
    expect(within(dialog).getByText(tm.successorEmpty)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: tm.deactivateSure })).toBeDisabled()
  })

  it('агентов нет, но есть открытые задания и передать некому — отключить нельзя', async () => {
    api.loadCurators.mockResolvedValue({
      data: CURATORS.map((c) => (c.id === 'k2' ? { ...c, agents: 0, open_tasks: 2 } : c)),
      error: null,
    })
    open(<TeamPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Нурлан С\./ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: tm.deactivate }))
    expect(within(dialog).getByText(tm.successorEmpty)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: tm.deactivateSure })).toBeDisabled()
  })

  it('новая ссылка куратору', async () => {
    api.curatorLink.mockResolvedValue({ data: { link: 'https://auth.example/v?t=2' }, error: null })
    open(<TeamPage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Бакыт Т\./ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: tm.newLink }))
    expect(api.curatorLink).toHaveBeenCalledWith('k3')
    expect(await within(dialog).findByText('https://auth.example/v?t=2')).toBeInTheDocument()
  })
})
