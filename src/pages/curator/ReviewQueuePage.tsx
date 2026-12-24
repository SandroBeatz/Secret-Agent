import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { Badge, type BadgeTone } from '../../components/Badge'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { plain } from '../../i18n'
import { formatDateTime, formatNumber } from '../../lib/format'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  loadQueue,
  overLimit,
  percentOf,
  adminGroup,
  queueGroup,
  resubmitted,
  type QueueItem,
  type ReviewError,
  type ReviewRole,
} from '../../lib/review'

type Group = 'waiting' | 'admin' | 'returned' | 'approved'

const GROUPS: Record<ReviewRole, Group[]> = {
  curator: ['waiting', 'admin', 'returned'],
  admin: ['waiting', 'approved', 'returned'],
}

/** Вкладка отчёта: у куратора по статусу, у админа — свои три (#25). */
const groupOf = (role: ReviewRole, item: QueueItem): Group | null =>
  role === 'admin' ? adminGroup(item) : queueGroup(item.status)

type StatusKey =
  'admin' | 'returned' | 'fixed' | 'new' | 'adminReturned' | 'toCurator' | 'atAdmin' | 'approved'

function statusOf(role: ReviewRole, item: QueueItem): { tone: BadgeTone; key: StatusKey } {
  if (role === 'admin') {
    if (item.status === 'approved') return { tone: 'soft', key: 'approved' }
    if (item.status === 'curator_review') return { tone: 'sand', key: 'toCurator' }
    return { tone: 'new', key: 'atAdmin' }
  }
  if (item.status === 'admin_review') return { tone: 'soft', key: 'admin' }
  if (item.status === 'returned') return { tone: 'sand', key: 'returned' }
  if (item.admin_returned) return { tone: 'sand', key: 'adminReturned' }
  return resubmitted(item) ? { tone: 'sand', key: 'fixed' } : { tone: 'new', key: 'new' }
}

/**
 * Очередь проверки: куратора (#24) — ждут проверки, переданы админу, возвращены агенту;
 * админа (#25) — одобренные кураторами, принятые, возвращённые куратору.
 */
