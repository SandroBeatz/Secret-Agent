import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { AgentTask } from '../../lib/agentTasks'
import { getQueryClient, queryKeys } from '../../lib/query'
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
    const current = await screen.findByRole('region', { name: a.groups.current })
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

describe('окно отказа во время запроса', () => {
  it('Escape не закрывает окно, пока отказ отправляется', async () => {
    let finish: (value: unknown) => void = () => {}
    lifecycle.changeAssignment.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    open('/agent')
    await user.click(
      await screen.findByRole('button', { name: 'Отказаться от задания: Скайберри, Исанова, 2' }),
    )
    const dialog = await screen.findByRole('dialog', { name: a.declineDialog.title })
    await user.click(within(dialog).getByRole('radio', { name: a.declineDialog.reasons.known }))
    await user.click(within(dialog).getByRole('button', { name: a.declineDialog.confirm }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: a.declineDialog.title })).toBeInTheDocument()
    finish({ status: 'declined', error: null })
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

type Options = { comment?: string; request?: string }

describe('задания агента: повторы и сроки (tester)', () => {
  it('повтор отказа после ошибки сети уходит с тем же request id', async () => {
    lifecycle.changeAssignment
      .mockResolvedValueOnce({ status: null, error: 'network' })
      .mockResolvedValueOnce({ status: 'declined', error: null })
    const user = userEvent.setup()
    open('/agent/tasks/g1')
    await user.click(await screen.findByRole('button', { name: a.decline }))
    const dialog = await screen.findByRole('dialog', { name: a.declineDialog.title })
    await user.click(within(dialog).getByRole('radio', { name: a.declineDialog.reasons.deadline }))
    const confirm = within(dialog).getByRole('button', { name: a.declineDialog.confirm })
    await user.click(confirm)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(ru.assignment.errors.network)
    await user.click(confirm)
    expect(await screen.findByText(a.declineDialog.done)).toBeInTheDocument()
    const calls = lifecycle.changeAssignment.mock.calls as [string, string, Options][]
    expect(calls).toHaveLength(2)
    expect(calls[0]?.[2].request).toEqual(expect.any(String))
    expect(calls[1]?.[2].request).toBe(calls[0]?.[2].request)
    expect(calls[1]?.[2].comment).toBe(a.declineDialog.reasons.deadline)
  })

  it('повтор принятия после ошибки сети уходит с тем же request id', async () => {
    lifecycle.changeAssignment
      .mockResolvedValueOnce({ status: null, error: 'network' })
      .mockResolvedValueOnce({ status: 'accepted', error: null })
    const user = userEvent.setup()
    open('/agent/tasks/g1')
    await user.click(await screen.findByRole('button', { name: a.accept }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.assignment.errors.network)
    api.loadAgentTask.mockResolvedValueOnce({ data: task({ status: 'accepted' }), error: null })
    await user.click(screen.getByRole('button', { name: a.accept }))
    expect(await screen.findByText(a.detail.accepted)).toBeInTheDocument()
    const calls = lifecycle.changeAssignment.mock.calls as [string, string, Options][]
    expect(calls).toHaveLength(2)
    expect(calls[1]?.[2].request).toBe(calls[0]?.[2].request)
  })

  it('отказ с ошибкой базы оставляет диалог открытым и показывает причину', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: null, error: 'invalid_transition' })
    const user = userEvent.setup()
    open('/agent')
    await user.click(
      await screen.findByRole('button', { name: 'Отказаться от задания: Скайберри, Исанова, 2' }),
    )
    const dialog = await screen.findByRole('dialog', { name: a.declineDialog.title })
    await user.click(within(dialog).getByRole('radio', { name: a.declineDialog.reasons.known }))
    await user.click(within(dialog).getByRole('button', { name: a.declineDialog.confirm }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      ru.assignment.errors.invalid_transition,
    )
    expect(screen.queryByText(a.declineDialog.done)).not.toBeInTheDocument()
  })

  it('без куратора в диалоге — общий текст', async () => {
    api.loadAgentTasks.mockResolvedValue({ data: [task({ curator_name: null })], error: null })
    const user = userEvent.setup()
    open('/agent')
    await user.click(
      await screen.findByRole('button', { name: 'Отказаться от задания: Скайберри, Исанова, 2' }),
    )
    const dialog = await screen.findByRole('dialog', { name: a.declineDialog.title })
    expect(within(dialog).getByText(a.declineDialog.textNoCurator)).toBeInTheDocument()
  })

  it('отказаться и принять можно только у нового задания в списке', async () => {
    api.loadAgentTasks.mockResolvedValue({
      data: [
        task({ id: 'o', status: 'overdue', brand_name: 'Нават', address: 'Ахунбаева, 129' }),
        task({ id: 'r', status: 'curator_review', brand_name: 'Капито', address: 'Чуй, 155' }),
      ],
      error: null,
    })
    open('/agent')
    const overdue = await screen.findByRole('region', { name: a.groups.overdue })
    expect(within(overdue).getByText(a.overdueText)).toBeInTheDocument()
    const review = screen.getByRole('region', { name: a.groups.review })
    expect(within(review).getByText(a.reviewText)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Отказаться/ })).not.toBeInTheDocument()
  })

  it('опросник для чтения без баллов; ошибка загрузки видна, повтор и кэш', async () => {
    const user = userEvent.setup()
    open('/agent/tasks/g1')
    content.loadVersionContent.mockResolvedValueOnce({ data: null, error: 'network' })
    await user.click(await screen.findByRole('button', { name: a.detail.readQuestionnaire }))
    expect(await screen.findByRole('alert')).toHaveTextContent(a.detail.questionnaireError)
    // Ещё раз — новая попытка.
    await user.click(screen.getByRole('button', { name: a.detail.readQuestionnaire }))
    expect(await screen.findByText('Да')).toBeInTheDocument()
    // У варианта «Да» 2 балла: агенту баллы не показываются (#72, п. 2).
    expect(document.getElementById('task-questionnaire')).not.toHaveTextContent(/\b2\b|балл/i)
    await user.click(screen.getByRole('button', { name: a.detail.hideQuestionnaire }))
    // Опубликованная версия не меняется: повторное открытие — из кэша, без запроса.
    const calls = content.loadVersionContent.mock.calls.length
    await user.click(screen.getByRole('button', { name: a.detail.readQuestionnaire }))
    expect(screen.getByText('Да')).toBeInTheDocument()
    expect(content.loadVersionContent).toHaveBeenCalledTimes(calls)
  })
})

