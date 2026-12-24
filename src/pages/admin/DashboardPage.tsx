import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useSearchParams } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { SelectField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Segmented } from '../../components/Segmented'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import {
  defaultAnalyticsPeriod,
  delta,
  fewData,
  percentTone,
  MIN_REPORTS,
  loadAnalyticsPeriods,
  loadFilterOptions,
  loadLocationScores,
  loadOverview,
  loadQuestionScores,
  loadTrend,
  type AnalyticsError,
  type AnalyticsPeriod,
  type CategoryAverage,
  type FilterOption,
  type LocationScore,
  type Overview,
  type QuestionScore,
  type TrendPoint,
} from '../../lib/analytics'
import { formatDelta, formatNumber, formatPercent, formatPeriodYear } from '../../lib/format'
import { exportAnalytics } from '../../lib/analyticsExport'
import { useCityAdmin } from '../../lib/auth'
import { usePhone } from '../../lib/media'
import { LoadError, queryKeys, viewOf } from '../../lib/query'
import { BarsSkeleton, Problems, ProblemsSkeleton, Trend, TrendSkeleton } from './analyticsParts'

interface Data {
  overview: Overview
  locations: LocationScore[]
  questions: QuestionScore[]
  trend: TrendPoint[]
}

interface Options {
  periods: AnalyticsPeriod[]
  cities: FilterOption[]
  brands: FilterOption[]
}

type Filter = { period: string; city: string | null; brand: string | null }

async function fetchOptions(): Promise<Options> {
  const [periods, lists] = await Promise.all([loadAnalyticsPeriods(), loadFilterOptions()])
  const error = periods.error ?? lists.error
  if (error) throw new LoadError<AnalyticsError>(error)
  return { periods: periods.data!, cities: lists.data!.cities, brands: lists.data!.brands }
}

async function fetchData(filter: Filter): Promise<Data> {
  const [overview, locations, questions, trend] = await Promise.all([
    loadOverview(filter),
    loadLocationScores(filter),
    loadQuestionScores(filter),
    loadTrend(filter),
  ])
  const error = overview.error ?? locations.error ?? questions.error ?? trend.error
  if (error) throw new LoadError<AnalyticsError>(error)
  return {
    overview: overview.data!,
    locations: locations.data!,
    questions: questions.data!,
    trend: trend.data!,
  }
}

