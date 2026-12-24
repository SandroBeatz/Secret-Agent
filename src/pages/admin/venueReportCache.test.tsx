import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import { getQueryClient, queryKeys } from '../../lib/query'
import type { VenueReport } from '../../lib/venueReports'
import { VenueReportPage } from './VenueReportPage'

// Отчёт заведению на кэше запросов: правка перечитывает отчёт и помечает список месяца и
// отчёты управляющих устаревшими; плашка о результате не сдвигает страницу.

const api = vi.hoisted(() => ({
  loadVenueReport: vi.fn(),
  saveVenueReport: vi.fn(),
  markVenueReportSent: vi.fn(),
}))
const email = vi.hoisted(() => ({ loadVenueEmails: vi.fn(), sendVenueEmail: vi.fn() }))
vi.mock('../../lib/venueReports', async (original) => ({
  ...(await original<typeof import('../../lib/venueReports')>()),
  ...api,
}))
vi.mock('../../lib/venueEmail', async (original) => ({
  ...(await original<typeof import('../../lib/venueEmail')>()),
  ...email,
}))
vi.mock('./VenuePreview', () => ({ VenuePreview: () => null, VenuePreviewSkeleton: () => null }))
vi.mock('../agent/Photos', () => ({ ReportPhotos: () => null }))

const v = ru.venueReport

function report(patch: Partial<VenueReport> = {}): VenueReport {
  return {
    id: 'vr1',
    month: '2026-12',
    status: 'draft',
    location: { id: 'l1', brand_name: 'Нават', address: 'Ахунбаева, 129', city_name: 'Бишкек' },
    periods: [{ id: 'p1', starts_on: '2026-12-01', ends_on: '2026-12-15', selected: true }],
    percent: 80,
    reports: 1,
    previous: null,
    brand: null,
    network: null,
    categories: [],
    visits: [],
    strengths: [],
    weaknesses: [],
    notes: [],
    summary: 'Старое резюме',
    recommendations: null,
    reviewed: false,
    show_time: false,
    hidden_notes: [],
    hidden_photos: [],
    manager_email: 'boss@example.com',
    sent_at: null,
    ...patch,
  }
}

function open() {
  const router = createMemoryRouter(
    [{ path: '/admin/venue-reports/:id', element: <VenueReportPage /> }],
    { initialEntries: ['/admin/venue-reports/vr1'] },
  )
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  vi.clearAllMocks()
  api.loadVenueReport.mockResolvedValue({ data: report(), error: null })
  api.saveVenueReport.mockResolvedValue(null)
  email.loadVenueEmails.mockResolvedValue([])
  getQueryClient().setQueryData(queryKeys.venueReports.month('2026-12'), [])
  getQueryClient().setQueryData(queryKeys.manager.reports(), [])
})

