import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { BackLink } from '../../components/BackLink'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { ErrorState } from '../../components/States'
import { formatMonth } from '../../lib/format'
import { loadManagerReport, type ManagerError } from '../../lib/manager'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import type { VenueReport } from '../../lib/venueReports'
import { useVenuePdf } from '../admin/useVenuePdf'
import { VenuePreview, VenuePreviewSkeleton } from '../admin/VenuePreview'

/** Отчёт заведения для управляющего (#41): каким ушёл, с PDF. Без имени агента. */
export function ManagerReportPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const pdf = useVenuePdf(setNotice, id)

  const query = useQuery<VenueReport, LoadError<ManagerError>>({
    queryKey: queryKeys.manager.report(id),
    queryFn: () => unwrap(loadManagerReport(id)),
  })
  const load = viewOf(query)

  const back = <BackLink to="/manager" label={t('manager.back')} />
  if (load.state === 'loading') {
    return (
      <>
        <title>{`${t('venueReport.title')} · ${t('app.name')}`}</title>
        <header className="page-header">
          {back}
          <div className="page-title">
            <p className="muted">
              <Skeleton width={140} />
            </p>
            <h1>
              <span className="visually-hidden">{t('venueReport.title')}</span>
              <Skeleton width="55%" />
            </h1>
          </div>
          <div className="page-actions" aria-hidden="true">
            <div className="venue-actions">
              <Skeleton shape="box" className="btn btn-md" width={150} />
              <Skeleton shape="box" className="btn btn-md" width={130} />
            </div>
          </div>
        </header>
        <SkeletonRegion>
          <VenuePreviewSkeleton />
        </SkeletonRegion>
      </>
    )
  }
  if (load.state === 'error') {
    return (
      <>
        <title>{`${t('venueReport.title')} · ${t('app.name')}`}</title>
        <header className="page-header">
          {back}
          <div className="page-title">
            <h1>{t('venueReport.title')}</h1>
          </div>
        </header>
        <section className="card">
          <ErrorState
            text={t(`manager.errors.${load.error === 'server' ? 'serverOne' : load.error}`)}
            onRetry={load.error === 'not_found' ? undefined : () => void query.refetch()}
          />
        </section>
      </>
    )
  }
  const r = load.data
  return (
    <>
      <title>{`${r.location.brand_name} · ${r.location.address} · ${t('app.name')}`}</title>
      <header className="page-header">
        {back}
        <div className="page-title">
          <p className="muted">{t('manager.reportEyebrow', { month: formatMonth(r.month) })}</p>
          <h1>
            {r.location.brand_name} · {r.location.address}
          </h1>
        </div>
        <div className="page-actions">{pdf.buttons(r)}</div>
      </header>
      {notice && (
        <p
          className={`auth-notice${notice.error ? ' auth-notice-error' : ''}`}
          role={notice.error ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      )}
      <VenuePreview report={r} managerReport={id} />
    </>
  )
}
