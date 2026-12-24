import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type {
  AnalyticsPeriod,
  CardNote,
  LocationCard,
  LocationDetails,
  LocationScore,
} from '../../lib/analytics'
import type { Review } from '../../lib/review'
import { ReviewPage } from '../curator/ReviewPage'
import { LocationCardPage } from './LocationCardPage'

// Карточка локации (#33). Данные считает база, здесь их подставляет тест: проверяется
// выбор периода, пустая карточка, гонка при смене периода, ошибки и переход в исходный
// отчёт и обратно. Правила — docs/SPEC.md, раздел 8.

const api = vi.hoisted(() => ({
  loadAnalyticsPeriods: vi.fn(),
  loadLocationCard: vi.fn(),
  loadReview: vi.fn(),
}))

vi.mock('../../lib/analytics', async (original) => ({
  ...(await original<typeof import('../../lib/analytics')>()),
  loadAnalyticsPeriods: api.loadAnalyticsPeriods,
  loadLocationCard: api.loadLocationCard,
}))
vi.mock('../../lib/review', async (original) => ({
  ...(await original<typeof import('../../lib/review')>()),
  loadReview: api.loadReview,
}))
// Фото подписываются в хранилище: здесь важно только, что они переданы.
vi.mock('../agent/Photos', () => ({
  ReportPhotos: ({ photos }: { photos: unknown[] }) =>
    photos.length ? <span data-testid="photos">{photos.length}</span> : null,
}))

const ok = <T,>(data: T) => ({ data, error: null })

const PERIODS: AnalyticsPeriod[] = [
  { id: 'p3', starts_on: '2026-02-16', ends_on: '2026-02-28', reports: 0 },
  { id: 'p2', starts_on: '2026-02-01', ends_on: '2026-02-15', reports: 5 },
  { id: 'p1', starts_on: '2026-01-16', ends_on: '2026-01-31', reports: 3 },
]

function note(i: number, over: Partial<CardNote> = {}): CardNote {
  return {
    assignment_id: `a-${i}`,
    visited_at: '2026-02-05T19:00:00+06:00',
    waiter_name: null,
    question_id: `q-${i}`,
    question: `Вопрос ${i}`,
    section: 'Раздел',
    note: `Примечание ${i}`,
    photos: [],
    ...over,
  }
}

function details(over: Partial<LocationDetails> = {}): LocationDetails {
  return {
    location: {
      brand_name: 'Бренд А',
      address: 'Улица, 1',
      city_name: 'Город А',
      questionnaire: 'Опросник v1',
    },
    sections: [{ title: 'Входная группа', percent: 40, reports: 1 }],
    reports: [
      {
        assignment_id: 'a-1',
        period_id: 'p2',
        starts_on: '2026-02-01',
        ends_on: '2026-02-15',
        visited_at: '2026-02-05T19:00:00+06:00',
        percent: 75,
        waiter_name: 'Официант А',
      },
    ],
    notes: [note(1)],
    waiters: [{ name: 'Официант А', visits: 2, percent: 62.5 }],
    ...over,
  }
}

function score(over: Partial<LocationScore> = {}): LocationScore {
  return {
    location_id: 'loc-1',
    brand_name: 'Бренд А',
    address: 'Улица, 1',
    city_name: 'Город А',
    percent: 75,
    points: 30,
    maximum: 40,
    reports: 1,
    previous: null,
    categories: {},
    place: 2,
    ...over,
  }
}

function card(over: Partial<LocationCard> = {}): LocationCard {
  return {
    details: details(),
    score: score(),
    ranked: 7,
    categories: [],
    questions: [],
    trend: [],
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.loadAnalyticsPeriods.mockResolvedValue(ok(PERIODS))
  api.loadLocationCard.mockResolvedValue(ok(card()))
})

