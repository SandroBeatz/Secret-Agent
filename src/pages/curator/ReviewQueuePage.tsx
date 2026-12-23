import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { Badge, type BadgeTone } from '../../components/Badge'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { formatDateTime, formatNumber } from '../../lib/format'
import {
  loadQueue,
  overLimit,
  percentOf,
  queueGroup,
  resubmitted,
  type QueueGroup,
  type QueueItem,
  type ReviewError,
} from '../../lib/review'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: ReviewError }
  | { state: 'ready'; items: QueueItem[] }

const GROUPS: QueueGroup[] = ['waiting', 'admin', 'returned']

function statusOf(item: QueueItem): {
  tone: BadgeTone
  key: 'admin' | 'returned' | 'fixed' | 'new'
} {
  if (item.status === 'admin_review') return { tone: 'soft', key: 'admin' }
  if (item.status === 'returned') return { tone: 'sand', key: 'returned' }
  return resubmitted(item) ? { tone: 'sand', key: 'fixed' } : { tone: 'new', key: 'new' }
}

/** Очередь проверки куратора (#24): ждут проверки, переданы админу, возвращены. */
export function ReviewQueuePage() {
  const { t } = useTranslation()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  // Вкладка в адресе: «назад» из отчёта и обновление страницы возвращают на неё.
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab')
  const group: QueueGroup = GROUPS.includes(tab as QueueGroup) ? (tab as QueueGroup) : 'waiting'
  const setGroup = (g: QueueGroup) =>
    setSearchParams(g === 'waiting' ? {} : { tab: g }, { replace: true })

  const reload = useCallback(async () => {
    setLoad({ state: 'loading' })
    const result = await loadQueue()
    setLoad(
      result.error
        ? { state: 'error', error: result.error }
        : { state: 'ready', items: result.data },
    )
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  const items = load.state === 'ready' ? load.items : []
  const count = (g: QueueGroup) => items.filter((i) => queueGroup(i.status) === g).length
  const waiting = items.filter((i) => queueGroup(i.status) === 'waiting')
  const fixed = waiting.filter(resubmitted).length
  const shown = items.filter((i) => queueGroup(i.status) === group)

  return (
    <>
      <title>{`${t('nav.review')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">{t('reviewQueue.eyebrow')}</p>
          <h1>{t('nav.review')}</h1>
        </div>
      </header>

      {load.state === 'loading' && <LoadingState />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(
              load.error === 'network' ? 'reviewQueue.errors.network' : 'reviewQueue.errors.load',
            )}
            onRetry={() => void reload()}
          />
        </section>
      )}
      {load.state === 'ready' && (
        <>
          <section className="card review-summary" aria-label={t('reviewQueue.waiting')}>
            <p className="muted">{t('reviewQueue.waiting')}</p>
            <p className="review-summary-number">{waiting.length}</p>
            {fixed > 0 && <p className="muted">{t('reviewQueue.fixed', { count: fixed })}</p>}
          </section>

          <section className="card stack-tight">
            <Tabs
              label={t('reviewQueue.tabsLabel')}
              items={GROUPS.map((g) => ({
                id: g,
                label: t(`reviewQueue.tabs.${g}`, { count: count(g) }),
              }))}
              value={group}
              onChange={setGroup}
            >
              {shown.length === 0 ? (
                <EmptyState
                  icon="check"
                  title={t(`reviewQueue.empty.${group}`)}
                  text={t(`reviewQueue.empty.${group}Text`)}
                />
              ) : (
                <QueueTable items={shown} group={group} />
              )}
            </Tabs>
            {shown.length > 0 && group === 'waiting' && (
              <p className="muted">{t('reviewQueue.hint')}</p>
            )}
          </section>
        </>
      )}
    </>
  )
}

function QueueTable({ items, group }: { items: QueueItem[]; group: QueueGroup }) {
  const { t } = useTranslation()
  return (
    <div className="table-wrap" role="region" aria-label={t('reviewQueue.tabsLabel')} tabIndex={0}>
      <table className="table review-table">
        <caption className="visually-hidden">{t('reviewQueue.tabsLabel')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('reviewQueue.col.location')}</th>
            <th scope="col" className="wide-only">
              {t('reviewQueue.col.agent')}
            </th>
            <th scope="col" className="wide-only">
              {t('reviewQueue.col.submitted')}
            </th>
            <th scope="col" className="num">
              {t('reviewQueue.col.score')}
            </th>
            <th scope="col" className="num wide-only">
              {t('reviewQueue.col.receipt')}
            </th>
            <th scope="col">{t('reviewQueue.col.status')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const percent = percentOf(item)
            const status = statusOf(item)
            return (
              <tr key={item.id}>
                <th scope="row">
                  <Link
                    className="review-link"
                    to={`/curator/review/${item.id}${group === 'waiting' ? '' : `?tab=${group}`}`}
                  >
                    {item.brand_name} · {item.address}
                  </Link>
                  <span className="muted review-row-sub">
                    {[item.agent_name, item.submitted_at && formatDateTime(item.submitted_at)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </th>
                <td className="wide-only">{item.agent_name ?? '—'}</td>
                <td className="wide-only">
                  {item.submitted_at ? formatDateTime(item.submitted_at) : '—'}
                </td>
                <td className="num">{percent === null ? '—' : `${percent}%`}</td>
                <td className="num wide-only">
                  {item.receipt_amount === null ? '—' : formatNumber(item.receipt_amount)}
                </td>
                <td>
                  <span className="review-badges">
                    <Badge tone={status.tone}>{t(`reviewQueue.status.${status.key}`)}</Badge>
                    {overLimit(item) && <Badge tone="danger">{t('reviewQueue.overLimit')}</Badge>}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
