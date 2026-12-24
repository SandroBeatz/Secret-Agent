import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../app/router'
import { ru } from '../i18n/ru'
import { AGENT_ID, CURATOR_ID, PROFILES } from '../test/fakeSupabase'
import { installFakeSupabase, supabaseModule } from '../test/supabaseMock'
import type { AgentTask } from './agentTasks'
import { resetAuthForTests } from './auth'
import type { BoardPeriod, BoardTask } from './board'

// Смена пользователя на открытом экране той же роли (PR #112, tester): кэш запросов очищен,
// и экран показывает данные нового человека, а не прежнего (SPEC: права у каждого свои).

vi.mock('./supabase', () => import('../test/supabaseMock').then((m) => m.supabaseModule))

const board = vi.hoisted(() => ({ loadBoardPeriods: vi.fn(), loadBoard: vi.fn() }))
vi.mock('./board', async (original) => ({
  ...(await original<typeof import('./board')>()),
  ...board,
}))
const agent = vi.hoisted(() => ({ loadAgentTasks: vi.fn() }))
vi.mock('./agentTasks', async (original) => ({
  ...(await original<typeof import('./agentTasks')>()),
  ...agent,
}))

const CURATOR_2 = '00000000-0000-0000-0000-0000000000c2'
const AGENT_2 = '00000000-0000-0000-0000-0000000000e2'
const profiles = {
  ...PROFILES,
  [CURATOR_2]: { role: 'curator' as const, status: 'active' as const, full_name: 'Второй Куратор' },
  [AGENT_2]: { role: 'agent' as const, status: 'active' as const, full_name: 'Второй Агент' },
}
const ACCOUNTS: Record<string, [string, string]> = {
  'curator2@navat.test': [CURATOR_2, 'pass-2'],
  'agent2@navat.test': [AGENT_2, 'pass-2'],
}

const PERIOD: BoardPeriod = {
  id: 'p1',
  starts_on: '2026-12-16',
  ends_on: '2026-12-31',
  deadline: '2026-12-31T18:00:00Z',
  overdue: 0,
}

function boardTask(id: string, address: string): BoardTask {
  return {
    id,
    status: 'planned',
    location_id: id,
    brand_name: 'Нават',
    address,
    city_name: 'Город',
    curator_id: 'k',
    agent_id: null,
    agent_name: null,
    reason: null,
    return_comment: null,
    late_until: null,
    check_limit: 2000,
    requirements: [],
    questions: 10,
    answered: 0,
    score_points: null,
    score_max: null,
    receipt_amount: null,
    photos: null,
    updated_at: '2026-12-20T08:00:00Z',
  }
}

function agentTask(id: string, address: string): AgentTask {
  return {
    id,
    status: 'assigned',
    period_starts_on: '2026-12-16',
    period_ends_on: '2026-12-31',
    deadline: '2026-12-31T18:00:00Z',
    brand_name: 'Нават',
    address,
    city_name: 'Город',
    check_limit: 2000,
    questionnaire_version_id: 'v1',
    questions: 10,
    answered: 0,
    requirements: [],
    curator_name: 'Куратор',
    return_comment: null,
    updated_at: '2026-12-20T08:00:00Z',
  }
}

/** Кто сейчас вошёл в поддельный Supabase: так «база» отвечает своими строками (RLS). */
async function whoIsIn(): Promise<string | undefined> {
  const { data } = await supabaseModule.getSupabase().auth.getSession()
  return data.session?.user.id
}

function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  resetAuthForTests()
  vi.clearAllMocks()
  board.loadBoardPeriods.mockResolvedValue({ data: [PERIOD], error: null })
  board.loadBoard.mockImplementation(async () => ({
    data:
      (await whoIsIn()) === CURATOR_ID
        ? [boardTask('t1', 'Адрес куратора 1')]
        : [boardTask('t2', 'Адрес куратора 2')],
    error: null,
  }))
  agent.loadAgentTasks.mockImplementation(async () => ({
    data:
      (await whoIsIn()) === AGENT_ID
        ? [agentTask('g1', 'Адрес агента 1')]
        : [agentTask('g2', 'Адрес агента 2')],
    error: null,
  }))
})

describe('смена пользователя той же роли', () => {
  // ОШИБКА (PR #112): clearQueryCache() → client.clear() убирает запросы из кэша, но не
  // сообщает экранам, которые уже открыты. Доска не зависит от useAuth и не перерисовывается,
  // поэтому второй куратор видит задания первого, пока не уйдёт с экрана. it.fails: тест станет
  // красным, когда это исправят, — тогда замените it.fails на it.
  it.fails('второй куратор не видит доску первого', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: CURATOR_ID })
    const router = open('/curator')
    expect(await screen.findByText('Адрес куратора 1')).toBeInTheDocument()
    await act(() =>
      fake.auth.signInWithPassword({ email: 'curator2@navat.test', password: 'pass-2' }),
    )
    expect(await screen.findByText('Адрес куратора 2')).toBeInTheDocument()
    expect(screen.queryByText('Адрес куратора 1')).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/curator')
  })

  it('второй агент не видит задания первого', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: AGENT_ID })
    open('/agent')
    expect(await screen.findByText(/Адрес агента 1/)).toBeInTheDocument()
    await act(() =>
      fake.auth.signInWithPassword({ email: 'agent2@navat.test', password: 'pass-2' }),
    )
    expect(await screen.findByText(/Адрес агента 2/)).toBeInTheDocument()
    expect(screen.queryByText(/Адрес агента 1/)).not.toBeInTheDocument()
  })

  it('выход и вход другим куратором: доска первого не мелькает из кэша', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: CURATOR_ID })
    const router = open('/curator')
    expect(await screen.findByText('Адрес куратора 1')).toBeInTheDocument()
    await act(() => router.navigate('/curator/settings'))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: ru.auth.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    // Ответ базы второму куратору задерживаем, чтобы увидеть, что на экране до него.
    let answer: (() => void) | null = null
    board.loadBoard.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ data: [boardTask('t2', 'Адрес куратора 2')], error: null })
        }),
    )
    await act(() =>
      fake.auth.signInWithPassword({ email: 'curator2@navat.test', password: 'pass-2' }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
    await waitFor(() => expect(answer).not.toBeNull())
    expect(screen.queryByText('Адрес куратора 1')).not.toBeInTheDocument()
    act(() => answer!())
    expect(await screen.findByText('Адрес куратора 2')).toBeInTheDocument()
  })
})
