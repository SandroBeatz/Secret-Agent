import { QueryClient, type UseQueryResult } from '@tanstack/react-query'

// Кэш запросов (TanStack Query). Экран при повторном заходе показывает данные сразу и тихо
// обновляет их. Функции load* из src/lib возвращают { data, error }: unwrap превращает ошибку
// в исключение LoadError, чтобы useQuery знал, что запрос не удался.

/** Ошибка загрузки с кодом из модуля (network, server, not_found …). */
export class LoadError<E = string> extends Error {
  readonly code: E
  constructor(code: E) {
    super(String(code))
    this.name = 'LoadError'
    this.code = code
  }
}

type Result = { data: unknown; error: unknown }

/** Данные из { data, error } или LoadError. */
export async function unwrap<R extends Result>(
  result: Promise<R> | R,
): Promise<Extract<R, { error: null }>['data']> {
  const r = await result
  if (r.error !== null) throw new LoadError(r.error)
  return r.data as Extract<R, { error: null }>['data']
}

/** Повторяем один раз, и только то, что может пройти со второй попытки: сеть и сбои. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false
  if (error instanceof LoadError) return error.code === 'network' || error.code === 'server'
  return true
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
        // Повторный заход на экран: данные из кэша сразу; устарели (30 с) — свежие тихо следом.
        // Свои действия экраны сами сообщают кэшу (invalidateWork и ключи разделов).
        // Без сети запрос всё равно выполняется: функции load* сами отвечают «нет сети», а
        // задания агента берутся из телефона (src/lib/offline.ts). Иначе — вечная загрузка.
        networkMode: 'always',
      },
      mutations: { networkMode: 'always' },
    },
  })
}

let client = createQueryClient()

/** Общий клиент приложения. В тестах на каждый тест ставится свежий (src/test/setup.ts). */
export function getQueryClient(): QueryClient {
  return client
}

/** Только для тестов. */
export function setQueryClientForTests(next: QueryClient) {
  client = next
}

/** Чужие данные не должны показаться следующему пользователю: при выходе и смене — пусто. */
export function clearQueryCache() {
  client.clear()
}

/**
 * Состояние экрана из запроса, как раньше: loading / error / ready.
 * Повтор после ошибки показывает загрузку, а фоновое обновление готовых данных — нет.
 */
export type QueryView<T, E> =
  { state: 'loading' } | { state: 'error'; error: E } | { state: 'ready'; data: T }

export function viewOf<T, E>(q: UseQueryResult<T, LoadError<E>>): QueryView<T, E> {
  // Фоновое обновление не удалось, а данные уже есть: показываем их, а не «Не удалось
  // загрузить» (иначе пропали бы и правки на экране, например несохранённый план).
  if (q.data !== undefined) return { state: 'ready', data: q.data }
  if (q.isPending || q.isFetching) return { state: 'loading' }
  if (q.isError) return { state: 'error', error: q.error.code }
  return { state: 'loading' }
}

/**
 * Ключи запросов. В ключ входит всё, от чего зависит ответ (период, город, бренд, id), а
 * первый элемент — раздел: invalidateQueries({ queryKey: queryKeys.plan.all }) обновит все
 * периоды плана сразу.
 */
