import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type {
  AnalyticsPeriod,
  CategoryAverage,
  LocationScore,
  Overview,
  QuestionScore,
  TrendPoint,
} from '../../lib/analytics'
import { formatPeriod } from '../../lib/format'
import { DashboardPage } from './DashboardPage'

// Дашборд сети (#32). Показатели считает база (#31), здесь их подставляет тест:
// проверяется, как экран выбирает период, показывает изменение, категории и
// переживает смену фильтров и ошибки. Правила — docs/SPEC.md, раздел 8.

const api = vi.hoisted(() => ({
  loadAnalyticsPeriods: vi.fn(),
  loadFilterOptions: vi.fn(),
  loadOverview: vi.fn(),
  loadLocationScores: vi.fn(),
  loadQuestionScores: vi.fn(),
  loadTrend: vi.fn(),
  phone: false,
}))

vi.mock('../../lib/analytics', async (original) => ({
  ...(await original<typeof import('../../lib/analytics')>()),
  loadAnalyticsPeriods: api.loadAnalyticsPeriods,
  loadFilterOptions: api.loadFilterOptions,
  loadOverview: api.loadOverview,
  loadLocationScores: api.loadLocationScores,
  loadQuestionScores: api.loadQuestionScores,
  loadTrend: api.loadTrend,
}))
vi.mock('../../lib/media', () => ({ usePhone: () => api.phone }))

const ok = <T,>(data: T) => ({ data, error: null })
const fail = (error: 'network' | 'server' | 'forbidden') => ({ data: null, error })

const PERIODS: AnalyticsPeriod[] = [
  { id: 'p3', starts_on: '2026-02-16', ends_on: '2026-02-28', reports: 0 },
  { id: 'p2', starts_on: '2026-02-01', ends_on: '2026-02-15', reports: 5 },
  { id: 'p1', starts_on: '2026-01-16', ends_on: '2026-01-31', reports: 3 },
]

const CITIES = [
  { id: 'c1', name: 'Город А' },
  { id: 'c2', name: 'Город Б' },
]
const BRANDS = [{ id: 'b1', name: 'Бренд А' }]

function category(code: string, over: Partial<CategoryAverage> = {}): CategoryAverage {
  return {
    id: `k-${code}`,
    code,
    name: `Система ${code}`,
    percent: 80,
    reports: 5,
    previous: null,
    locations: 5,
    low: 0,
    ...over,
  }
}

function overview(over: Partial<Overview> = {}, score: Partial<Overview['score']> = {}): Overview {
  return {
    period: 'p2',
    previousPeriod: 'p1',
    score: {
      percent: 78.4,
      points: 156.2,
      maximum: 200,
      reports: 5,
      previous: 74.1,
      previousReports: 3,
      ...score,
    },
    visits: {
      total: 22,
      planned: 0,
      inWork: 4,
      submitted: 18,
      curatorReview: 2,
      adminReview: 3,
      approved: 13,
      returned: 0,
      declined: 0,
      overdue: 2,
    },
    payouts: { pending: 13, amount: 26000 },
    cities: [],
    brands: [],
    categories: [
      category('СО', { percent: 79, previous: 80 }),
      category('СБ', { percent: 87, previous: 85 }),
      category('СУ', { percent: 71, previous: 77, low: 4 }),
    ],
    ...over,
  }
}

function location(id: string, over: Partial<LocationScore> = {}): LocationScore {
  return {
    location_id: id,
    brand_name: 'Бренд А',
    address: `Улица, ${id}`,
    city_name: 'Город А',
    percent: 80,
    points: 80,
    maximum: 100,
    reports: 1,
    previous: null,
    categories: {},
    place: 1,
    ...over,
  }
}

const QUESTIONS: QuestionScore[] = [
  {
    lineage_id: 'q1',
    question_text: 'Официант представился',
    category_id: 'k-СО',
    category_code: 'СО',
    section_title: 'Встреча',
    percent: 30,
    previous: null,
    answers: 5,
    locations: 5,
    low_locations: 4,
  },
]