export function ReviewQueuePage({ role = 'curator' }: { role?: ReviewRole }) {
  const groups = GROUPS[role]
  const { t } = useTranslation()
  const query = useQuery<QueueItem[], LoadError<ReviewError>>({
    queryKey: queryKeys.review.queue(role),
    queryFn: () => unwrap(loadQueue()),
  })
  const load = viewOf(query)
  // Вкладка в адресе: «назад» из отчёта и обновление страницы возвращают на неё.
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab')
  const group: Group = groups.includes(tab as Group) ? (tab as Group) : 'waiting'
  const setGroup = (g: Group) =>
    setSearchParams(g === 'waiting' ? {} : { tab: g }, { replace: true })

  const items = load.state === 'ready' ? load.data : []
  const count = (g: Group) => items.filter((i) => groupOf(role, i) === g).length
  const waiting = items.filter((i) => groupOf(role, i) === 'waiting')
  const fixed = waiting.filter(resubmitted).length
  const fromAdmin = waiting.filter((i) => i.admin_returned).length
  // Админу: сколько ещё у кураторов, не дошло до него.
  const curatorItems = items.filter((i) => i.status === 'curator_review' && !i.admin_returned)
  const atCurators = curatorItems.length
  const byCurator = [
    ...curatorItems
      .reduce(
        (m, i) => m.set(i.curator_name ?? '—', (m.get(i.curator_name ?? '—') ?? 0) + 1),
        new Map<string, number>(),
      )
      .entries(),
  ]
  const shown = items.filter((i) => groupOf(role, i) === group)
  // Админ проверяет по очереди: раньше одобренные — выше.
  if (role === 'admin' && group === 'waiting')
    shown.sort((a, b) => (a.curator_approved_at ?? '').localeCompare(b.curator_approved_at ?? ''))
  const q = role === 'admin' ? 'adminQueue' : 'reviewQueue'

  return (
    <>
      <title>{`${t('nav.review')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">{t(`${q}.eyebrow`)}</p>
          <h1>{t('nav.review')}</h1>
        </div>
      </header>

      {load.state === 'loading' && <QueueSkeleton role={role} />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(
              load.error === 'network' ? 'reviewQueue.errors.network' : 'reviewQueue.errors.load',
            )}
            onRetry={() => void query.refetch()}
          />
        </section>
      )}
      {load.state === 'ready' && (
        <>
          <section className="card review-summary" aria-label={t('reviewQueue.waiting')}>
            <p className="muted">{t('reviewQueue.waiting')}</p>
            <p className="review-summary-number">{waiting.length}</p>
            {role === 'admin' && atCurators > 0 && (
              <p className="muted">
                {t('adminQueue.atCurators', { count: atCurators })}
                {byCurator.length > 0 &&
                  `: ${byCurator.map(([name, count]) => t('adminQueue.byCurator', { name, count })).join(', ')}`}
              </p>
            )}
            {role === 'curator' && fixed > 0 && (
              <p className="muted">{t('reviewQueue.fixed', { count: fixed })}</p>
            )}
            {role === 'curator' && fromAdmin > 0 && (
              <p className="muted">{t('reviewQueue.fromAdmin', { count: fromAdmin })}</p>
            )}
          </section>

          <section className="card stack-tight">
            <Tabs
              label={t('reviewQueue.tabsLabel')}
              items={groups.map((g) => ({
                id: g,
                label: plain(t)(`${q}.tabs.${g}`, { count: count(g) }),
              }))}
              value={group}
              onChange={setGroup}
            >
              {shown.length === 0 ? (
                <EmptyState
                  icon="check"
                  title={plain(t)(`${q}.empty.${group}`)}
                  text={plain(t)(`${q}.empty.${group}Text`)}
                />
              ) : (
                <QueueTable items={shown} group={group} role={role} />
              )}
            </Tabs>
            {shown.length > 0 && group === 'waiting' && <p className="muted">{t(`${q}.hint`)}</p>}
          </section>
        </>
      )}
    </>
  )
}

function QueueTable({
  items,
  group,
  role,
}: {
  items: QueueItem[]
  group: Group
  role: ReviewRole
}) {
  const { t } = useTranslation()
  const admin = role === 'admin'
  return (
    <div className="table-wrap" role="region" aria-label={t('reviewQueue.tabsLabel')} tabIndex={0}>
      <table className="table table-fixed review-table">
        <caption className="visually-hidden">{t('reviewQueue.tabsLabel')}</caption>
        <QueueHead admin={admin} />
        <tbody>
          {items.map((item) => {
            const percent = percentOf(item)
            const status = statusOf(role, item)
            const when = admin ? item.curator_approved_at : item.submitted_at
            return (
              <tr key={item.id}>
                <th scope="row">
                  <Link
                    className="review-link"
                    to={`/${role}/review/${item.id}${group === 'waiting' ? '' : `?tab=${group}`}`}
                  >
                    {item.brand_name} · {item.address}
                  </Link>
                  <span className="muted review-row-sub">
                    {admin && overLimit(item) && (
                      <>
                        <Badge tone="danger">{t('reviewQueue.overLimit')}</Badge>{' '}
                      </>
                    )}
                    {[
                      item.agent_name,
                      admin && item.curator_name
                        ? t('adminQueue.approvedBy', { name: item.curator_name })
                        : null,
                      when && formatDateTime(when),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </th>
                <td className="wide-only">{item.agent_name ?? '—'}</td>
                {admin && <td className="wide-only">{item.curator_name ?? '—'}</td>}
                <td className="wide-only review-date">{when ? formatDateTime(when) : '—'}</td>
                <td className="num">{percent === null ? '—' : `${percent}%`}</td>
                <td className="num wide-only">
                  {item.receipt_amount === null ? '—' : formatNumber(item.receipt_amount)}
                </td>
                <td className={admin ? 'review-status-col' : undefined}>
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

function QueueHead({ admin }: { admin: boolean }) {
  const { t } = useTranslation()
  return (
    <thead>
      <tr>
        <th scope="col">{t('reviewQueue.col.location')}</th>
        <th scope="col" className="wide-only">
          {t('reviewQueue.col.agent')}
        </th>
        {admin && (
          <th scope="col" className="wide-only">
            {t('reviewQueue.col.curator')}
          </th>
        )}
        <th scope="col" className="wide-only col-wide">
          {t(admin ? 'reviewQueue.col.approved' : 'reviewQueue.col.submitted')}
        </th>
        <th scope="col" className="num col-num">
          {t('reviewQueue.col.score')}
        </th>
        <th scope="col" className="num wide-only col-num">
          {t('reviewQueue.col.receipt')}
        </th>
        <th scope="col" className={admin ? 'review-status-col col-xwide' : 'col-xwide'}>
          {t('reviewQueue.col.status')}
        </th>
      </tr>
    </thead>
  )
}

/** Очередь без данных: итог, вкладки и таблица с настоящими заголовками колонок. */
function QueueSkeleton({ role }: { role: ReviewRole }) {
  const { t } = useTranslation()
  const admin = role === 'admin'
  return (
    <SkeletonRegion>
      <section className="card review-summary">
        <p className="muted">{t('reviewQueue.waiting')}</p>
        <p className="review-summary-number">
          <Skeleton width={28} />
        </p>
      </section>
      <section className="card stack-tight">
        <div className="tabs">
          {GROUPS[role].map((g) => (
            <Skeleton key={g} shape="box" className="tab" width={120} />
          ))}
        </div>
        <div className="tab-panel">
          <div className="table-wrap">
            <table className="table table-fixed review-table">
              <QueueHead admin={admin} />
              <tbody>
                {['70%', '55%', '65%'].map((width, index) => (
                  <tr key={index}>
                    <th scope="row">
                      <span className="review-link">
                        <Skeleton width={width} />
                      </span>
                      <span className="muted review-row-sub">
                        <Skeleton width="60%" />
                      </span>
                    </th>
                    <td className="wide-only">
                      <Skeleton width={90} />
                    </td>
                    {admin && (
                      <td className="wide-only">
                        <Skeleton width={90} />
                      </td>
                    )}
                    <td className="wide-only review-date">
                      <Skeleton width={100} />
                    </td>
                    <td className="num">
                      <Skeleton width={32} />
                    </td>
                    <td className="num wide-only">
                      <Skeleton width={48} />
                    </td>
                    <td className={admin ? 'review-status-col' : undefined}>
                      <Skeleton shape="box" className="badge" width={90} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="muted">
          <Skeleton width="55%" />
        </p>
      </section>
    </SkeletonRegion>
  )
}
