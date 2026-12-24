import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { ErrorState, LoadingState } from '../../components/States'
import { formatMonth } from '../../lib/format'
import { loadManagerReport, type ManagerError } from '../../lib/manager'
import type { VenueReport } from '../../lib/venueReports'
import { useVenuePdf } from '../admin/useVenuePdf'
import { VenuePreview } from '../admin/VenuePreview'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: ManagerError }
  | { state: 'ready'; report: VenueReport }

/** Отчёт заведения для управляющего (#41): каким ушёл, с PDF. Без имени агента. */
export function ManagerReportPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const report = load.state === 'ready' ? load.report : null
  const pdf = useVenuePdf(report, setNotice)

  const reload = useCallback(async () => {
    setLoad({ state: 'loading' })
    const r = await loadManagerReport(id)
    setLoad(r.error ? { state: 'error', error: r.error } : { state: 'ready', report: r.data })
  }, [id])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- загрузка при открытии экрана
    void reload()
  }, [reload])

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
          onRetry={load.error === 'not_found' ? undefined : () => void reload()}
        />
      </>
    )
  }
  const r = load.report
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
        {pdf.buttons}
      </header>
      {notice && (
        <p
          className={`auth-notice${notice.error ? ' auth-notice-error' : ''}`}
          role={notice.error ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      )}
      <VenuePreview report={r} />
    </>
  )
}