/** Дашборд сети (#32): сводка периода, рейтинг локаций, системы, проблемные места, динамика. */
export function DashboardPage() {
  const { t } = useTranslation()
  // На телефоне кнопка выгрузки во всю ширину: плашка тоже.
  const exportWidth = usePhone() ? undefined : 170
  const [params, setParams] = useSearchParams()
  const optionsQuery = useQuery<Options, LoadError<AnalyticsError>>({
    queryKey: queryKeys.analytics.options(),
    queryFn: fetchOptions,
  })
  const optionsView = viewOf(optionsQuery)
  const options = optionsView.state === 'ready' ? optionsView.data : null
  const optionsError = optionsView.state === 'error' ? optionsView.error : null

  // Период из адреса — только если он есть в списке; иначе (старая или чужая ссылка) — по умолчанию.
  const wanted = params.get('period')
  const period = options
    ? (options.periods.find((p) => p.id === wanted) ?? defaultAnalyticsPeriod(options.periods))?.id
    : null
  // У админа города (#42) вся аналитика — по его городу: фильтр города не нужен.
  const cityAdmin = useCityAdmin()
  const city = cityAdmin ? null : params.get('city')
  const brand = params.get('brand')

  const setFilter = (key: 'period' | 'city' | 'brand' | 'view', value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const dataQuery = useQuery<Data, LoadError<AnalyticsError>>({
    queryKey: queryKeys.analytics.dashboard(period ?? '', city, brand),
    queryFn: () => fetchData({ period: period!, city, brand }),
    enabled: !!period,
    // Фильтр сменили: старые данные видны приглушёнными, пока идут новые.
    placeholderData: keepPreviousData,
  })
  const load = viewOf(dataQuery)
  const refreshing = dataQuery.isPlaceholderData

  const current = options?.periods.find((p) => p.id === period)
  const [exporting, setExporting] = useState(false)
  const [exportFailed, setExportFailed] = useState(false)
  const [exportDone, setExportDone] = useState(false)

  // Книга Excel за период с текущими фильтрами (#35).
  async function download() {
    if (!period || load.state !== 'ready') return
    setExporting(true)
    setExportFailed(false)
    setExportDone(false)
    const r = await exportAnalytics(t, { period, city, brand }, load.data.overview.categories)
    setExporting(false)
    if (r.error) return setExportFailed(true)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([r.data as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    )
    link.download = `analytics-${current?.starts_on ?? 'period'}.xlsx`
    link.click()
    setExportDone(true)
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  const retry = () => {
    if (optionsError) return void optionsQuery.refetch()
    if (period) void dataQuery.refetch()
  }
  const failed = optionsError ?? (load.state === 'error' ? load.error : null)
  const filtered = Boolean(city || brand)

  return (
    <>
      <title>{`${t('nav.analytics')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">
            {current ? (
              formatPeriodYear(current.starts_on, current.ends_on)
            ) : !failed && !options ? (
              <Skeleton width={120} />
            ) : (
              ''
            )}
          </p>
          <h1>{t(cityAdmin ? 'dashboard.titleCity' : 'dashboard.title')}</h1>
        </div>
        <ButtonLink className="dashboard-venue" to="/admin/venue-reports">
          {t('dashboard.venueReports')}
          <Icon name="forward" size={18} />
        </ButtonLink>
      </header>

      {!options && !failed && (
        <section className="dashboard-filters" aria-hidden="true">
          {[
            t('dashboard.period'),
            ...(cityAdmin ? [] : [t('dashboard.city')]),
            t('dashboard.brand'),
          ].map((label) => (
            <div key={label} className="field">
              <label>{label}</label>
              <Skeleton shape="box" className="input" />
            </div>
          ))}
          <Skeleton shape="box" className="btn btn-md dashboard-export" width={exportWidth} />
        </section>
      )}
      {options && (
        <section className="dashboard-filters" aria-label={t('dashboard.filters')}>
          <SelectField
            label={t('dashboard.period')}
            value={period ?? ''}
            onChange={(e) => setFilter('period', e.target.value)}
          >
            {options.periods.map((p) => (
              <option key={p.id} value={p.id}>
                {formatPeriodYear(p.starts_on, p.ends_on)}
              </option>
            ))}
          </SelectField>
          {!cityAdmin && (
            <SelectField
              label={t('dashboard.city')}
              value={city ?? ''}
              onChange={(e) => setFilter('city', e.target.value)}
            >
              <option value="">{t('dashboard.allCities')}</option>
              {options.cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          )}
          <SelectField
            label={t('dashboard.brand')}
            value={brand ?? ''}
            onChange={(e) => setFilter('brand', e.target.value)}
          >
            <option value="">{t('dashboard.allBrands')}</option>
            {options.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </SelectField>
          {period && load.state === 'loading' && (
            <Skeleton shape="box" className="btn btn-md dashboard-export" width={exportWidth} />
          )}
          {period && load.state === 'ready' && load.data.overview.score.reports > 0 && (
            <Button
              variant="secondary"
              className="dashboard-export"
              // Не disabled: иначе фокус уходит со скрытой кнопки на страницу.
              aria-disabled={exporting || undefined}
              aria-busy={exporting || undefined}
              onClick={() => !exporting && void download()}
            >
              <Icon name="file" size={18} />
              {t(exporting ? 'analyticsExport.working' : 'analyticsExport.button')}
            </Button>
          )}
        </section>
      )}
      <p className="visually-hidden" aria-live="polite">
        {exporting ? t('analyticsExport.working') : exportDone ? t('analyticsExport.done') : ''}
      </p>
      {exportFailed && (
        <p className="auth-notice auth-notice-error" role="alert">
          {t('analyticsExport.failed')}
        </p>
      )}

      {failed ? (
        <section className="card">
          <ErrorState
            text={t(failed === 'network' ? 'dashboard.errors.network' : 'dashboard.errors.load')}
            onRetry={retry}
          />
        </section>
      ) : options && options.periods.length === 0 ? (
        <section className="card">
          <EmptyState icon="chart" title={t('dashboard.empty')} text={t('dashboard.emptyText')} />
        </section>
      ) : (
        (!options || load.state === 'loading') && <DashboardSkeleton filtered={filtered} />
      )}
      {!failed && options && load.state === 'ready' && (
        <div
          className={refreshing ? 'dashboard-body is-refreshing' : 'dashboard-body'}
          aria-busy={refreshing || undefined}
        >
          <Dashboard
            // Новые фильтры — свёрнутый заново рейтинг.
            key={`${period}|${city}|${brand}`}
            data={load.data}
            period={period!}
            filtered={filtered}
            view={params.get('view') === 'categories' ? 'categories' : 'total'}
            onView={(v) => setFilter('view', v === 'total' ? '' : v)}
          />
        </div>
      )}
    </>
  )
}

type View = 'total' | 'categories'

/** Дашборд без данных: четыре показателя, рейтинг и системы, проблемы и динамика. */
function DashboardSkeleton({ filtered }: { filtered: boolean }) {
  const { t } = useTranslation()
  const cityAdmin = useCityAdmin()
  const phone = usePhone()
  const kpis = [
    filtered ? 'dashboard.scoreFiltered' : cityAdmin ? 'dashboard.scoreCity' : 'dashboard.score',
    'dashboard.visits',
    'dashboard.review',
    'dashboard.payouts',
  ] as const
  return (
    <SkeletonRegion className="dashboard-body">
      <section className="dashboard-kpis">
        {kpis.map((key, index) => (
          <div key={key} className={index ? 'card dashboard-kpi' : 'card highlight dashboard-kpi'}>
            <h2 className="muted">{t(key)}</h2>
            <p className="metric">
              <Skeleton width={index === 3 ? 140 : 70} />
            </p>
            {index === 1 && <div className="dashboard-progress" />}
            <p className="muted small">
              <Skeleton width="70%" />
            </p>
          </div>
        ))}
      </section>
      <div className="dashboard-row">
        <section className="card dashboard-card dashboard-wide">
          <div className="dashboard-card-head">
            <h2>{t('dashboard.rating')}</h2>
            {!phone && (
              <Skeleton shape="block" width={196} height={44} style={{ borderRadius: 20 }} />
            )}
          </div>
          {phone ? (
            <ol className="list dashboard-list">
              {[0, 1, 2].map((i) => (
                <li key={i} className="dashboard-list-item">
                  <span className="dashboard-place">
                    <Skeleton width={10} />
                  </span>
                  <span className="dashboard-list-text">
                    <strong>
                      <Skeleton width={140} />
                    </strong>
                    <span className="muted small">
                      <Skeleton width={60} />
                    </span>
                  </span>
                  <Skeleton shape="box" className="badge" width={44} />
                </li>
              ))}
            </ol>
          ) : (
            <div className="table-wrap">
              <table className="table table-fixed">
                <thead>
                  <tr>
                    <th scope="col" className="num col-place">
                      {t('dashboard.place')}
                    </th>
                    <th scope="col">{t('dashboard.location')}</th>
                    <th scope="col" className="col-md">
                      {t('dashboard.city')}
                    </th>
                    <th scope="col" className="num col-num">
                      {t('dashboard.change')}
                    </th>
                    <th scope="col" className="num col-num">
                      {t('dashboard.total')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {['40%', '30%', '35%'].map((width, i) => (
                    <tr key={i}>
                      <td className="num">
                        <Skeleton width={10} />
                      </td>
                      <th scope="row">
                        <Skeleton width={width} />
                      </th>
                      <td className="muted">
                        <Skeleton width={60} />
                      </td>
                      <td className="num">
                        <Skeleton width={40} />
                      </td>
                      <td className="num">
                        <Skeleton shape="box" className="badge" width={44} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card dashboard-card">
          <h2>{t(cityAdmin ? 'dashboard.categoriesCity' : 'dashboard.categories')}</h2>
          <BarsSkeleton heights={[80, 90, 70]} />
          <p className="muted small">
            <Skeleton width="85%" />
          </p>
        </section>
      </div>
      <div className="dashboard-row">
        <ProblemsSkeleton
          title={t(cityAdmin ? 'dashboard.problemsCity' : 'dashboard.problems')}
          lead={t('dashboard.problemsLead')}
          rows={2}
        />
        <TrendSkeleton title={t('dashboard.trend')} bars={[60, 75, 85]} />
      </div>
    </SkeletonRegion>
  )
}

function Dashboard({
  data,
  period,
  filtered,
  view,
  onView,
}: {
  data: Data
  period: string
  filtered: boolean
  view: View
  onView: (view: View) => void
}) {
  const { t } = useTranslation()
  const cityAdmin = useCityAdmin()
  const { overview } = data
  const empty = overview.score.reports === 0
  return (
    <>
      <Summary overview={overview} filtered={filtered} />
      <Averages overview={overview} />
      {empty ? (
        <section className="card">
          <EmptyState icon="chart" title={t('dashboard.empty')} text={t('dashboard.emptyText')} />
        </section>
      ) : (
        <>
          <div className="dashboard-row">
            <Rating
              locations={data.locations}
              period={period}
              categories={overview.categories}
              view={view}
              onView={onView}
            />
            <Categories categories={overview.categories} />
          </div>
          <div className="dashboard-row">
            <Problems
              questions={data.questions}
              title={t(cityAdmin ? 'dashboard.problemsCity' : 'dashboard.problems')}
              lead={t('dashboard.problemsLead')}
            />
            <Trend points={data.trend} title={t('dashboard.trend')} />
          </div>
        </>
      )}
    </>
  )
}

function DeltaBadge({ value }: { value: number | null }) {
  const { t } = useTranslation()
  if (value === null) return null
  return (
    <span>
      <span aria-hidden="true">
        <Badge tone={Math.round(value) < 0 ? 'danger' : 'sand'}>{formatDelta(value)}</Badge>
      </span>
      <span className="visually-hidden">
        {t('dashboard.scoreDeltaLabel', { delta: formatDelta(value) })}
      </span>
    </span>
  )
}

function Summary({ overview, filtered }: { overview: Overview; filtered: boolean }) {
  const { t } = useTranslation()
  const cityAdmin = useCityAdmin()
  const { score, visits, payouts } = overview
  const change = delta(score.percent, score.previous)
  const done = visits.submitted
  return (
    <section className="dashboard-kpis" aria-label={t('dashboard.summary')}>
      <div className="card highlight dashboard-kpi">
        <div className="dashboard-kpi-head">
          <h2 className="muted">
            {t(
              filtered
                ? 'dashboard.scoreFiltered'
                : cityAdmin
                  ? 'dashboard.scoreCity'
                  : 'dashboard.score',
            )}
          </h2>
          <DeltaBadge value={change} />
        </div>
        <p className="metric">
          {score.percent === null ? '—' : Math.round(score.percent)}
          {score.percent !== null && <span className="dashboard-unit">%</span>}
        </p>
        <p className="muted small">
          {score.reports === 0
            ? t('dashboard.noScore')
            : fewData(score.reports)
              ? t('dashboard.fewData', { count: score.reports, min: MIN_REPORTS })
              : t('dashboard.scorePoints', {
                  points: formatNumber(Math.round(score.points ?? 0)),
                  maximum: formatNumber(Math.round(score.maximum ?? 0)),
                })}
        </p>
      </div>
      <div className="card dashboard-kpi">
        <h2 className="muted">{t('dashboard.visits')}</h2>
        <p className="metric">
          {done}
          <span className="dashboard-unit faint"> / {visits.total}</span>
        </p>
        <div
          className="dashboard-progress"
          role="img"
          aria-label={t('dashboard.visitsProgress', { done, total: visits.total })}
        >
          <span style={{ width: `${visits.total ? (done / visits.total) * 100 : 0}%` }} />
        </div>
        <p className="muted small">
          {t('dashboard.visitsApproved', { count: visits.approved })}
          {visits.overdue > 0 && (
            <>
              {' · '}
              <span className="dashboard-alert">
                {t('dashboard.visitsOverdue', { count: visits.overdue })}
              </span>
            </>
          )}
        </p>
      </div>
      <div className="card dashboard-kpi">
        <h2 className="muted">{t('dashboard.review')}</h2>
        <p className="metric">{visits.curatorReview + visits.adminReview}</p>
        <p className="muted small">
          {t('dashboard.reviewSplit', {
            curator: visits.curatorReview,
            admin: visits.adminReview,
          })}
        </p>
      </div>
      <div className="card dashboard-kpi">
        <h2 className="muted">{t('dashboard.payouts')}</h2>
        <p className="metric">
          {formatNumber(payouts.amount)}
          <span className="dashboard-unit faint"> {t('dashboard.currency')}</span>
        </p>
        <p className="muted small">{t('dashboard.payoutsCount', { count: payouts.pending })}</p>
      </div>
    </section>
  )
}

/** Средний балл по городам и брендам (SPEC, раздел 8): видно, если их больше одного. */
function Averages({ overview }: { overview: Overview }) {
  const { t } = useTranslation()
  const groups = [
    { key: 'cities', title: t('dashboard.byCity'), items: overview.cities },
    { key: 'brands', title: t('dashboard.byBrand'), items: overview.brands },
  ].filter((g) => g.items.filter((i) => i.percent !== null).length > 1)
  if (groups.length === 0) return null
  return (
    <div className="dashboard-row">
      {groups.map((g) => (
        <section key={g.key} className="card dashboard-card" aria-labelledby={`avg-${g.key}`}>
          <h2 id={`avg-${g.key}`}>{g.title}</h2>
          <ul className="list dashboard-list">
            {g.items.map((i) => {
              const change = delta(i.percent, i.previous)
              return (
                <li key={i.id} className="dashboard-list-item">
                  <span className="dashboard-list-text">
                    <strong>{i.name}</strong>
                    {fewData(i.reports) && (
                      <span className="muted small">
                        {t('dashboard.fewData', { count: i.reports, min: MIN_REPORTS })}
                      </span>
                    )}
                  </span>
                  {change !== null && (
                    <span className="muted small">
                      {formatDelta(change)}
                      <span className="visually-hidden"> {t('dashboard.toPrevious')}</span>
                    </span>
                  )}
                  <Badge tone={percentTone(i.percent, false)}>{formatPercent(i.percent)}</Badge>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** Сколько строк рейтинга видно сразу; остальные — по кнопке. */
const RATING_ROWS = 10

function Rating({
  locations,
  categories,
  period,
  view,
  onView,
}: {
  locations: LocationScore[]
  period: string
  categories: CategoryAverage[]
  view: View
  onView: (view: View) => void
}) {
  const { t } = useTranslation()
  const phone = usePhone()
  const [all, setAll] = useState(false)
  const limit = phone ? 5 : RATING_ROWS
  const rows = all ? locations : locations.slice(0, limit)
  // После «Показать все» фокус встаёт на первую раскрытую строку, а не теряется вместе с кнопкой.
  const firstNew = useRef<HTMLLIElement & HTMLTableRowElement>(null)
  useEffect(() => {
    if (all) firstNew.current?.focus()
  }, [all])
  const reveal = (i: number) => (all && i === limit ? { ref: firstNew, tabIndex: -1 } : {})
  const name = (l: LocationScore) => `${l.brand_name} · ${l.address}`
  // Фильтры дашборда едут в карточку и обратно, чтобы «К аналитике» их не сбрасывал.
  const { search } = useLocation()
  const href = (l: LocationScore) => {
    const query = new URLSearchParams(search)
    query.set('period', period)
    return `/admin/locations/${l.location_id}?${query}`
  }
  // Категория, по которой в периоде нет данных, дала бы колонку из одних прочерков.
  const shownCategories = categories.filter((c) => c.percent !== null)
  const total = (l: LocationScore) => (
    <Badge tone={percentTone(l.percent, l.place === 1)}>{formatPercent(l.percent)}</Badge>
  )
  return (
    <section className="card dashboard-card dashboard-wide" aria-labelledby="rating-title">
      <div className="dashboard-card-head">
        <h2 id="rating-title">{t('dashboard.rating')}</h2>
        {!phone && shownCategories.length > 0 && (
          <Segmented
            label={t('dashboard.ratingView')}
            value={view}
            options={[
              { value: 'total', label: t('dashboard.ratingTotal') },
              { value: 'categories', label: t('dashboard.ratingCategories') },
            ]}
            onChange={onView}
          />
        )}
      </div>
      {phone ? (
        <ol className="list dashboard-list">
          {rows.map((l, i) => (
            <li key={l.location_id} className="dashboard-list-item" {...reveal(i)}>
              <span className="dashboard-place">
                <span className="visually-hidden">{t('dashboard.place')} </span>
                {l.place}
              </span>
              <span className="dashboard-list-text">
                <strong>
                  <Link to={href(l)}>{name(l)}</Link>
                </strong>
                <span className="muted small">{l.city_name}</span>
              </span>
              {total(l)}
            </li>
          ))}
        </ol>
      ) : (
        <div className="table-wrap">
          <table className={view === 'total' ? 'table table-fixed' : 'table'}>
            <thead>
              <tr>
                <th scope="col" className="num col-place">
                  {t('dashboard.place')}
                </th>
                <th scope="col">{t('dashboard.location')}</th>
                <th scope="col" className="col-md">
                  {t('dashboard.city')}
                </th>
                {view === 'categories' &&
                  shownCategories.map((c) => (
                    <th key={c.id} scope="col" className="num">
                      <abbr title={c.name}>{c.code}</abbr>
                    </th>
                  ))}
                {view === 'total' && (
                  <th scope="col" className="num col-num">
                    {t('dashboard.change')}
                  </th>
                )}
                <th scope="col" className="num col-num">
                  {t('dashboard.total')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l, i) => {
                const change = delta(l.percent, l.previous)
                return (
                  <tr key={l.location_id} {...reveal(i)}>
                    <td className="num">{l.place}</td>
                    <th scope="row">
                      <Link to={href(l)}>{name(l)}</Link>
                    </th>
                    <td className="muted">{l.city_name}</td>
                    {view === 'categories' &&
                      shownCategories.map((c) => (
                        <td key={c.id} className="num">
                          {formatPercent(l.categories[c.id] ?? null)}
                        </td>
                      ))}
                    {view === 'total' && (
                      <td className="num">
                        {change === null ? (
                          <span className="faint">{t('dashboard.noChange')}</span>
                        ) : (
                          formatDelta(change)
                        )}
                      </td>
                    )}
                    <td className="num">{total(l)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length < locations.length && (
        <Button variant="ghost" onClick={() => setAll(true)}>
          {t('dashboard.showAll', { count: locations.length })}
        </Button>
      )}
    </section>
  )
}

function Categories({ categories }: { categories: CategoryAverage[] }) {
  const { t } = useTranslation()
  const cityAdmin = useCityAdmin()
  const shown = categories.filter((c) => c.percent !== null)
  if (shown.length === 0) return null
  const weakest = shown.reduce((a, b) => ((b.percent ?? 0) < (a.percent ?? 0) ? b : a))
  const best = shown.reduce((a, b) => ((b.percent ?? 0) > (a.percent ?? 0) ? b : a))
  const change = delta(weakest.percent, weakest.previous)
  return (
    <section className="card dashboard-card" aria-labelledby="categories-title">
      <h2 id="categories-title">
        {t(cityAdmin ? 'dashboard.categoriesCity' : 'dashboard.categories')}
      </h2>
      <ul className="dashboard-bars" role="list">
        {categories.map((c) => (
          <li key={c.id} className="dashboard-bar">
            <span className="visually-hidden">
              {`${c.name}: ${c.percent === null ? t('dashboard.noCategory') : formatPercent(c.percent)}`}
            </span>
            <span
              aria-hidden="true"
              className={
                c.id === best.id ? 'dashboard-bar-value strong-badge' : 'dashboard-bar-value'
              }
            >
              {c.percent === null ? t('dashboard.noCategory') : formatPercent(c.percent)}
            </span>
            <span
              className={[
                'dashboard-bar-fill',
                c.id === best.id && 'is-best',
                c.id === weakest.id && 'is-weak',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ height: `${Math.max(4, c.percent ?? 0)}%` }}
              aria-hidden="true"
            />
            <abbr className="muted small" title={c.name} aria-hidden="true">
              {c.code}
            </abbr>
          </li>
        ))}
      </ul>
      {shown.length > 1 && (
        <p className="muted small">
          {change === null
            ? t('dashboard.weakest', {
                code: weakest.code,
                percent: formatPercent(weakest.percent),
              })
            : t('dashboard.weakestDelta', { code: weakest.code, delta: formatDelta(change) })}{' '}
          {weakest.low > 0 && t('dashboard.lowIn', { low: weakest.low, count: weakest.locations })}
        </p>
      )}
    </section>
  )
}