describe('дни до срока в шапке (tester)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('по ближайшему сроку среди заданий, которые надо сдать', async () => {
    // 31 декабря 01:00 по Бишкеку.
    vi.setSystemTime(new Date('2026-12-30T19:00:00Z'))
    api.loadAgentTasks.mockResolvedValue({
      data: [
        // Принятое с продлением до 3 января — позже нового.
        task({ id: 'c', status: 'accepted', deadline: '2027-01-02T18:00:00Z' }),
        // Новое: срок — конец периода, сегодня.
        task({ id: 'n', status: 'assigned', brand_name: 'Нават' }),
      ],
      error: null,
    })
    open('/agent')
    expect(await screen.findByText(a.today)).toBeInTheDocument()
  })

  it('доработка с прошедшим дедлайном периода не даёт «Срок прошёл» в шапке', async () => {
    vi.setSystemTime(new Date('2027-01-03T06:00:00Z'))
    api.loadAgentTasks.mockResolvedValue({
      data: [
        task({ id: 'r', status: 'returned', return_comment: 'Нет фото чека' }),
        task({
          id: 'n',
          status: 'assigned',
          deadline: '2027-01-15T18:00:00Z',
          brand_name: 'Нават',
        }),
      ],
      error: null,
    })
    open('/agent')
    const fresh = await screen.findByRole('region', { name: a.groups.new })
    expect(within(fresh).getByText('до 15 января')).toBeInTheDocument()
    // 3 января: до 15-го включительно 13 дней, из них «осталось» 12 после сегодняшнего.
    expect(screen.getByText('осталось 12 дней')).toBeInTheDocument()
    expect(screen.queryByText(a.status.overdue)).not.toBeInTheDocument()
  })
})

describe('задания агента и кэш запросов', () => {
  it('принятие на карточке помечает список устаревшим: список не покажет задание новым', async () => {
    lifecycle.changeAssignment.mockResolvedValue({ status: 'accepted', error: null })
    getQueryClient().setQueryData(queryKeys.agentTasks.list(), { tasks: TASKS, offline: false })
    const user = userEvent.setup()
    open('/agent/tasks/g1')
    // Ответ «принято» — только для перечитывания после нажатия, не для первой загрузки.
    const accept = await screen.findByRole('button', { name: a.accept })
    api.loadAgentTask.mockResolvedValueOnce({ data: task({ status: 'accepted' }), error: null })
    await user.click(accept)
    expect(await screen.findByText(a.detail.accepted)).toBeInTheDocument()
    expect(getQueryClient().getQueryState(queryKeys.agentTasks.list())?.isInvalidated).toBe(true)
  })

  it('карточка при каждом заходе сверяется с базой: черновик без сети меняет её мимо кэша', async () => {
    const first = open('/agent/tasks/g1')
    expect(await screen.findByRole('button', { name: a.accept })).toBeInTheDocument()
    expect(api.loadAgentTask).toHaveBeenCalledTimes(1)
    // Ждём именно список: заголовок первого уровня есть и у карточки, а переход рисуется не
    // сразу. Иначе карточка могла не успеть закрыться, и повторного захода не было бы.
    await act(() => first.navigate('/agent'))
    expect(await screen.findByText('Привет, Арсен')).toBeInTheDocument()
    let answer: (value: unknown) => void = () => {}
    api.loadAgentTask.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await act(() => first.navigate('/agent/tasks/g1'))
    // Из кэша сразу, пока база ещё не ответила, и следом — свежий ответ.
    expect(await screen.findByRole('button', { name: a.accept })).toBeInTheDocument()
    expect(api.loadAgentTask).toHaveBeenCalledTimes(2)
    answer({ data: task({ status: 'accepted' }), error: null })
    await waitFor(() => expect(screen.queryByRole('button', { name: a.accept })).toBeNull())
  })
})
