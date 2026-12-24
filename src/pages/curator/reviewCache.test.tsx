import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import { getQueryClient, queryKeys } from '../../lib/query'
import type { Review } from '../../lib/review'
import { ReviewPage } from './ReviewPage'

// Проверка отчёта на кэше запросов: решение куратора или админа обновляет и сам отчёт, и всё,
// где виден его статус (очередь, доска, выплаты, аналитика, отчёты заведениям, задания).

const api = vi.hoisted(() => ({
  loadReview: vi.fn(),
  approveReport: vi.fn(),
  returnReport: vi.fn(),
  returnToCurator: vi.fn(),
}))
vi.mock('../../lib/review', async (original) => ({
  ...(await original<typeof import('../../lib/review')>()),
  ...api,
}))
vi.mock('../agent/Photos', () => ({ ReportPhotos: () => null }))

const r = ru.reviewReport

function review(status: Review['task']['status']): Review {
  return {
    task: {
      id: 'a1',
      status,
      brand_name: 'Капито',
      address: 'Тестовая, 1',
      city_name: 'Бишкек',
      agent_name: 'Агент А.',
      curator_name: 'Куратор К.',
      period_starts_on: '2026-12-01',
      period_ends_on: '2026-12-15',
      submitted_at: '2026-12-10T08:00:00Z',
      score_points: 10,
      score_max: 12,
      receipt_amount: 1500,
      check_limit: 2000,
      returns: 0,
      return_comment: null,
      updated_at: '2026-12-10T08:00:00Z',
    },
    report: {
      id: 'r1',
      questionnaire_version_id: 'v1',
      waiter_name: null,
      visit_started_at: null,
      visit_ended_at: null,
      guests: null,
      review: null,
      receipt_amount: 1500,
      receipt_path: null,
      score_points: 10,
      score_max: 12,
      score_details: null,
      submitted_at: '2026-12-10T08:00:00Z',
    },
    sections: [],
    categories: [],
    answers: {},
    photos: [],
    requirements: [],
    lastReturn: null,
    history: [],
  }
}

function open(role: 'curator' | 'admin' = 'curator') {
  const router = createMemoryRouter(
    [{ path: `/${role}/review/:id`, element: <ReviewPage role={role} /> }],
    { initialEntries: [`/${role}/review/a1`] },
  )
  return render(<RouterProvider router={router} />)
}

/** Экраны, которые уже открывали: их данные лежат в кэше. */
const OTHER = [
  queryKeys.review.queue('curator'),
  queryKeys.board.tasks('p1'),
  queryKeys.payouts.register('p1'),
  queryKeys.venueReports.month('2026-12'),
  queryKeys.analytics.dashboard('p1', null, null),
  queryKeys.agentTasks.list(),
  queryKeys.plan.rows('p1'),
]

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of OTHER) getQueryClient().setQueryData(key, [])
})

