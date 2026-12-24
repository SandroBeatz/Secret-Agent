import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { SelectField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import {
  defaultAnalyticsPeriod,
  loadAnalyticsPeriods,
  loadLocationCard,
  LOW_PERCENT,
  percentTone,
  type AnalyticsError,
  type AnalyticsPeriod,
  type CardNote,
  type LocationCard,
  type LocationDetails,
} from '../../lib/analytics'
import { useCityAdmin } from '../../lib/auth'
import { formatDate, formatPercent, formatPeriodYear } from '../../lib/format'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import { ReportPhotos } from '../agent/Photos'
import { Problems, ProblemsSkeleton, Trend, TrendSkeleton } from './analyticsParts'

/** Карточка локации (#33): тренд, место в сети, системы и разделы, худшие вопросы, примечания и фото, официанты, исходные отчёты. */
export function LocationCardPage() {
  const { t } = useTranslation()
  // Место в рейтинге у админа города (#42) — среди локаций его города.
  const cityAdmin = useCityAdmin()
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const periodsQuery = useQuery<AnalyticsPeriod[], LoadError<AnalyticsError>>({
    queryKey: queryKeys.analytics.periods(),
    queryFn: () => unwrap(loadAnalyticsPeriods()),
  })
  const periodsView = viewOf(periodsQuery)
  const periods = periodsView.state === 'ready' ? periodsView.data : null
  const periodsError = periodsView.state === 'error' ? periodsView.error : null

  const wanted = params.get('period')
  const period = periods
    ? (periods.find((p) => p.id === wanted) ?? defaultAnalyticsPeriod(periods))?.id
    : null

  const cardQuery = useQuery<LocationCard, LoadError<AnalyticsError>>({
    queryKey: queryKeys.analytics.location(id, period ?? ''),
    queryFn: () => unwrap(loadLocationCard(id, period!)),
    enabled: !!period,
    // Другой период: прежняя карточка видна приглушённой, пока идёт новая. Чужую локацию
    // вместо этой не показываем.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === id ? keepPreviousData(previous) : undefined,
  })
  const load = viewOf(cardQuery)
  const refreshing = cardQuery.isPlaceholderData

  const failed = periodsError ?? (load.state === 'error' ? load.error : null)
  const retry = () => {
    if (periodsError) return void periodsQuery.refetch()
    if (period) void cardQuery.refetch()
  }
  const card = load.state === 'ready' ? load.data : null
  const details = card?.details ?? null
  // Нет периодов (запрос карточки так и не пойдёт) или карточка без отчётов — пусто, не загрузка.
  const empty = (!!periods && !period) || (!!card && !details)
  const loading = !failed && !empty && !card
  const current = periods?.find((p) => p.id === period)
  const backQuery = (() => {
    const query = new URLSearchParams(params)
    if (period) query.set('period', period)
    return query.toString()
  })()
  const back = (
    <Link className="review-back" to={`/admin${backQuery ? `?${backQuery}` : ''}`}>
      <Icon name="back" size={18} />
      {t('locationCard.back')}
    </Link>
  )

  return (
    <>
      {details && (
        <title>{`${details.location.brand_name} · ${details.location.address} · ${t('app.name')}`}</title>
      )}
      <header className="page-header review-header">
        {back}
        <div className="page-title">
          {loading && (
            <p className="muted">
              <Skeleton width={260} />
            </p>
          )}
          {details && (
            <p className="muted">
              {details.location.questionnaire
                ? t('locationCard.eyebrow', {
                    city: details.location.city_name,
                    questionnaire: details.location.questionnaire,
                  })
                : details.location.city_name}
            </p>
          )}
          <h1>
            {details ? (
              `${details.location.brand_name} · ${details.location.address}`
            ) : loading ? (
              <>
                <span className="visually-hidden">{t('nav.locations')}</span>
                <Skeleton width="40%" />
              </>
            ) : (
              t('nav.locations')
            )}
          </h1>
        </div>
        {loading && (
          <p className="location-card-place" aria-hidden="true">
            <Skeleton shape="box" className="badge" width={170} />
          </p>
        )}
        {card && (
          <p className="location-card-place">
            {card.score ? (
              <Badge tone={percentTone(card.score.percent, card.score.place === 1)}>
                {t(cityAdmin ? 'locationCard.placeCity' : 'locationCard.place', {
                  percent: formatPercent(card.score.percent),
                  place: card.score.place,
                  count: card.ranked,
                })}
              </Badge>
            ) : (
              details && <span className="muted small">{t('locationCard.noScore')}</span>
            )}
          </p>
        )}
      </header>

      {!periods && !failed && (
        <section className="dashboard-filters" aria-hidden="true">
          <div className="field">
            <label>{t('locationCard.period')}</label>
            <Skeleton shape="box" className="input" />
          </div>
        </section>
      )}
      {periods && periods.length > 0 && (
        <section className="dashboard-filters" aria-label={t('dashboard.filters')}>
          <SelectField
            label={t('locationCard.period')}
            value={period ?? ''}
            onChange={(e) => {
              const next = new URLSearchParams(params)
              next.set('period', e.target.value)
              setParams(next, { replace: true })
            }}
          >
            {periods.map((p) => (
              <option key={p.id} value={p.id}>
                {formatPeriodYear(p.starts_on, p.ends_on)}
              </option>
            ))}
          </SelectField>
        </section>
      )}

      {failed ? (
        <section className="card">
          <ErrorState
            text={t(
              failed === 'network' ? 'locationCard.errors.network' : 'locationCard.errors.load',
            )}
            onRetry={retry}
          />
        </section>
      ) : empty ? (
        <section className="card">
          <EmptyState
            icon="chart"
            title={t('locationCard.empty')}
            text={t('locationCard.emptyText')}
          />
        </section>
      ) : !card || !details ? (
        <LocationCardSkeleton />
      ) : (
        <div
          className={refreshing ? 'location-card is-refreshing' : 'location-card'}
          aria-busy={refreshing || undefined}
          // Новый период — заново свёрнутые списки.
          key={period}
        >
          <div className="location-card-main">
            <Trend points={card.trend} title={t('locationCard.trend')} />
            <Notes details={details} />
            <Reports details={details} current={current} />
          </div>
          <div className="location-card-side">
            <Categories card={card} />
            <Sections details={details} />
            <Problems questions={card.questions} title={t('locationCard.worst')} />
            <Waiters details={details} />
          </div>
        </div>
      )}
    </>
  )
}

/** Карточка локации без данных: тренд, примечания, отчёты; справа системы, разделы и прочее. */
function LocationCardSkeleton() {
  const { t } = useTranslation()
  const bars = (title: string, widths: number[]) => (
    <section className="card dashboard-card">
      <h2>{title}</h2>
      <ul className="location-bars">
        {widths.map((width, index) => (
          <li key={index} className="location-bar">
            <span className="location-bar-label small strong">
              <Skeleton width={width} />
            </span>
            <span className="muted small">
              <Skeleton width={28} />
            </span>
            <span className="location-bar-track" />
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <SkeletonRegion className="location-card">
      <div className="location-card-main">
        <TrendSkeleton title={t('locationCard.trend')} bars={[70, 85]} />
        <section className="card dashboard-card">
          <div className="dashboard-card-head">
            <h2>{t('locationCard.notes')}</h2>
            <span className="muted small">{t('locationCard.window')}</span>
          </div>
          <ul className="location-list">
            {['60%', '45%'].map((width, index) => (
              <li key={index} className="location-note">
                <p className="muted small">
                  <Skeleton width={170} />
                </p>
                <p className="small strong">
                  <Skeleton width={150} />
                </p>
                <p>
                  <Skeleton width={width} />
                </p>
              </li>
            ))}
          </ul>
        </section>
        <section className="card dashboard-card">
          <h2>{t('locationCard.reports')}</h2>
          <p className="muted small">{t('locationCard.reportsLead')}</p>
          <ul className="location-list">
            {[0, 1].map((index) => (
              <li key={index} className="location-report">
                <a>
                  <span className="strong">
                    <Skeleton width={120} />
                  </span>
                  <span className="muted small">
                    <Skeleton width={160} />
                  </span>
                </a>
                <Skeleton shape="box" className="badge" width={44} />
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="location-card-side">
        {bars(t('locationCard.categories'), [120, 110, 90])}
        {bars(t('locationCard.sections'), [100, 90])}
        <ProblemsSkeleton title={t('locationCard.worst')} rows={1} />
        <section className="card dashboard-card">
          <h2>{t('locationCard.waiters')}</h2>
          <ul className="list dashboard-list">
            {[0, 1].map((index) => (
              <li key={index} className="dashboard-list-item">
                <span className="dashboard-list-text">
                  <Skeleton width={80} />
                </span>
                <span className="small strong">
                  <Skeleton width={90} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </SkeletonRegion>
  )
}

function Bars({
  title,
  id,
  rows,
}: {
  title: string
  id: string
  rows: { key: string; label: string; percent: number | null }[]
}) {
  const { t } = useTranslation()
  if (rows.length === 0) return null
  return (
    <section className="card dashboard-card" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <ul className="location-bars" role="list">
        {rows.map((r) => (
          <li key={r.key} className="location-bar">
            <span className="location-bar-label small strong">{r.label}</span>
            <span
              className={
                r.percent !== null && r.percent < LOW_PERCENT ? 'small is-low' : 'muted small'
              }
            >
              {r.percent === null ? t('locationCard.noData') : formatPercent(r.percent)}
            </span>
            <span className="location-bar-track" aria-hidden="true">
              <span
                className={
                  r.percent !== null && r.percent < LOW_PERCENT
                    ? 'location-bar-fill is-low'
                    : 'location-bar-fill'
                }
                style={{ width: `${r.percent ?? 0}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Categories({ card }: { card: LocationCard }) {
  const { t } = useTranslation()
  const values = card.score?.categories ?? {}
  // Только системы, по которым в периоде есть баллы у этой локации.
  const rows = card.categories
    .filter((c) => values[c.id] !== undefined && values[c.id] !== null)
    .map((c) => ({ key: c.id, label: `${c.code} · ${c.name}`, percent: values[c.id] ?? null }))
  return <Bars title={t('locationCard.categories')} id="card-categories" rows={rows} />
}

function Sections({ details }: { details: LocationDetails }) {
  const { t } = useTranslation()
  const rows = details.sections.map((s) => ({ key: s.title, label: s.title, percent: s.percent }))
  return <Bars title={t('locationCard.sections')} id="card-sections" rows={rows} />
}

/** Сколько записей примечаний видно сразу. */
const NOTES = 8

function Notes({ details }: { details: LocationDetails }) {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  const [all, setAll] = useState(false)
  const notes = all ? details.notes : details.notes.slice(0, NOTES)
  // После «Показать все» фокус встаёт на первую раскрытую запись, а не теряется с кнопкой.
  const firstNew = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (all) firstNew.current?.focus()
  }, [all])
  const from = encodeURIComponent(pathname + search)
  const meta = (n: CardNote) => {
    const date = n.visited_at ? formatDate(n.visited_at) : ''
    return n.waiter_name ? t('locationCard.noteMeta', { date, waiter: n.waiter_name }) : date
  }
  return (
    <section className="card dashboard-card" aria-labelledby="card-notes">
      <div className="dashboard-card-head">
        <h2 id="card-notes">{t('locationCard.notes')}</h2>
        <span className="muted small">{t('locationCard.window')}</span>
      </div>
      {details.notes.length === 0 ? (
        <p className="muted">{t('locationCard.notesEmpty')}</p>
      ) : (
        <ul className="location-list" role="list">
          {notes.map((n, i) => (
            <li
              key={`${n.assignment_id}-${n.question_id ?? (n.note === null ? 'photos' : 'review')}`}
              className="location-note"
              {...(all && i === NOTES ? { ref: firstNew, tabIndex: -1 } : {})}
            >
              <p className="muted small">
                <Link to={`/admin/review/${n.assignment_id}?from=${from}`}>{meta(n)}</Link>
              </p>
              <p className="small strong">
                {n.question
                  ? `${n.section} · ${n.question}`
                  : t(n.note === null ? 'locationCard.reviewPhotos' : 'locationCard.review')}
              </p>
              {n.note && <p>{n.note}</p>}
              <ReportPhotos
                photos={n.photos}
                label={
                  n.question
                    ? t('locationCard.photos', { question: n.question })
                    : t('locationCard.reviewPhotos')
                }
              />
            </li>
          ))}
        </ul>
      )}
      {notes.length < details.notes.length && (
        <Button variant="ghost" onClick={() => setAll(true)}>
          {t('dashboard.showAll', { count: details.notes.length })}
        </Button>
      )}
    </section>
  )
}

function Reports({
  details,
  current,
}: {
  details: LocationDetails
  current: AnalyticsPeriod | undefined
}) {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  const from = encodeURIComponent(pathname + search)
  return (
    <section className="card dashboard-card" aria-labelledby="card-reports">
      <h2 id="card-reports">{t('locationCard.reports')}</h2>
      <p className="muted small">{t('locationCard.reportsLead')}</p>
      <ul className="location-list" role="list">
        {details.reports.map((r) => {
          const date = r.visited_at
            ? formatDate(r.visited_at)
            : formatPeriodYear(r.starts_on, r.ends_on)
          return (
            <li
              key={r.assignment_id}
              className={
                r.period_id === current?.id ? 'location-report is-current' : 'location-report'
              }
            >
              <Link to={`/admin/review/${r.assignment_id}?from=${from}`}>
                <span className="strong">{date}</span>
                <span className="muted small">
                  {formatPeriodYear(r.starts_on, r.ends_on)}
                  {r.waiter_name && ` · ${r.waiter_name}`}
                </span>
              </Link>
              <Badge tone={percentTone(r.percent, false)}>{formatPercent(r.percent)}</Badge>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Waiters({ details }: { details: LocationDetails }) {
  const { t } = useTranslation()
  if (details.waiters.length === 0) return null
  return (
    <section className="card dashboard-card" aria-labelledby="card-waiters">
      <h2 id="card-waiters">{t('locationCard.waiters')}</h2>
      <ul className="list dashboard-list">
        {details.waiters.map((w) => (
          <li key={w.name} className="dashboard-list-item">
            <span className="dashboard-list-text">{w.name}</span>
            <span className="small strong">
              {t('locationCard.waiterVisits', {
                count: w.visits,
                percent: formatPercent(w.percent),
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