function open(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/admin', element: <p>Дашборд</p> },
      { path: '/admin/locations/:id', element: <LocationCardPage /> },
      { path: '/admin/review/:id', element: <ReviewPage role="admin" /> },
      { path: '/admin/review', element: <p>Очередь</p> },
      { path: '/curator/review/:id', element: <ReviewPage /> },
      { path: '/curator/review', element: <p>Очередь куратора</p> },
      { path: '*', element: <p>Чужая страница</p> },
    ],
    { initialEntries: [path] },
  )
  render(<RouterProvider router={router} />)
  return router
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const title = () => screen.findByRole('heading', { level: 1, name: 'Бренд А · Улица, 1' })

describe('период карточки', () => {
  it('без периода в адресе — последний с принятыми отчётами', async () => {
    open('/admin/locations/loc-1')
    await title()
    expect(api.loadLocationCard).toHaveBeenCalledWith('loc-1', 'p2')
    expect(api.loadLocationCard).not.toHaveBeenCalledWith('loc-1', 'p3')
    expect(screen.getByLabelText(ru.locationCard.period)).toHaveValue('p2')
  })

  it('период из адреса важнее периода по умолчанию', async () => {
    open('/admin/locations/loc-1?period=p1')
    await title()
    expect(api.loadLocationCard).toHaveBeenCalledTimes(1)
    expect(api.loadLocationCard).toHaveBeenCalledWith('loc-1', 'p1')
  })

  it('неизвестный ?period= — период по умолчанию, без ошибки и без запроса по чужому id', async () => {
    open('/admin/locations/loc-1?period=nope')
    await title()
    expect(api.loadLocationCard).toHaveBeenCalledWith('loc-1', 'p2')
    expect(api.loadLocationCard).not.toHaveBeenCalledWith('loc-1', 'nope')
    expect(screen.getByLabelText(ru.locationCard.period)).toHaveValue('p2')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('выбор периода меняет адрес и загружает карточку за него', async () => {
    const router = open('/admin/locations/loc-1')
    await title()
    await userEvent.setup().selectOptions(screen.getByLabelText(ru.locationCard.period), 'p1')
    await waitFor(() => expect(api.loadLocationCard).toHaveBeenLastCalledWith('loc-1', 'p1'))
    expect(router.state.location.search).toContain('period=p1')
  })

  it('смена периода во время загрузки: поздний ответ старого периода не затирает новый', async () => {
    const slow = deferred<ReturnType<typeof ok<LocationCard>>>()
    api.loadLocationCard.mockImplementation((_id: string, period: string) =>
      period === 'p2'
        ? slow.promise
        : Promise.resolve(
            ok(
              card({
                details: details({ sections: [{ title: 'Раздел p1', percent: 90, reports: 1 }] }),
              }),
            ),
          ),
    )
    open('/admin/locations/loc-1')
    const select = await screen.findByLabelText(ru.locationCard.period)
    await waitFor(() => expect(api.loadLocationCard).toHaveBeenCalledWith('loc-1', 'p2'))
    await userEvent.setup().selectOptions(select, 'p1')
    expect(await screen.findByText('Раздел p1')).toBeInTheDocument()
    await act(async () => {
      slow.resolve(
        ok(
          card({
            details: details({ sections: [{ title: 'Раздел p2', percent: 10, reports: 1 }] }),
          }),
        ),
      )
      await slow.promise
    })
    expect(screen.getByText('Раздел p1')).toBeInTheDocument()
    expect(screen.queryByText('Раздел p2')).not.toBeInTheDocument()
    expect(select).toHaveValue('p1')
  })
})

describe('пустая карточка и ошибки', () => {
  it('нет принятых отчётов в окне — пустое состояние, без ошибки и без разделов', async () => {
    api.loadLocationCard.mockResolvedValue(ok(card({ details: null, score: null, ranked: 4 })))
    open('/admin/locations/loc-1')
    expect(await screen.findByText(ru.locationCard.empty)).toBeInTheDocument()
    expect(screen.getByText(ru.locationCard.emptyText)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: ru.locationCard.sections })).not.toBeInTheDocument()
    // Выбор периода остаётся: можно уйти в более ранний.
    expect(screen.getByLabelText(ru.locationCard.period)).toBeInTheDocument()
    // Загрузка закончилась: в шапке обычный заголовок, а не плашки скелетона.
    expect(screen.getByRole('heading', { level: 1, name: ru.nav.locations })).toBeInTheDocument()
    expect(document.querySelector('.skeleton')).toBeNull()
  })

  it('периодов нет вовсе — пустое состояние, карточка не запрашивается', async () => {
    api.loadAnalyticsPeriods.mockResolvedValue(ok([]))
    open('/admin/locations/loc-1')
    expect(await screen.findByText(ru.locationCard.empty)).toBeInTheDocument()
    expect(api.loadLocationCard).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { level: 1, name: ru.nav.locations })).toBeInTheDocument()
    expect(document.querySelector('.skeleton')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('обрыв связи — понятная ошибка, «Повторить» загружает снова', async () => {
    api.loadLocationCard.mockResolvedValueOnce({ data: null, error: 'network' })
    open('/admin/locations/loc-1')
    expect(await screen.findByText(ru.locationCard.errors.network)).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: ru.ui.retry }))
    await title()
    expect(api.loadLocationCard).toHaveBeenCalledTimes(2)
  })

  it('ошибка списка периодов — ошибка и повтор списка', async () => {
    api.loadAnalyticsPeriods.mockResolvedValueOnce({ data: null, error: 'server' })
    open('/admin/locations/loc-1')
    expect(await screen.findByText(ru.locationCard.errors.load)).toBeInTheDocument()
    expect(api.loadLocationCard).not.toHaveBeenCalled()
    await userEvent.setup().click(screen.getByRole('button', { name: ru.ui.retry }))
    await title()
    expect(api.loadAnalyticsPeriods).toHaveBeenCalledTimes(2)
  })
})