export const queryKeys = {
  catalog: {
    all: ['catalog'] as const,
    /** Файл логотипа бренда для окна бренда. Новый логотип — новый путь. */
    logo: (path: string) => ['catalog', 'logo', path] as const,
  },
  questionnaires: {
    all: ['questionnaires'] as const,
    list: () => ['questionnaires', 'list'] as const,
    detail: (id: string) => ['questionnaires', 'detail', id] as const,
    version: (versionId: string) => ['questionnaires', 'version', versionId] as const,
  },
  plan: {
    all: ['plan'] as const,
    periods: () => ['plan', 'periods'] as const,
    /** Строки плана и кураторы периода. Город задаёт пользователь (RLS), а кэш у каждого свой. */
    rows: (periodId: string) => ['plan', 'rows', periodId] as const,
  },
  team: {
    all: ['team'] as const,
    /** Кураторы, агенты и города экрана «Команда». */
    people: () => ['team', 'people'] as const,
    managers: () => ['team', 'managers'] as const,
    cityAdmins: () => ['team', 'cityAdmins'] as const,
    /** Агенты куратора (тот же запрос loadAgents, что у админа, — без кураторов). */
    curatorAgents: () => ['team', 'curatorAgents'] as const,
  },
  board: {
    all: ['board'] as const,
    periods: () => ['board', 'periods'] as const,
    tasks: (periodId: string) => ['board', 'tasks', periodId] as const,
    agents: (assignmentId: string) => ['board', 'agents', assignmentId] as const,
  },
  review: {
    all: ['review'] as const,
    queue: (role: 'curator' | 'admin') => ['review', 'queue', role] as const,
    /** Отчёт на проверке. Роль ответ не меняет: что видно, решает база по пользователю. */
    detail: (taskId: string) => ['review', 'detail', taskId] as const,
  },
  payouts: {
    all: ['payouts'] as const,
    periods: () => ['payouts', 'periods'] as const,
    register: (periodId: string) => ['payouts', 'register', periodId] as const,
    history: () => ['payouts', 'history'] as const,
  },
  agentTasks: {
    all: ['agentTasks'] as const,
    list: () => ['agentTasks', 'list'] as const,
    detail: (taskId: string) => ['agentTasks', 'detail', taskId] as const,
  },
  venueReports: {
    all: ['venueReports'] as const,
    months: () => ['venueReports', 'months'] as const,
    month: (month: string) => ['venueReports', 'month', month] as const,
    report: (id: string) => ['venueReports', 'report', id] as const,
    emails: (id: string) => ['venueReports', 'emails', id] as const,
    /** Логотип бренда отчёта (и у управляющего): справочник обновляет его через venueReports.all. */
    logo: (id: string) => ['venueReports', 'logo', id] as const,
  },
  manager: {
    all: ['manager'] as const,
    reports: () => ['manager', 'reports'] as const,
    report: (id: string) => ['manager', 'report', id] as const,
    photo: (report: string, photo: string) => ['manager', 'photo', report, photo] as const,
  },
  notifications: {
    all: ['notifications'] as const,
    list: () => ['notifications', 'list'] as const,
    unread: (userId: string) => ['notifications', 'unread', userId] as const,
  },
  profile: { all: ['profile'] as const, me: () => ['profile', 'me'] as const },
  analytics: {
    all: ['analytics'] as const,
    /** Периоды, города и бренды для фильтров дашборда. */
    options: () => ['analytics', 'options'] as const,
    /** Периоды для карточки локации. */
    periods: () => ['analytics', 'periods'] as const,
    location: (locationId: string, periodId: string) =>
      ['analytics', 'location', locationId, periodId] as const,
    dashboard: (periodId: string, cityId: string | null, brandId: string | null) =>
      ['analytics', 'dashboard', periodId, cityId, brandId] as const,
  },
} as const

/**
 * Разделы, которые зависят от заданий и отчётов: статус задания виден на доске, в очереди
 * проверки, у агента, в плане, выплатах, аналитике и отчётах заведениям. Действие с заданием
 * или отчётом помечает их все устаревшими: открытые обновятся сразу, остальные — при заходе.
 */
export const WORK_KEYS = [
  queryKeys.review.all,
  queryKeys.board.all,
  queryKeys.agentTasks.all,
  queryKeys.plan.all,
  queryKeys.payouts.all,
  queryKeys.venueReports.all,
  queryKeys.manager.all,
  queryKeys.analytics.all,
  queryKeys.team.all,
  queryKeys.notifications.all,
] as const

/** Задание или отчёт изменились: обновить всё, что их показывает. Ждёт открытые экраны. */
export async function invalidateWork(client: QueryClient = getQueryClient()) {
  await Promise.all(WORK_KEYS.map((queryKey) => client.invalidateQueries({ queryKey })))
}
