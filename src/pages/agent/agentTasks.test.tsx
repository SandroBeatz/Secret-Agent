import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { AgentTask } from '../../lib/agentTasks'
import { TaskPage } from './TaskPage'
import { TasksPage } from './TasksPage'

const api = vi.hoisted(() => ({ loadAgentTasks: vi.fn(), loadAgentTask: vi.fn() }))
const lifecycle = vi.hoisted(() => ({ changeAssignment: vi.fn() }))
const content = vi.hoisted(() => ({ loadVersionContent: vi.fn() }))

vi.mock('../../lib/agentTasks', async (original) => ({
  ...(await original<typeof import('../../lib/agentTasks')>()),
  ...api,
}))
vi.mock('../../lib/assignments', async (original) => ({
  ...(await original<typeof import('../../lib/assignments')>()),
  ...lifecycle,
}))
vi.mock('../../lib/questionnaires', async (original) => ({
  ...(await original<typeof import('../../lib/questionnaires')>()),
  ...content,
}))
vi.mock('../../lib/auth', async (original) => ({
  ...(await original<typeof import('../../lib/auth')>()),
  useAuth: () => ({
    status: 'signedIn',
    account: { id: 'a1', role: 'agent', fullName: 'Арсен Маматов' },
  }),
}))

const a = ru.agentTasks

function task(patch: Partial<AgentTask>): AgentTask {
  return {
    id: 'g1',
    status: 'assigned',
    period_starts_on: '2026-12-16',
    period_ends_on: '2026-12-31',
    deadline: '2026-12-31T18:00:00Z',
    brand_name: 'Скайберри',
    address: 'Исанова, 2',
    city_name: 'Бишкек',
    check_limit: 2000,
    questionnaire_version_id: 'v1',
    questions: 52,
    answered: 0,
    requirements: ['Пицца или паста + напиток'],
    curator_name: 'Айгерим',
    return_comment: null,
    updated_at: '2026-12-20T08:00:00Z',
    ...patch,
  }
}

const TASKS = [
  task({}),
  task({
    id: 'g2',
    status: 'in_progress',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    answered: 34,
    questions: 56,
  }),
  task({
    id: 'g3',
    status: 'returned',
    brand_name: 'Капито',
    address: 'Чуй, 155',
    return_comment: 'Нет фото чека',
  }),
]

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

beforeEach(() => {
  vi.clearAllMocks()
  api.loadAgentTasks.mockResolvedValue({ data: TASKS, error: null })
  api.loadAgentTask.mockImplementation(async (id: string) => ({
    data: TASKS.find((t) => t.id === id) ?? null,
    error: null,
  }))
  lifecycle.changeAssignment.mockResolvedValue({ status: 'declined', error: null })
  content.loadVersionContent.mockResolvedValue({
    data: [
      {
        id: 's1',
        title: 'Встреча',
        position: 0,
        questions: [
          {
            id: 'q1',
            section_id: 's1',
            category_id: 'c',
            text: 'Поприветствовали по стандарту?',
            hints: ['«Добро пожаловать!»'],
            not_applicable: 'forbidden',
            photo: 'required',
            note_required_below: null,
            show_if_question_id: null,
            show_if_option_ids: null,
            position: 0,
            question_options: [{ id: 'o', points: 2, label: 'Да', position: 0 }],
          },
        ],
      },
    ],
    error: null,
  })
})

describe('мои задания', () => {
  it('приветствие, группы, прогресс и доработка', async () => {
    open('/agent')
    expect(await screen.findByText('Привет, Арсен')).toBeInTheDocument()
    const current = screen.getByRole('region', { name: a.groups.current })
    expect(within(current).getByText('34 / 56')).toBeInTheDocument()
    expect(within(current).getByText('Куратор вернул: Нет фото чека')).toBeInTheDocument()
    const fresh = screen.getByRole('region', { name: a.groups.new })
    expect(within(fresh).getByText('до 31 декабря')).toBeInTheDocument()
  })

  it('пусто и ошибка', async () => {
    api.loadAgentTasks.mockResolvedValueOnce({ data: null, error: 'network' })
    const user = userEvent.setup()
    open('/agent')
    expect(await screen.findByText(a.errors.network)).toBeInTheDocument()
    api.loadAgentTasks.mockResolvedValueOnce({ data: [], error: null })
    await user.click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByText(a.empty)).toBeInTheDocument()
  })

  it('отказ: причина обязательна, «Другое» — с комментарием', async () => {
    const user = userEvent.setup()
    open('/agent')
    await user.click(
      await screen.findByRole('button', { name: 'Отказаться от задания: Скайберри, Исанова, 2' }),
    )
    const dialog = await screen.findByRole('dialog', { name: a.declineDialog.title })
    expect(within(dialog).getByText('Айгерим увидит причину и передаст локацию другому агенту.'))
    const confirm = within(dialog).getByRole('button', { name: a.declineDialog.confirm })
    expect(confirm).toBeDisabled()
    await user.click(within(dialog).getByRole('radio', { name: a.declineDialog.reasons.other }))
    await user.click(confirm)
    expect(lifecycle.changeAssignment).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('textbox')).toHaveFocus()
    await user.click(within(dialog).getByRole('radio', { name: a.declineDialog.reasons.away }))
    await user.type(within(dialog).getByRole('textbox'), 'до пятницы')
    await user.click(confirm)
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith(
      'g1',
      'decline',
      expect.objectContaining({ comment: 'Заболел или уезжаю: до пятницы' }),
    )
    expect(await screen.findByText(a.declineDialog.done)).toBeInTheDocument()
  })
})

describe('карточка задания', () => {
  it('требования, опросник для чтения, принятие', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: 'accepted', error: null })
    const user = userEvent.setup()
    open('/agent/tasks/g1')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Скайберри, Исанова, 2' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Пицца или паста + напиток')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: a.detail.readQuestionnaire }))
    expect(await screen.findByText('Поприветствовали по стандарту?')).toBeInTheDocument()
    expect(screen.getByText('Стандарт: «Добро пожаловать!»')).toBeInTheDocument()
    expect(screen.getByText(a.detail.photoRequired)).toBeInTheDocument()
    api.loadAgentTask.mockResolvedValueOnce({ data: task({ status: 'accepted' }), error: null })
    await user.click(screen.getByRole('button', { name: a.accept }))
    expect(lifecycle.changeAssignment).toHaveBeenCalledWith('g1', 'accept', expect.anything())
    expect(await screen.findByText(a.detail.accepted)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: a.accept })).not.toBeInTheDocument()
  })

  it('ошибка принятия видна', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'deadline_passed' })
    const user = userEvent.setup()
    open('/agent/tasks/g1')
    await user.click(await screen.findByRole('button', { name: a.accept }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.assignment.errors.deadline_passed)
  })

  it('чужое или снятое задание', async () => {
    open('/agent/tasks/zzz')
    expect(await screen.findByText(a.detail.notFound)).toBeInTheDocument()
  })

  it('отказ с карточки возвращает к списку с сообщением', async () => {
    const user = userEvent.setup()
    const router = open('/agent/tasks/g1')
    await user.click(await screen.findByRole('button', { name: a.decline }))
    const dialog = await screen.findByRole('dialog', { name: a.declineDialog.title })
    await user.click(within(dialog).getByRole('radio', { name: a.declineDialog.reasons.known }))
    await user.click(within(dialog).getByRole('button', { name: a.declineDialog.confirm }))
    expect(await screen.findByText(a.declineDialog.done)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/agent')
  })
})
