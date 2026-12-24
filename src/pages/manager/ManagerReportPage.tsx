import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { ErrorState, LoadingState } from '../../components/States'
import { formatMonth } from '../../lib/format'
import { loadManagerReport, type ManagerError } from '../../lib/manager'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import type { VenueReport } from '../../lib/venueReports'
import { useVenuePdf } from '../admin/useVenuePdf'
import { VenuePreview } from '../admin/VenuePreview'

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

  const back = (
    <Link className="review-back" to="/manager">
      <Icon name="back" size={16} />
      {t('manager.back')}
    </Link>
  )
  if (load.state === 'loading') return <LoadingState />
  if (load.state === 'error') {
    return (
      <>
        {back}
        <ErrorState
          text={t(`manager.errors.${load.error}`)}
          onRetry={load.error === 'not_found' ? undefined : () => void query.refetch()}
        />
      </>
    )
  }
  const r = load.data
  return (
    <>
      <title>{`${r.location.brand_name} · ${r.location.address} · ${t('app.name')}`}</title>
      {back}
      <header className="page-header">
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