describe('отчёт заведению на кэше', () => {
  it('флажок: виден сразу, отчёт перечитан, список месяца и управляющие устарели', async () => {
    const user = userEvent.setup()
    open()
    const toggle = await screen.findByRole('switch', { name: new RegExp(v.showTime) })
    api.loadVenueReport.mockResolvedValue({ data: report({ show_time: true }), error: null })
    await user.click(toggle)
    expect(toggle).toBeChecked()
    expect(api.saveVenueReport).toHaveBeenCalledWith('vr1', { show_time: true })
    await waitFor(() => expect(api.loadVenueReport).toHaveBeenCalledTimes(2))
    const client = getQueryClient()
    expect(client.getQueryState(queryKeys.venueReports.month('2026-12'))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.manager.reports())?.isInvalidated).toBe(true)
  })

  it('флажок не сохранился — возвращается назад', async () => {
    const user = userEvent.setup()
    api.saveVenueReport.mockResolvedValue('network')
    open()
    const toggle = await screen.findByRole('switch', { name: new RegExp(v.showTime) })
    await user.click(toggle)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(toggle).not.toBeChecked()
  })

  it('набранный текст переживает перечитывание после флажка', async () => {
    const user = userEvent.setup()
    open()
    const summary = await screen.findByLabelText(v.summary)
    await user.clear(summary)
    await user.type(summary, 'Новое резюме')
    await user.click(screen.getByRole('switch', { name: new RegExp(v.showTime) }))
    await waitFor(() => expect(api.loadVenueReport).toHaveBeenCalledTimes(2))
    expect(screen.getByLabelText(v.summary)).toHaveValue('Новое резюме')
  })

  it('плашка о результате — внизу страницы, после содержимого, а не над ним', async () => {
    const user = userEvent.setup()
    open()
    const summary = await screen.findByLabelText(v.summary)
    await user.type(summary, '!')
    api.loadVenueReport.mockResolvedValue({
      data: report({ summary: 'Старое резюме!' }),
      error: null,
    })
    await user.click(screen.getByRole('button', { name: v.save }))
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent(v.saved)
    expect(notice.parentElement).toHaveClass('notice-dock')
    // Плашка идёт после разметки отчёта: появляясь, она ничего не сдвигает вниз.
    const layout = document.querySelector('.venue-layout')!
    expect(layout.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('отмечен отправленным: экран без перезагрузки, отчёты управляющих устарели', async () => {
    const user = userEvent.setup()
    api.loadVenueReport.mockResolvedValue({
      data: report({ status: 'ready', reviewed: true }),
      error: null,
    })
    api.markVenueReportSent.mockResolvedValue({
      data: report({ status: 'sent', reviewed: true, sent_at: '2026-12-24T08:00:00Z' }),
      error: null,
    })
    open()
    await user.click(await screen.findByRole('button', { name: v.markSent }))
    const dialog = await screen.findByRole('dialog', { name: v.confirmTitle })
    // Ответ отметки ложится на экран сразу; перечитанный отчёт — тот же, уже отправленный.
    let answer: (value: unknown) => void = () => {}
    api.loadVenueReport.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await user.click(within(dialog).getByRole('button', { name: v.markSent }))
    expect(await screen.findByText(v.sentTitle)).toBeInTheDocument()
    answer({
      data: report({ status: 'sent', reviewed: true, sent_at: '2026-12-24T08:00:00Z' }),
      error: null,
    })
    expect(getQueryClient().getQueryState(queryKeys.manager.reports())?.isInvalidated).toBe(true)
  })
})

describe('отчёт заведению: фоновое обновление и письмо (tester, PR #114)', () => {
  it('фоновое обновление не затирает набранный текст', async () => {
    const user = userEvent.setup()
    open()
    const summary = await screen.findByLabelText(v.summary)
    await user.clear(summary)
    await user.type(summary, 'Набранное резюме')
    // Например, админ вернулся на вкладку: отчёт перечитан, а в базе его поменял другой админ.
    api.loadVenueReport.mockResolvedValue({
      data: report({ summary: 'Чужое резюме', recommendations: 'Чужие рекомендации' }),
      error: null,
    })
    await act(() => getQueryClient().invalidateQueries({ queryKey: queryKeys.venueReports.all }))
    // Ответ лёг в кэш (и экран перерисовался), а набранное осталось.
    await waitFor(() =>
      expect(getQueryClient().getQueryData(queryKeys.venueReports.report('vr1'))).toMatchObject({
        summary: 'Чужое резюме',
      }),
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(screen.getByLabelText(v.summary)).toHaveValue('Набранное резюме')
  })

  it('ничего не правил — фоновое обновление показывает свежий текст', async () => {
    open()
    expect(await screen.findByLabelText(v.summary)).toHaveValue('Старое резюме')
    api.loadVenueReport.mockResolvedValue({ data: report({ summary: 'Свежее' }), error: null })
    await act(() => getQueryClient().invalidateQueries({ queryKey: queryKeys.venueReports.all }))
    await waitFor(() => expect(screen.getByLabelText(v.summary)).toHaveValue('Свежее'))
  })

  it('письмо ушло: история писем перечитана, список месяца и управляющие устарели', async () => {
    const user = userEvent.setup()
    api.loadVenueReport.mockResolvedValue({
      data: report({ status: 'ready', reviewed: true }),
      error: null,
    })
    email.sendVenueEmail.mockResolvedValue({ error: null })
    open()
    await user.click(await screen.findByRole('button', { name: ru.venueEmail.send }))
    const dialog = await screen.findByRole('dialog', { name: ru.venueEmail.confirmTitle })
    const sentReport = report({ status: 'sent', reviewed: true, sent_at: '2026-12-24T08:00:00Z' })
    api.loadVenueReport.mockResolvedValue({ data: sentReport, error: null })
    email.loadVenueEmails.mockResolvedValue([
      {
        id: 'e1',
        to_email: 'boss@example.com',
        status: 'sent',
        error: null,
        created_at: '2026-12-24T08:00:00Z',
      },
    ])
    await user.click(within(dialog).getByRole('button', { name: ru.venueEmail.send }))
    expect(await screen.findByText(ru.venueEmail.sent)).toBeInTheDocument()
    expect(email.sendVenueEmail).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(email.loadVenueEmails).toHaveBeenCalledTimes(2))
    expect(
      (await screen.findAllByText(/Письмо отправлено на boss@example\.com/)).length,
    ).toBeGreaterThan(0)
    const client = getQueryClient()
    expect(client.getQueryState(queryKeys.venueReports.month('2026-12'))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.manager.reports())?.isInvalidated).toBe(true)
  })
})
