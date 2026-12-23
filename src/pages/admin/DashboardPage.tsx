import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { SelectField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Segmented } from '../../components/Segmented'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
import {
  defaultAnalyticsPeriod,
  delta,
  fewData,
  LOW_PERCENT,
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
import {
  formatDelta,
  formatNumber,
  formatPercent,
  formatPeriodYear,
  formatPeriodShort,
} from '../../lib/format'
import { usePhone } from '../../lib/media'

interface Data {
  overview: Overview
  locations: LocationScore[]
  questions: QuestionScore[]
  trend: TrendPoint[]
}

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: AnalyticsError }
  // refreshing — фильтр сменили: старые данные видны приглушёнными, пока идут новые.
  | { state: 'ready'; data: Data; refreshing?: boolean }

interface Options {
  periods: AnalyticsPeriod[]
  cities: FilterOption[]
  brands: FilterOption[]
}

/** Сколько худших вопросов показать в «Где проседает сеть». */
const PROBLEMS = 5

/** Дашборд сети (#32): сводка периода, рейтинг локаций, системы, проблемные места, динамика. */
export function DashboardPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const [options, setOptions] = useState<Options | null>(null)
  const [optionsError, setOptionsError] = useState<AnalyticsError | null>(null)
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const latest = useRef(0)

  // Период из адреса — только если он есть в списке; иначе (старая или чужая ссылка) — по умолчанию.
  const wanted = params.get('period')
  const period = options
    ? (options.periods.find((p) => p.id === wanted) ?? defaultAnalyticsPeriod(options.periods))?.id
    : null
  const city = params.get('city')
  const brand = params.get('brand')

  const setFilter = (key: 'period' | 'city' | 'brand' | 'view', value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const loadOptions = useCallback(async () => {
    setOptionsError(null)
    const [periods, lists] = await Promise.all([loadAnalyticsPeriods(), loadFilterOptions()])
    const error = periods.error ?? lists.error
    if (error) return setOptionsError(error)
    setOptions({ periods: periods.data!, cities: lists.data!.cities, brands: lists.data!.brands })
  }, [])

  const reload = useCallback(
    async (filter: { period: string; city: string | null; brand: string | null }) => {
      const call = ++latest.current
      setLoad((prev) =>
        prev.state === 'ready' ? { ...prev, refreshing: true } : { state: 'loading' },
      )
      const [overview, locations, questions, trend] = await Promise.all([
        loadOverview(filter),
        loadLocationScores(filter),
        loadQuestionScores(filter),
        loadTrend(filter),
      ])
      if (call !== latest.current) return
      const error = overview.error ?? locations.error ?? questions.error ?? trend.error
      if (error) {
        setLoad({ state: 'error', error })
        return
      }
      setLoad({
        state: 'ready',
        data: {
          overview: overview.data!,
          locations: locations.data!,
          questions: questions.data!,
          trend: trend.data!,
        },
      })
    },
    [],
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOptions()
  }, [loadOptions])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (period) void reload({ period, city, brand })
  }, [period, city, brand, reload])

  const current = options?.periods.find((p) => p.id === period)
  const retry = () => {
    if (optionsError) return void loadOptions()
    if (period) void reload({ period, city, brand })
  }
  const failed = optionsError ?? (load.state === 'error' ? load.error : null)
  const filtered = Boolean(city || brand)

  return (
    <>
      <title>{`${t('nav.analytics')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">
            {current ? formatPeriodYear(current.starts_on, current.ends_on) : ''}
          </p>
          <h1>{t('dashboard.title')}</h1>
        </div>
        <ButtonLink className="dashboard-venue" to="/admin/venue-reports">
          {t('dashboard.venueReports')}
          <Icon name="forward" size={18} />
        </ButtonLink>
      </header>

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
        </section>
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
        (!options || load.state === 'loading') && <LoadingState />
      )}
      {!failed && options && load.state === 'ready' && (
        <div
          className={load.refreshing ? 'dashboard-body is-refreshing' : 'dashboard-body'}
          aria-busy={load.refreshing || undefined}
        >
          <Dashboard
            // Новые фильтры — свёрнутый заново рейтинг.
            key={`${period}|${city}|${brand}`}
            data={load.data}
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

function Dashboard({
  data,
  filtered,
  view,
  onView,
}: {
  data: Data
  filtered: boolean
  view: View
  onView: (view: View) => void
}) {
  const { t } = useTranslation()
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
              categories={overview.categories}
              view={view}
              onView={onView}
            />
            <Categories categories={overview.categories} />
          </div>
          <div className="dashboard-row">
            <Problems questions={data.questions} />
            <Trend points={data.trend} />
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
  const { score, visits, payouts } = overview
  const change = delta(score.percent, score.previous)
  const done = visits.submitted
  return (
    <section className="dashboard-kpis" aria-label={t('dashboard.summary')}>
      <div className="card highlight dashboard-kpi">
        <div className="dashboard-kpi-head">
          <h2 className="muted">{t(filtered ? 'dashboard.scoreFiltered' : 'dashboard.score')}</h2>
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

function percentTone(value: number | null, best: boolean) {
  if (value !== null && value < LOW_PERCENT) return 'danger'
  return best ? 'teal' : 'neutral'
}

/** Сколько строк рейтинга видно сразу; остальные — по кнопке. */
const RATING_ROWS = 10

function Rating({
  locations,
  categories,
  view,
  onView,
}: {
  locations: LocationScore[]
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
                <strong>{name(l)}</strong>
                <span className="muted small">{l.city_name}</span>
              </span>
              {total(l)}
            </li>
          ))}
        </ol>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col" className="num">
                  {t('dashboard.place')}
                </th>
                <th scope="col">{t('dashboard.location')}</th>
                <th scope="col">{t('dashboard.city')}</th>
                {view === 'categories' &&
                  shownCategories.map((c) => (
                    <th key={c.id} scope="col" className="num">
                      <abbr title={c.name}>{c.code}</abbr>
                    </th>
                  ))}
                {view === 'total' && (
                  <th scope="col" className="num">
                    {t('dashboard.change')}
                  </th>
                )}
                <th scope="col" className="num">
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
                    <th scope="row">{name(l)}</th>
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
  const shown = categories.filter((c) => c.percent !== null)
  if (shown.length === 0) return null
  const weakest = shown.reduce((a, b) => ((b.percent ?? 0) < (a.percent ?? 0) ? b : a))
  const best = shown.reduce((a, b) => ((b.percent ?? 0) > (a.percent ?? 0) ? b : a))
  const change = delta(weakest.percent, weakest.previous)
  return (
    <section className="card dashboard-card" aria-labelledby="categories-title">
      <h2 id="categories-title">{t('dashboard.categories')}</h2>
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

function Problems({ questions }: { questions: QuestionScore[] }) {
  const { t } = useTranslation()
  // Вопросы, где кто-то недобрал: на 100% проседать нечему.
  const worst = questions.filter((q) => q.percent !== null && q.percent < 100).slice(0, PROBLEMS)
  if (worst.length === 0) return null
  return (
    <section className="card dashboard-card" aria-labelledby="problems-title">
      <h2 id="problems-title">{t('dashboard.problems')}</h2>
      <p className="muted small">{t('dashboard.problemsLead')}</p>
      <ul className="dashboard-problems" role="list">
        {worst.map((q) => (
          <li key={q.lineage_id} className="dashboard-problem">
            <Badge>{q.category_code}</Badge>
            <span className="dashboard-problem-text">
              {q.question_text}
              {q.low_locations > 0 && (
                <span className="muted small">
                  {t('dashboard.problemLow', { low: q.low_locations, count: q.locations })}
                </span>
              )}
              {fewData(q.answers) && (
                <span className="muted small">
                  {t('dashboard.fewData', { count: q.answers, min: MIN_REPORTS })}
                </span>
              )}
            </span>
            <span
              className={
                q.percent !== null && q.percent < LOW_PERCENT
                  ? 'dashboard-problem-value is-low'
                  : 'dashboard-problem-value'
              }
            >
              {formatPercent(q.percent)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Trend({ points }: { points: TrendPoint[] }) {
  const { t } = useTranslation()
  // Одна точка ничего не говорит о динамике.
  if (points.filter((p) => p.percent !== null).length < 2) return null
  const last = points.at(-1)!
  return (
    <section className="card dashboard-card" aria-labelledby="trend-title">
      <div className="dashboard-card-head">
        <h2 id="trend-title">{t('dashboard.trend')}</h2>
        <span className="muted small">{t('dashboard.trendLead')}</span>
      </div>
      <ul className="dashboard-bars dashboard-trend" role="list">
        {points.map((p) => {
          const label = formatPeriodShort(p.starts_on)
          const isLast = p === last
          return (
            <li
              key={p.period_id}
              className="dashboard-bar"
              aria-label={
                p.percent === null
                  ? t('dashboard.trendEmpty', { period: formatPeriodYear(p.starts_on, p.ends_on) })
                  : t('dashboard.trendPoint', {
                      period: formatPeriodYear(p.starts_on, p.ends_on),
                      percent: formatPercent(p.percent),
                    })
              }
            >
              <span
                className={isLast ? 'dashboard-bar-value strong-badge' : 'dashboard-bar-value'}
                aria-hidden="true"
              >
                {formatPercent(p.percent)}
              </span>
              <span
                className={[
                  'dashboard-bar-fill',
                  isLast && 'is-best',
                  p.percent === null && 'is-empty',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ height: `${Math.max(4, p.percent ?? 0)}%` }}
                aria-hidden="true"
              />
              <span className={isLast ? 'small strong' : 'muted small'} aria-hidden="true">
                {label}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
