import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, type BadgeTone } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { formatMoney, formatPeriod } from '../../lib/format'
import {
  loadHistory,
  markPayouts,
  receivedTotal,
  visitAmount,
  type HistoryVisit,
  type PayoutsError,
} from '../../lib/payouts'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import { percentOf } from '../../lib/review'

type PayKey = 'review' | 'pending' | 'sent' | 'received'

const TONES: Record<PayKey, BadgeTone> = {
  review: 'neutral',
  pending: 'new',
  sent: 'sand',
  received: 'soft',
}

const payKey = (v: HistoryVisit): PayKey => v.payout_status ?? 'review'

/** История визитов и выплат агента (#26), подтверждение «Получил». */
export function HistoryPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery<HistoryVisit[], LoadError<PayoutsError>>({
    queryKey: queryKeys.payouts.history(),
    queryFn: () => unwrap(loadHistory()),
  })
  const load = viewOf(query)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  async function receive(visit: HistoryVisit) {
    if (!visit.payout_id) return
    setBusy(visit.payout_id)
    setError(null)
    setDone(false)
    const result = await markPayouts([visit.payout_id], 'receive')
    setBusy(null)
    if (result.error)
      return setError(
        t(result.error === 'network' ? 'history.errors.network' : 'history.errors.save'),
      )
    await queryClient.invalidateQueries({ queryKey: queryKeys.payouts.history() })
    setDone(true)
  }

  const visits = load.state === 'ready' ? load.data : []
  const sent = visits.filter((v) => v.payout_status === 'sent')

  return (
    <>
      <title>{`${t('nav.history')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <h1>{t('nav.history')}</h1>
        </div>
      </header>

      {load.state === 'loading' && <HistorySkeleton />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(load.error === 'network' ? 'history.errors.network' : 'history.errors.load')}
            onRetry={() => void query.refetch()}
          />
        </section>
      )}

      {load.state === 'ready' && visits.length === 0 && (
        <section className="card">
          <EmptyState icon="clock" title={t('history.empty')} text={t('history.emptyText')} />
        </section>
      )}

      {load.state === 'ready' && visits.length > 0 && (
        <div className="stack">
          <section className="history-cards" aria-label={t('history.summary')}>
            <div className="card history-card">
              <p className="muted">{t('history.visits')}</p>
              <p className="history-card-number">{visits.length}</p>
            </div>
            <div className="card history-card">
              <p className="muted">{t('history.received')}</p>
              <p className="history-card-number">{formatMoney(receivedTotal(visits))}</p>
            </div>
          </section>

          {error && (
            <p className="auth-notice auth-notice-error" role="alert">
              {error}
            </p>
          )}
          <p className={done ? 'auth-notice auth-notice-info' : 'visually-hidden'} role="status">
            {done ? t('history.confirmed') : ''}
          </p>

          {sent.map((v) => (
            <section
              key={v.id}
              className="card history-confirm"
              aria-labelledby={`confirm-${v.id}`}
            >
              <p id={`confirm-${v.id}`}>
                {t('history.sentNotice', {
                  place: `${v.brand_name} · ${v.address}`,
                  sum: formatMoney(v.payout_amount ?? 0),
                })}
              </p>
              <p className="muted">{t('history.confirmHint')}</p>
              <Button
                disabled={busy === v.payout_id}
                onClick={() => void receive(v)}
                aria-describedby={`confirm-${v.id}`}
              >
                {t('history.confirm')}
              </Button>
            </section>
          ))}

          <ul className="card history-list" aria-label={t('history.list')}>
            {visits.map((v) => {
              const key = payKey(v)
              const percent = percentOf(v)
              return (
                <li key={v.id} className="history-item">
                  <div className="history-item-main">
                    <strong>
                      {v.brand_name} · {v.address}
                    </strong>
                    <span className="muted">
                      {formatPeriod(v.period_starts_on, v.period_ends_on)} ·{' '}
                      {percent === null ? t('history.underReview') : `${percent}%`}
                    </span>
                  </div>
                  <div className="history-item-side">
                    <strong>{formatMoney(visitAmount(v))}</strong>
                    <Badge tone={TONES[key]}>{t(`history.status.${key}`)}</Badge>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </>
  )
}

/** Пока история грузится: две карточки итогов и список визитов. */
function HistorySkeleton() {
  return (
    <SkeletonRegion className="stack">
      <section className="history-cards">
        {[90, 110].map((width) => (
          <div key={width} className="card history-card">
            <p className="muted">
              <Skeleton width={width} />
            </p>
            <p className="history-card-number">
              <Skeleton width={70} />
            </p>
          </div>
        ))}
      </section>
      <ul className="card history-list">
        {['75%', '60%', '70%', '55%'].map((width, i) => (
          <li key={i} className="history-item">
            <div className="history-item-main" style={{ flex: 1 }}>
              <strong>
                <Skeleton width={width} />
              </strong>
              <span className="muted">
                <Skeleton width="50%" />
              </span>
            </div>
            <div className="history-item-side">
              <strong>
                <Skeleton width={70} />
              </strong>
              <Skeleton shape="box" className="badge" width={80} />
            </div>
          </li>
        ))}
      </ul>
    </SkeletonRegion>
  )
}