const TREND: TrendPoint[] = [
  { period_id: 'p0', starts_on: '2026-01-01', ends_on: '2026-01-15', percent: null, reports: 0 },
  { period_id: 'p1', starts_on: '2026-01-16', ends_on: '2026-01-31', percent: 74.1, reports: 3 },
  { period_id: 'p2', starts_on: '2026-02-01', ends_on: '2026-02-15', percent: 78.4, reports: 5 },
]

function answerAll(o: Overview = overview(), locations: LocationScore[] = [location('l1')]) {
  api.loadOverview.mockResolvedValue(ok(o))
  api.loadLocationScores.mockResolvedValue(ok(locations))
  api.loadQuestionScores.mockResolvedValue(ok(QUESTIONS))
  api.loadTrend.mockResolvedValue(ok(TREND))
}

beforeEach(() => {
  vi.clearAllMocks()
  api.phone = false
  api.loadAnalyticsPeriods.mockResolvedValue(ok(PERIODS))
  api.loadFilterOptions.mockResolvedValue(ok({ cities: CITIES, brands: BRANDS }))
  answerAll()
})

function open(path = '/admin') {
  const router = createMemoryRouter([{ path: '/admin', element: <DashboardPage /> }], {
    initialEntries: [path],
  })
  render(<RouterProvider router={router} />)
  return router
}

const summary = () => screen.findByRole('region', { name: ru.dashboard.summary })
const categories = async () => screen.findByRole('region', { name: ru.dashboard.categories })