describe('проверка отчёта на кэше', () => {
  it('одобрение куратора: новый статус на экране и устаревшие разделы', async () => {
    const user = userEvent.setup()
    api.loadReview.mockResolvedValueOnce({ data: review('curator_review'), error: null })
    api.approveReport.mockResolvedValue({ status: 'admin_review', error: null })
    open()
    const approve = await screen.findByRole('button', { name: r.approve })
    api.loadReview.mockResolvedValue({ data: review('admin_review'), error: null })
    await user.click(approve)
    expect(await screen.findByText(r.approved)).toBeInTheDocument()
    expect(api.loadReview).toHaveBeenCalledTimes(2)
    // Решение больше не за куратором: кнопок нет.
    expect(screen.queryByRole('button', { name: r.approve })).toBeNull()
    for (const key of OTHER)
      expect(getQueryClient().getQueryState(key)?.isInvalidated, String(key)).toBe(true)
  })

  it('возврат админом куратору тоже обновляет выплаты и очередь', async () => {
    const user = userEvent.setup()
    api.loadReview.mockResolvedValueOnce({ data: review('admin_review'), error: null })
    api.returnToCurator.mockResolvedValue({ status: 'curator_review', error: null })
    open('admin')
    await user.click(await screen.findByRole('button', { name: ru.adminReview.return }))
    await user.type(
      await screen.findByLabelText(ru.adminReview.returnComment, { exact: false }),
      'Нет фото чека',
    )
    api.loadReview.mockResolvedValue({ data: review('curator_review'), error: null })
    await user.click(screen.getByRole('button', { name: r.returnSend }))
    expect(await screen.findByText(ru.adminReview.returned)).toBeInTheDocument()
    expect(getQueryClient().getQueryState(queryKeys.payouts.register('p1'))?.isInvalidated).toBe(
      true,
    )
    expect(getQueryClient().getQueryState(queryKeys.review.queue('curator'))?.isInvalidated).toBe(
      true,
    )
  })

  it('отчёт уже в другом статусе: экран показывает, каким он стал', async () => {
    const user = userEvent.setup()
    api.loadReview.mockResolvedValueOnce({ data: review('curator_review'), error: null })
    // Повтор запроса вернул статус прежнего действия: отчёт уже вернули агенту.
    api.approveReport.mockResolvedValue({ status: 'returned', error: null })
    open()
    const approve = await screen.findByRole('button', { name: r.approve })
    api.loadReview.mockResolvedValue({ data: review('returned'), error: null })
    await user.click(approve)
    expect(await screen.findByText(r.errors.invalid_transition)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: r.approve })).toBeNull())
  })

  it('повторный заход на отчёт — сразу из кэша, без загрузки', async () => {
    api.loadReview.mockResolvedValue({ data: review('curator_review'), error: null })
    const first = open()
    expect(await screen.findByRole('button', { name: r.approve })).toBeInTheDocument()
    first.unmount()
    open()
    expect(screen.getByRole('button', { name: r.approve })).toBeInTheDocument()
    expect(api.loadReview).toHaveBeenCalledTimes(1)
  })

  it('возврат агенту куратором: экран, очередь и задания агента устарели (tester)', async () => {
    const user = userEvent.setup()
    api.loadReview.mockResolvedValueOnce({ data: review('curator_review'), error: null })
    api.returnReport.mockResolvedValue({ status: 'returned', error: null })
    open()
    await user.click(await screen.findByRole('button', { name: r.return }))
    await user.type(
      await screen.findByLabelText(r.returnComment, { exact: false }),
      'Нет фото блюда',
    )
    api.loadReview.mockResolvedValue({ data: review('returned'), error: null })
    await user.click(screen.getByRole('button', { name: r.returnSend }))
    expect(await screen.findByText(r.returned)).toBeInTheDocument()
    expect(api.loadReview).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: r.approve })).toBeNull()
    for (const key of OTHER)
      expect(getQueryClient().getQueryState(key)?.isInvalidated, String(key)).toBe(true)
  })

  it('принятие админом: выплаты, отчёты заведениям и аналитика устарели (tester)', async () => {
    const user = userEvent.setup()
    api.loadReview.mockResolvedValueOnce({ data: review('admin_review'), error: null })
    api.approveReport.mockResolvedValue({ status: 'approved', error: null })
    open('admin')
    const accept = await screen.findByRole('button', { name: ru.adminReview.accept })
    api.loadReview.mockResolvedValue({ data: review('approved'), error: null })
    await user.click(accept)
    expect(await screen.findByText(ru.adminReview.accepted)).toBeInTheDocument()
    expect(api.approveReport).toHaveBeenCalledWith('a1', expect.any(String), 'admin')
    expect(screen.queryByRole('button', { name: ru.adminReview.accept })).toBeNull()
    for (const key of OTHER)
      expect(getQueryClient().getQueryState(key)?.isInvalidated, String(key)).toBe(true)
  })

  it('сеть пропала при одобрении: статус и кэш прежние, повтор с тем же запросом (tester)', async () => {
    const user = userEvent.setup()
    api.loadReview.mockResolvedValue({ data: review('curator_review'), error: null })
    api.approveReport.mockResolvedValueOnce({ status: null, error: 'network' })
    open()
    const approve = await screen.findByRole('button', { name: r.approve })
    await user.click(approve)
    expect(await screen.findByText(r.errors.network)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: r.approve })).toBeInTheDocument()
    expect(api.loadReview).toHaveBeenCalledTimes(1)
    for (const key of OTHER)
      expect(getQueryClient().getQueryState(key)?.isInvalidated, String(key)).toBe(false)
    api.approveReport.mockResolvedValueOnce({ status: 'admin_review', error: null })
    api.loadReview.mockResolvedValue({ data: review('admin_review'), error: null })
    await user.click(screen.getByRole('button', { name: r.approve }))
    expect(await screen.findByText(r.approved)).toBeInTheDocument()
    const [first, second] = api.approveReport.mock.calls
    expect(second![1]).toBe(first![1])
  })

  it('действие на другом экране пометило отчёт: при заходе он перечитывается (tester)', async () => {
    api.loadReview.mockResolvedValue({ data: review('curator_review'), error: null })
    open().unmount()
    await waitFor(() => expect(api.loadReview).toHaveBeenCalledTimes(1))
    // Например, админ вернул отчёт куратору с экрана доски/очереди в этом же окне.
    await getQueryClient().invalidateQueries({
      queryKey: queryKeys.review.all,
      refetchType: 'none',
    })
    api.loadReview.mockResolvedValue({ data: review('returned'), error: null })
    open()
    await waitFor(() => expect(api.loadReview).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('button', { name: r.approve })).toBeNull())
  })
})
