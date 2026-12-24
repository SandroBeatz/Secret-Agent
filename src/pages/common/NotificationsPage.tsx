import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { sectionHref } from '../../app/nav'
import type { PushRole } from '../../lib/pushRules'
import { Button } from '../../components/Button'
import { Icon } from '../../components/Icon'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { plain } from '../../i18n'
import { lastDay } from '../../lib/agentTasks'
import {
  bishkekDay,
  formatDayShort,
  formatMoney,
  formatMonth,
  formatPeriod,
  formatTime,
} from '../../lib/format'
import {
  contentKey,
  loadNotifications,
  markRead,
  notificationHref,
  placeOf,
  recentDay,
  type AppNotification,
  type NotificationsError,
} from '../../lib/notifications'
import { useShownRole } from '../../lib/auth'
import { loadMyProfile, type MyProfile } from '../../lib/profile'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import { percentOf } from '../../lib/review'
import { PushPrefs, PushPrefsSkeleton } from './PushPrefs'
import { usePushPrefs } from './usePushPrefs'

type Filter = 'all' | 'unread'

/** Колокольчик (#27): все события роли, непрочитанные отдельно, «Прочитать все». */
export function NotificationsPage({ role }: { role: PushRole }) {
  const { t } = useTranslation()
  const tr = plain(t)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const query = useQuery<AppNotification[], LoadError<NotificationsError>>({
    queryKey: queryKeys.notifications.list(),
    queryFn: () => unwrap(loadNotifications()),
  })
  const load = viewOf(query)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<NotificationsError | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const filter: Filter = searchParams.get('filter') === 'unread' ? 'unread' : 'all'

  const items = load.state === 'ready' ? load.data : []
  const unread = items.filter((n) => !n.read_at)
  const shown = filter === 'unread' ? unread : items

  async function readAll() {
    setBusy(true)
    setError(null)
    const problem = await markRead()
    setBusy(false)
    if (problem) return setError(problem)
    await queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all })
  }

  async function open(n: AppNotification) {
    // Не ждём ответа: переход важнее, а отметка дойдёт следом.
    if (!n.read_at) void markRead([n.id])
    void navigate(notificationHref(role, n))
  }

  function when(value: string): string {
    const recent = recentDay(value)
    if (recent) return t(`notifications.${recent}`, { time: formatTime(value) })
    return formatDayShort(bishkekDay(value))
  }

  function content(n: AppNotification) {
    const { key, count } = contentKey(n)
    const p = n.payload
    const values = {
      count,
      place: placeOf(p),
      agent: p.agentName ?? t('notifications.noAgent'),
      reason: p.reason || t('notifications.noReason'),
      comment: p.comment ?? '',
      // Дедлайн хранится как полночь после последнего дня: показываем сам последний день.
      deadline: p.deadline ? lastDay(p.deadline) : '—',
      period: p.startsOn && p.endsOn ? formatPeriod(p.startsOn, p.endsOn) : '',
      sum: p.amount === undefined ? '' : formatMoney(p.amount),
      month: p.month ? formatMonth(p.month) : '',
      score:
        p.scorePoints != null && p.scoreMax
          ? `${percentOf({ score_points: p.scorePoints, score_max: p.scoreMax })}%`
          : '',
    }
    return {
      title: tr(`notifications.kind.${key}.title`, values),
      text: tr(`notifications.kind.${key}.text`, values).replace(/ · $/, ''),
    }
  }

  const title = t('nav.notifications')
  const shownRole = useShownRole(role)

  return (
    <>
      <title>{`${title} · ${t('app.name')}`}</title>
      <header className="page-header">
        {/* На телефоне колокольчик открывается сверху, вкладки у него нет: нужен путь назад. */}
        {role !== 'agent' && (
          <Link className="round-link" to={sectionHref(role, '')} aria-label={t('nav.back')}>
            <Icon name="back" />
          </Link>
        )}
        <div className="page-title">
          <p className="muted">{t(`roles.${shownRole}`)}</p>
          <h1>{title}</h1>
        </div>
        {load.state === 'loading' && (
          <div className="page-actions" aria-hidden="true">
            <Skeleton shape="box" className="btn btn-md" width={150} />
          </div>
        )}
        {load.state === 'ready' && items.length > 0 && (
          <div className="page-actions">
            <Button
              variant="secondary"
              disabled={busy || unread.length === 0}
              onClick={() => void readAll()}
            >
              {t('notifications.readAll')}
            </Button>
          </div>
        )}
      </header>

      {error && (
        <p className="auth-notice auth-notice-error" role="alert">
          {t(error === 'network' ? 'notifications.errors.network' : 'notifications.errors.save')}
        </p>
      )}

      <div className={role === 'agent' ? 'notif-layout' : 'notif-layout notif-layout-aside'}>
        <section className="card stack-tight">
          {load.state === 'loading' && <NotificationsSkeleton />}
          {load.state === 'error' && (
            <ErrorState
              text={t(
                load.error === 'network'
                  ? 'notifications.errors.network'
                  : 'notifications.errors.load',
              )}
              onRetry={() => void query.refetch()}
            />
          )}
          {load.state === 'ready' && (
            <Tabs
              label={t('notifications.filterLabel')}
              items={[
                { id: 'all' as Filter, label: t('notifications.all') },
                {
                  id: 'unread' as Filter,
                  label:
                    unread.length > 0
                      ? t('notifications.unread', { count: unread.length })
                      : t('notifications.unreadNone'),
                },
              ]}
              value={filter}
              onChange={(f) => setSearchParams(f === 'all' ? {} : { filter: f }, { replace: true })}
            >
              {shown.length === 0 ? (
                <EmptyState
                  icon="bell"
                  title={t(
                    filter === 'unread' && items.length > 0
                      ? 'notifications.emptyUnread'
                      : 'notifications.empty',
                  )}
                  text={t(
                    filter === 'unread' && items.length > 0
                      ? 'notifications.emptyUnreadText'
                      : 'notifications.emptyText',
                  )}
                />
              ) : (
                <ul className="notif-list">
                  {shown.map((n) => {
                    const c = content(n)
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          className={n.read_at ? 'notif-item' : 'notif-item notif-unread'}
                          onClick={() => void open(n)}
                        >
                          <span className="notif-dot" aria-hidden="true" />
                          <span className="notif-body">
                            <strong>
                              {c.title}
                              {!n.read_at && (
                                <span className="visually-hidden">
                                  {` · ${t('notifications.unreadMark')}`}
                                </span>
                              )}
                            </strong>
                            {c.text && <span className="muted">{c.text}</span>}
                            <span className="faint">{when(n.created_at)}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Tabs>
          )}
        </section>
        {role !== 'agent' && <PushAside role={role} />}
      </div>
    </>
  )
}

/** Пока уведомления грузятся: вкладки и несколько строк списка. */
function NotificationsSkeleton() {
  return (
    <SkeletonRegion>
      <div className="tabs">
        <Skeleton shape="box" className="tab" width={52} />
        <Skeleton shape="box" className="tab" width={150} />
      </div>
      <div className="tab-panel">
        <ul className="notif-list">
          {['70%', '55%', '65%'].map((width, index) => (
            <li key={index}>
              <div className="notif-item">
                <span className="notif-dot" />
                <span className="notif-body">
                  <strong>
                    <Skeleton width={width} />
                  </strong>
                  <span className="muted">
                    <Skeleton width="80%" />
                  </span>
                  <span className="faint">
                    <Skeleton width={90} />
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </SkeletonRegion>
  )
}

/** Справа на компьютере: куда присылать пуши. На телефоне — в настройках. */
function PushAside({ role }: { role: PushRole }) {
  const { t } = useTranslation()
  const { data: profile } = useQuery({
    queryKey: queryKeys.profile.me(),
    queryFn: () => unwrap(loadMyProfile()),
  })

  return (
    <aside className="card stack-tight notif-aside wide-only">
      <h2>{t('notifications.where')}</h2>
      {profile ? (
        <AsidePrefs role={role} profile={profile} />
      ) : (
        <div className="skeleton-contents" aria-hidden="true">
          <PushPrefsSkeleton role={role} />
        </div>
      )}
      <p className="muted">{t('notifications.pushNote')}</p>
      <Link to={sectionHref(role, 'settings')}>{t('notifications.allSettings')}</Link>
    </aside>
  )
}

function AsidePrefs({ role, profile }: { role: PushRole; profile: MyProfile }) {
  const { t } = useTranslation()
  const { prefs, error, change } = usePushPrefs(profile.notify_prefs)
  return (
    <>
      <PushPrefs role={role} prefs={prefs} onChange={(next) => void change(next)} />
      {error && (
        <p className="field-error" role="alert">
          {plain(t)(`settings.errors.${error}`)}
        </p>
      )}
    </>
  )
}