/** Отложенный ответ: тест сам решает, когда он придёт. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('период', () => {
  it('без периода в адресе — последний с принятыми отчётами, а не текущий пустой', async () => {
    open()
    await summary()
    expect(api.loadOverview).toHaveBeenCalledWith({ period: 'p2', city: null, brand: null })
    expect(api.loadOverview).not.toHaveBeenCalledWith(expect.objectContaining({ period: 'p3' }))
    expect(document.querySelector('.page-title')).toHaveTextContent(
      formatPeriod('2026-02-01', '2026-02-15'),
    )
    expect(screen.getByLabelText(ru.dashboard.period)).toHaveValue('p2')
  })

  it('период из адреса важнее периода по умолчанию', async () => {
    open('/admin?period=p1')
    await summary()
    expect(api.loadOverview).toHaveBeenCalledTimes(1)
    expect(api.loadOverview).toHaveBeenCalledWith({ period: 'p1', city: null, brand: null })
  })

  it('периодов нет вовсе — «Пока нечего показать», показатели не запрашиваются', async () => {
    api.loadAnalyticsPeriods.mockResolvedValue(ok([]))
    open()
    expect(await screen.findByText(ru.dashboard.empty)).toBeInTheDocument()
    expect(api.loadOverview).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('в периоде нет принятых отчётов — сводка визитов есть, рейтинга и систем нет', async () => {
    answerAll(
      overview(
        { categories: [category('СО', { percent: null, reports: 0 })] },
        { percent: null, points: null, maximum: null, reports: 0, previous: null },
      ),
      [],
    )
    open()
    const kpis = await summary()
    expect(within(kpis).getByText(ru.dashboard.noScore)).toBeInTheDocument()
    expect(within(kpis).getByText('—')).toBeInTheDocument()
    expect(screen.getByText(ru.dashboard.empty)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: ru.dashboard.rating })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: ru.dashboard.categories })).not.toBeInTheDocument()
  })

  it('неизвестный период в адресе: экран не зависает и даёт выбрать настоящий период', async () => {
    api.loadOverview.mockImplementation(async (f: { period: string }) =>
      f.period === 'missing' ? fail('server') : ok(overview()),
    )
    const router = open('/admin?period=missing')
    // Что показать по неизвестному периоду, спецификация не говорит: ошибку или период
    // по умолчанию. Проверяем только, что из этого состояния можно выйти выбором периода.
    const select = await screen.findByLabelText(ru.dashboard.period)
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    await userEvent.setup().selectOptions(select, 'p1')
    await summary()
    expect(api.loadOverview).toHaveBeenLastCalledWith({ period: 'p1', city: null, brand: null })
    expect(router.state.location.search).toContain('period=p1')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('сводка', () => {
  it('балл округляется при показе, изменение к прошлому периоду — в пунктах со знаком', async () => {
    open()
    const kpis = await summary()
    expect(within(kpis).getByText('78')).toBeInTheDocument()
    expect(within(kpis).getByText('+4% к прошлому периоду')).toBeInTheDocument()
    expect(within(kpis).getByText('156 из 200 баллов в среднем')).toBeInTheDocument()
  })

  it('падение балла — «−» (минус, не дефис) и красная метка', async () => {
    answerAll(overview({}, { percent: 60, previous: 66.6 }))
    open()
    const kpis = await summary()
    expect(within(kpis).getByText('−7% к прошлому периоду')).toBeInTheDocument()
    expect(within(kpis).getByText('−7%')).toHaveClass('badge-danger')
  })

  it('показанные проценты совпадают — «0%», не красное', async () => {
    // Изменение считается по округлённым процентам: 70,2 и 70,4 показаны как 70%.
    answerAll(overview({}, { percent: 70.2, previous: 70.4 }))
    open()
    const kpis = await summary()
    expect(within(kpis).getByText('0% к прошлому периоду')).toBeInTheDocument()
    expect(within(kpis).getByText('0%')).not.toHaveClass('badge-danger')
  })

  it('в прошлом периоде нет принятых отчётов — сравнения нет', async () => {
    answerAll(overview({ previousPeriod: null }, { previous: null, previousReports: 0 }))
    open()
    const kpis = await summary()
    expect(within(kpis).queryByText(/к прошлому периоду/)).not.toBeInTheDocument()
  })

  it('меньше трёх отчётов — «мало данных», от трёх — баллы', async () => {
    answerAll(overview({}, { reports: 2 }))
    open()
    expect(within(await summary()).getByText(/Мало данных: 2 из 3\b/)).toBeInTheDocument()
  })

  it('ровно три отчёта — уже не «мало данных»', async () => {
    answerAll(overview({}, { reports: 3 }))
    open()
    const kpis = await summary()
    expect(within(kpis).queryByText(/Мало данных/)).not.toBeInTheDocument()
    expect(within(kpis).getByText('156 из 200 баллов в среднем')).toBeInTheDocument()
  })

  it('визиты, на проверке и выплаты', async () => {
    open()
    const kpis = await summary()
    expect(within(kpis).getByRole('img', { name: 'Сдано 18 из 22' })).toBeInTheDocument()
    expect(within(kpis).getByText('2 просрочено')).toBeInTheDocument()
    // Раздел 8: сколько визитов сдано, принято и просрочено.
    expect(within(kpis).getByText(/приняты: 13/)).toBeInTheDocument()
    expect(within(kpis).getByText('5')).toBeInTheDocument()
    expect(within(kpis).getByText('2 у куратора · 3 у вас')).toBeInTheDocument()
  })

  it('с фильтром заголовок балла — не «по сети»', async () => {
    open('/admin?period=p2&city=c1')
    const kpis = await summary()
    expect(within(kpis).getByText(ru.dashboard.scoreFiltered)).toBeInTheDocument()
    expect(within(kpis).queryByText(ru.dashboard.score)).not.toBeInTheDocument()
  })
})

describe('системы по сети', () => {
  it('слабейшая — с самым низким процентом, подпись с изменением и числом проседающих локаций', async () => {
    open()
    const box = await categories()
    expect(
      within(box).getByText('Слабее всего СУ: −6% к прошлому периоду. Проседает в 4 из 5 локаций.'),
    ).toBeInTheDocument()
    expect(box.querySelector('.is-weak')?.parentElement).toHaveTextContent('СУ')
    expect(box.querySelector('.is-best')?.parentElement).toHaveTextContent('СБ')
  })

  it('слабейшая без прошлого периода — подпись с процентом', async () => {
    answerAll(
      overview({
        categories: [category('СО', { percent: 79 }), category('СУ', { percent: 70.6 })],
      }),
    )
    open()
    expect(within(await categories()).getByText(/Слабее всего СУ: 71%\./)).toBeInTheDocument()
  })

  it('категория без данных не становится слабейшей, а показывается «нет данных»', async () => {
    answerAll(
      overview({
        categories: [
          category('СВ', { percent: null, reports: 0, locations: 0 }),
          category('СО', { percent: 90 }),
          category('СУ', { percent: 0 }),
        ],
      }),
    )
    open()
    const box = await categories()
    expect(within(box).getByText(ru.dashboard.noCategory)).toBeInTheDocument()
    // Ноль процентов — настоящие данные: слабейшая именно СУ, а не пустая СВ.
    expect(within(box).getByText(/Слабее всего СУ: 0%\./)).toBeInTheDocument()
    expect(box.querySelector('.is-weak')?.parentElement).toHaveTextContent('СУ')
    expect(box.querySelector('.is-best')?.parentElement).toHaveTextContent('СО')
  })

  it('данные только по одной системе — без «слабее всего»', async () => {
    answerAll(
      overview({
        categories: [category('СО', { percent: 60 }), category('СУ', { percent: null })],
      }),
    )
    open()
    const box = await categories()
    expect(within(box).queryByText(/Слабее всего/)).not.toBeInTheDocument()
  })

  it('ни у одной системы нет данных — блока нет', async () => {
    answerAll(overview({ categories: [category('СО', { percent: null })] }))
    open()
    await summary()
    expect(screen.queryByRole('region', { name: ru.dashboard.categories })).not.toBeInTheDocument()
  })
})

describe('рейтинг локаций', () => {
  const rows = [
    location('l1', { percent: 91.5, previous: 85, place: 1, categories: { 'k-СО': 95 } }),
    location('l2', { percent: 42, previous: null, place: 2, categories: { 'k-СО': null } }),
  ]

  it('изменение к прошлому периоду и «нет сравнения»', async () => {
    answerAll(overview(), rows)
    open()
    const table = await screen.findByRole('table')
    const [first, second] = within(table).getAllByRole('row').slice(1)
    expect(first).toHaveTextContent('+7%')
    expect(first).toHaveTextContent('92%')
    expect(second).toHaveTextContent(ru.dashboard.noChange)
    expect(second!.querySelector('.badge-danger')).toHaveTextContent('42%')
  })

  it('по системам: категория без максимума — прочерк', async () => {
    answerAll(overview(), rows)
    open()
    await screen.findByRole('table')
    await userEvent
      .setup()
      .click(screen.getByRole('radio', { name: ru.dashboard.ratingCategories }))
    const [first, second] = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(first).toHaveTextContent('95%')
    expect(second).toHaveTextContent('—')
  })
})

describe('динамика', () => {
  it('диктор слышит период с годом, пустой период назван пустым', async () => {
    open()
    expect(
      await screen.findByRole('listitem', { name: '1–15 января 2026: нет принятых отчётов' }),
    ).toBeTruthy()
    expect(screen.getByRole('listitem', { name: '16–31 января 2026: 74%' })).toBeInTheDocument()
    expect(screen.getByRole('listitem', { name: '1–15 февраля 2026: 78%' })).toBeInTheDocument()
    // На графике — коротко, по половинам месяца.
    expect(screen.getByText('янв 1')).toBeInTheDocument()
  })
})

describe('фильтры и загрузка', () => {
  it('город попадает в адрес и в запрос; «Все города» убирает его', async () => {
    const router = open()
    await summary()
    const user = userEvent.setup()
    await user.selectOptions(screen.getByLabelText(ru.dashboard.city), 'c2')
    await waitFor(() =>
      expect(api.loadOverview).toHaveBeenLastCalledWith({ period: 'p2', city: 'c2', brand: null }),
    )
    expect(router.state.location.search).toContain('city=c2')
    const calls = api.loadOverview.mock.calls.length
    await user.selectOptions(screen.getByLabelText(ru.dashboard.city), '')
    await waitFor(() => expect(router.state.location.search).not.toContain('city'))
    // Сеть целиком только что загружалась: свежие данные берутся из кэша без нового запроса.
    expect(await summary()).toBeInTheDocument()
    expect(api.loadOverview).toHaveBeenCalledTimes(calls)
  })

  it('смена фильтра во время загрузки: поздний ответ на старый фильтр не перезаписывает новый', async () => {
    const slow = deferred<ReturnType<typeof ok<Overview>>>()
    api.loadOverview.mockImplementation((f: { city: string | null }) =>
      f.city === 'c2' ? Promise.resolve(ok(overview({}, { percent: 55 }))) : slow.promise,
    )
    open()
    const select = await screen.findByLabelText(ru.dashboard.city)
    await userEvent.setup().selectOptions(select, 'c2')
    expect(within(await summary()).getByText('55')).toBeInTheDocument()
    await act(async () => slow.resolve(ok(overview({}, { percent: 99 }))))
    expect(within(await summary()).getByText('55')).toBeInTheDocument()
    expect(screen.queryByText('99')).not.toBeInTheDocument()
  })

  it('поздняя ошибка старого запроса не заменяет готовые данные нового', async () => {
    const slow = deferred<ReturnType<typeof fail>>()
    api.loadOverview.mockImplementation((f: { brand: string | null }) =>
      f.brand === 'b1' ? Promise.resolve(ok(overview())) : slow.promise,
    )
    open()
    await userEvent.setup().selectOptions(await screen.findByLabelText(ru.dashboard.brand), 'b1')
    await summary()
    await act(async () => slow.resolve(fail('network')))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(await summary()).toBeInTheDocument()
  })

  it('ошибка показателей: «Повторить» загружает снова', async () => {
    api.loadTrend.mockResolvedValueOnce(fail('network'))
    open()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(ru.dashboard.errors.network)
    await userEvent.setup().click(within(alert).getByRole('button', { name: ru.ui.retry }))
    await summary()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('нет связи при открытии ссылки с периодом: после возврата сети одного «Повторить» достаточно', async () => {
    // Пока сети нет, падают все запросы; потом сеть возвращается.
    let offline = true
    const net =
      <T,>(answer: () => T) =>
      async () =>
        offline ? fail('network') : answer()
    api.loadAnalyticsPeriods.mockImplementation(net(() => ok(PERIODS)))
    api.loadFilterOptions.mockImplementation(net(() => ok({ cities: CITIES, brands: BRANDS })))
    api.loadOverview.mockImplementation(net(() => ok(overview())))
    api.loadLocationScores.mockImplementation(net(() => ok([location('l1')])))
    api.loadQuestionScores.mockImplementation(net(() => ok(QUESTIONS)))
    api.loadTrend.mockImplementation(net(() => ok(TREND)))
    open('/admin?period=p2')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(ru.dashboard.errors.network)
    // Даём долететь всем начатым запросам, пока сети ещё нет.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    offline = false
    await userEvent.setup().click(within(alert).getByRole('button', { name: ru.ui.retry }))
    expect(await summary()).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('нет связи без периода в адресе: «Повторить» загружает периоды и показатели', async () => {
    api.loadAnalyticsPeriods.mockResolvedValueOnce(fail('network'))
    open()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(ru.dashboard.errors.network)
    await userEvent.setup().click(within(alert).getByRole('button', { name: ru.ui.retry }))
    expect(await summary()).toBeInTheDocument()
    expect(api.loadOverview).toHaveBeenCalledWith({ period: 'p2', city: null, brand: null })
  })
})
