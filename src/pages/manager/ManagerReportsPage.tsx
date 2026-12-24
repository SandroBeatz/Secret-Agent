import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { formatMonth, formatMonthName, formatPercent } from '../../lib/format'
import { loadManagerReports, type ManagerError, type ManagerVenue } from '../../lib/manager'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'

/** Управляющий (#41): отправленные отчёты своих заведений и балл по месяцам. */
export function ManagerReportsPage() {
  const { t } = useTranslation()
  const query = useQuery<ManagerVenue[], LoadError<ManagerError>>({
    queryKey: queryKeys.manager.reports(),
    queryFn: () => unwrap(loadManagerReports()),
  })
  const load = viewOf(query)

  return (
    <>
      <title>{`${t('manager.title')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">{t('manager.eyebrow')}</p>
          <h1>{t('manager.title')}</h1>
        </div>
      </header>
      {load.state === 'loading' && (
        <SkeletonRegion>
          <section className="card stack-tight manager-venue">
            <div className="dashboard-card-head">
              <h2>
                <Skeleton width={240} />
              </h2>
              <span className="muted small">
                <Skeleton width={150} />
              </span>
            </div>
            <ul className="dashboard-bars dashboard-trend">
              {[70, 85].map((height) => (
                <li key={height} className="dashboard-bar">
                  <span className="dashboard-bar-value">
                    <Skeleton width={32} />
                  </span>
                  <span className="dashboard-bar-track">
                    <Skeleton
                      shape="block"
                      className="dashboard-bar-fill"
                      style={{ height: `${height}%` }}
                    />
                  </span>
                  <span className="muted small">
                    <Skeleton width={50} />
                  </span>
                </li>
              ))}
            </ul>
            <ul className="manager-reports">
              {[0, 1].map((index) => (
                <li key={index}>
                  <span className="manager-report-link">
                    <Skeleton width={110} />
                    <Skeleton width={36} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </SkeletonRegion>
      )}
      {load.state === 'error' && (
        <ErrorState text={t(`manager.errors.${load.error}`)} onRetry={() => void query.refetch()} />
      )}
      {load.state === 'ready' && load.data.length === 0 && (
        <EmptyState icon="file" title={t('manager.emptyTitle')} text={t('manager.emptyText')} />
      )}
      {load.state === 'ready' &&
        load.data.map((venue) => <VenueCard key={venue.location_id} venue={venue} />)}
    </>
  )
}

function VenueCard({ venue }: { venue: ManagerVenue }) {
  const { t } = useTranslation()
  const titleId = `venue-${venue.location_id}`
  const withPercent = venue.reports.filter((r) => r.percent !== null)
  const latest = venue.reports.at(-1)
  return (
    <section className="card stack-tight manager-venue" aria-labelledby={titleId}>
      <div className="dashboard-card-head">
        <h2 id={titleId}>
          {venue.brand_name} · {venue.address}
        </h2>
        {latest && (
          <span className="muted small">
            {t('manager.latest', {
              month: formatMonth(latest.month),
              percent: formatPercent(latest.percent),
            })}
          </span>
        )}
      </div>
      {/* Одна точка ничего не говорит о динамике. */}
      {withPercent.length >= 2 && (
        <ul className="dashboard-bars dashboard-trend" role="list" aria-label={t('manager.trend')}>
          {venue.reports.map((r, index) => (
            <li
              key={r.id}
              className="dashboard-bar"
              aria-label={t('manager.trendPoint', {
                month: formatMonth(r.month),
                percent: formatPercent(r.percent),
              })}
            >
              <span
                className={
                  index === venue.reports.length - 1
                    ? 'dashboard-bar-value strong-badge'
                    : 'dashboard-bar-value'
                }
                aria-hidden="true"
              >
                {formatPercent(r.percent)}
              </span>
              {/* Высота — от дорожки, а не от всего столбика: иначе подписи съедают шкалу. */}
              <span className="dashboard-bar-track" aria-hidden="true">
                <span
                  className={
                    index === venue.reports.length - 1
                      ? 'dashboard-bar-fill is-best'
                      : 'dashboard-bar-fill'
                  }
                  style={{ height: `${Math.max(4, r.percent ?? 0)}%` }}
                />
              </span>
              <span
                className={index === venue.reports.length - 1 ? 'small strong' : 'muted small'}
                aria-hidden="true"
              >
                {formatMonthName(r.month)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ul className="manager-reports" role="list">
        {[...venue.reports].reverse().map((r) => (
          <li key={r.id}>
            <Link className="manager-report-link" to={`/manager/reports/${r.id}`}>
              <span>{formatMonth(r.month)}</span>
              <strong>{formatPercent(r.percent)}</strong>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