describe('содержимое', () => {
  it('место в сети из числа локаций рейтинга', async () => {
    open('/admin/locations/loc-1')
    await title()
    expect(screen.getByText('75% · 2 место в сети из 7')).toBeInTheDocument()
  })

  it('в выбранном периоде отчёта нет — «нет принятого отчёта» вместо места', async () => {
    api.loadLocationCard.mockResolvedValue(ok(card({ score: null })))
    open('/admin/locations/loc-1')
    await title()
    expect(screen.getByText(ru.locationCard.noScore)).toBeInTheDocument()
  })

  it('примечаний больше 8 — сначала 8, остальные по кнопке', async () => {
    const notes = Array.from({ length: 11 }, (_, i) => note(i + 1))
    api.loadLocationCard.mockResolvedValue(ok(card({ details: details({ notes }) })))
    open('/admin/locations/loc-1')
    const region = await screen.findByRole('region', { name: ru.locationCard.notes })
    expect(within(region).getAllByRole('listitem')).toHaveLength(8)
    await userEvent.setup().click(within(region).getByRole('button'))
    expect(within(region).getAllByRole('listitem')).toHaveLength(11)
  })

  it('фото без примечания и общий отзыв показываются', async () => {
    const notes = [
      note(1, { question_id: null, question: null, section: null, note: 'Хороший вечер' }),
      note(2, { note: null, photos: [{ id: 'ph', question_id: 'q-2', storage_path: 'x.jpg' }] }),
    ]
    api.loadLocationCard.mockResolvedValue(ok(card({ details: details({ notes }) })))
    open('/admin/locations/loc-1')
    const region = await screen.findByRole('region', { name: ru.locationCard.notes })
    expect(within(region).getByText(ru.locationCard.review)).toBeInTheDocument()
    expect(within(region).getByText('Хороший вечер')).toBeInTheDocument()
    expect(within(region).getByText('Раздел · Вопрос 2')).toBeInTheDocument()
    expect(within(region).getByTestId('photos')).toHaveTextContent('1')
  })

  it('фото визита без вопроса — отдельной записью «Фото визита»', async () => {
    const notes = [
      note(1, {
        question_id: null,
        question: null,
        section: null,
        note: null,
        photos: [
          { id: 'v1', question_id: null, storage_path: 'v1.jpg' },
          { id: 'v2', question_id: null, storage_path: 'v2.jpg' },
        ],
      }),
    ]
    api.loadLocationCard.mockResolvedValue(ok(card({ details: details({ notes }) })))
    open('/admin/locations/loc-1')
    const region = await screen.findByRole('region', { name: ru.locationCard.notes })
    expect(within(region).getByText(ru.locationCard.reviewPhotos)).toBeInTheDocument()
    expect(within(region).queryByText(ru.locationCard.review)).not.toBeInTheDocument()
    expect(within(region).getByTestId('photos')).toHaveTextContent('2')
  })
})

// ─── Переход в исходный отчёт и обратно ─────────────────────────────────────

function review(): Review {
  return {
    task: {
      id: 'a-1',
      status: 'approved',
      brand_name: 'Бренд А',
      address: 'Улица, 1',
      city_name: 'Город А',
      agent_name: 'Агент',
      curator_name: 'Куратор',
      period_starts_on: '2026-02-01',
      period_ends_on: '2026-02-15',
      submitted_at: '2026-02-05T20:00:00+06:00',
      score_points: 30,
      score_max: 40,
      receipt_amount: 1500,
      check_limit: 2000,
      returns: 0,
      return_comment: null,
      updated_at: '2026-02-06T10:00:00+06:00',
    },
    report: {
      id: 'r-1',
      questionnaire_version_id: 'v1',
      waiter_name: null,
      visit_started_at: null,
      visit_ended_at: null,
      guests: null,
      review: null,
      receipt_amount: 1500,
      receipt_path: null,
      score_points: 30,
      score_max: 40,
      score_details: null,
      submitted_at: '2026-02-05T20:00:00+06:00',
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

const backLinks = () =>
  screen
    .getAllByRole('link')
    .filter((a) =>
      [ru.reviewReport.back, ru.reviewReport.backToLocation].some((label) =>
        (a.getAttribute('aria-label') ?? a.textContent)?.includes(label),
      ),
    )

describe('исходный отчёт из карточки', () => {
  it('ссылка на отчёт несёт ?from= с адресом карточки и периодом', async () => {
    open('/admin/locations/loc-1?period=p2')
    const reports = await screen.findByRole('region', { name: ru.locationCard.reports })
    const href = within(reports).getByRole('link').getAttribute('href')!
    const url = new URL(href, 'http://x')
    expect(url.pathname).toBe('/admin/review/a-1')
    expect(url.searchParams.get('from')).toBe('/admin/locations/loc-1?period=p2')
  })

  it('«Назад» в отчёте ведёт в карточку и подписан «К карточке локации»', async () => {
    api.loadReview.mockResolvedValue(ok(review()))
    open(`/admin/review/a-1?from=${encodeURIComponent('/admin/locations/loc-1?period=p1')}`)
    await waitFor(() => expect(backLinks().length).toBeGreaterThan(0))
    for (const link of backLinks()) {
      expect(link).toHaveAttribute('href', '/admin/locations/loc-1?period=p1')
      // Все кнопки возврата говорят, куда ведут.
      expect(link).toHaveAccessibleName(ru.reviewReport.backToLocation)
    }
  })

  it('отчёт не открылся — «Назад» всё равно ведёт в карточку', async () => {
    api.loadReview.mockResolvedValue({ data: null, error: 'not_found' })
    open(`/admin/review/a-1?from=${encodeURIComponent('/admin/locations/loc-1')}`)
    const link = await screen.findByRole('link', { name: ru.reviewReport.backToLocation })
    expect(link).toHaveAttribute('href', '/admin/locations/loc-1')
  })

  it.each([
    'https://evil.example/admin/locations/1',
    '//evil.example/admin/locations/1',
    '/admin/payouts',
    '/curator/locations/1',
    'javascript:alert(1)',
    '/admin/locationsX/1',
  ])('чужой ?from=%s не принимается — «Назад» в очередь', async (from) => {
    api.loadReview.mockResolvedValue({ data: null, error: 'server' })
    open(`/admin/review/a-1?tab=approved&from=${encodeURIComponent(from)}`)
    const link = await screen.findByRole('link', { name: ru.reviewReport.back })
    expect(link).toHaveAttribute('href', '/admin/review?tab=approved')
    expect(screen.queryByRole('link', { name: ru.reviewReport.backToLocation })).toBeNull()
  })

  it('куратору путь в админскую карточку не подходит', async () => {
    api.loadReview.mockResolvedValue({ data: null, error: 'server' })
    open(`/curator/review/a-1?from=${encodeURIComponent('/admin/locations/loc-1')}`)
    const link = await screen.findByRole('link', { name: ru.reviewReport.back })
    expect(link).toHaveAttribute('href', '/curator/review')
  })
})

describe('карточка локации на кэше запросов (tester, PR #114)', () => {
  const sectionCard = (name: string) =>
    ok(card({ details: details({ sections: [{ title: name, percent: 50, reports: 1 }] }) }))

  it('смена периода: прежняя карточка приглушена, пока идёт новая, затем — новая', async () => {
    const slow = deferred<ReturnType<typeof sectionCard>>()
    api.loadLocationCard.mockImplementation((_id: string, period: string) =>
      period === 'p1' ? slow.promise : Promise.resolve(sectionCard('Раздел p2')),
    )
    open('/admin/locations/loc-1')
    expect(await screen.findByText('Раздел p2')).toBeInTheDocument()
    await userEvent.setup().selectOptions(screen.getByLabelText(ru.locationCard.period), 'p1')
    // Не «Загрузка» вместо карточки, а прежняя — с пометкой обновления.
    const dimmed = document.querySelector('.location-card')!
    await waitFor(() => expect(dimmed).toHaveClass('is-refreshing'))
    expect(dimmed).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('Раздел p2')).toBeInTheDocument()
    await act(async () => {
      slow.resolve(sectionCard('Раздел p1'))
      await slow.promise
    })
    expect(await screen.findByText('Раздел p1')).toBeInTheDocument()
    expect(screen.queryByText('Раздел p2')).toBeNull()
    expect(document.querySelector('.location-card')).not.toHaveClass('is-refreshing')
    expect(document.querySelector('.location-card')).not.toHaveAttribute('aria-busy')
  })

  it('возврат к прошлому периоду — сразу из кэша, без нового запроса', async () => {
    api.loadLocationCard.mockImplementation((_id: string, period: string) =>
      Promise.resolve(sectionCard(`Раздел ${period}`)),
    )
    open('/admin/locations/loc-1')
    expect(await screen.findByText('Раздел p2')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.selectOptions(screen.getByLabelText(ru.locationCard.period), 'p1')
    expect(await screen.findByText('Раздел p1')).toBeInTheDocument()
    const calls = api.loadLocationCard.mock.calls.length
    await user.selectOptions(screen.getByLabelText(ru.locationCard.period), 'p2')
    expect(await screen.findByText('Раздел p2')).toBeInTheDocument()
    expect(document.querySelector('.location-card')).not.toHaveClass('is-refreshing')
    expect(api.loadLocationCard).toHaveBeenCalledTimes(calls)
  })

  it('другая локация: карточка прежней локации под её адресом не показывается', async () => {
    const slow = deferred<ReturnType<typeof sectionCard>>()
    api.loadLocationCard.mockImplementation((id: string) =>
      id === 'loc-2' ? slow.promise : Promise.resolve(sectionCard('Раздел loc-1')),
    )
    const router = open('/admin/locations/loc-1')
    expect(await screen.findByText('Раздел loc-1')).toBeInTheDocument()
    await act(() => router.navigate('/admin/locations/loc-2'))
    await waitFor(() => expect(api.loadLocationCard).toHaveBeenCalledWith('loc-2', 'p2'))
    expect(screen.queryByText('Раздел loc-1')).toBeNull()
    await act(async () => {
      slow.resolve(sectionCard('Раздел loc-2'))
      await slow.promise
    })
    expect(await screen.findByText('Раздел loc-2')).toBeInTheDocument()
  })
})
