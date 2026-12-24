import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useEffect } from 'react'
import { Icon } from '../components/Icon'
import { useAuth } from '../lib/auth'
import { useHistoryTrail } from '../lib/historyTrail'
import { useUnread } from '../lib/notifications'
import { initialsOf } from '../lib/profile'
import { startSync } from '../lib/offline'
import { syncPush } from '../lib/push'
import { useBlockEdgeSwipe } from './edgeSwipe'
import { PullToRefresh } from './PullToRefresh'
import { PHONE_QUERY, TOUCH_QUERY } from './pullRefresh'
import { UpdatePrompt } from './UpdatePrompt'
import {
  isSubpage,
  pullRefreshAllowed,
  SECTIONS,
  sectionHref,
  type Role,
  type Section,
} from './nav'

/** Каркас роли: боковое меню на широком экране, нижняя панель на телефоне. */
export function RoleLayout({ role }: { role: Role }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const sections = SECTIONS[role]
  // Агент: черновик уходит на сервер сам, как только появляется связь (#21).
  useEffect(() => {
    if (role === 'agent') startSync()
  }, [role])
  // Подписка на пуши этого устройства закрепляется за тем, кто вошёл (#28).
  useEffect(() => {
    void syncPush()
  }, [])
  const moreHref = sectionHref(role, 'more')
  // Раздел из списка «Ещё» своей кнопки в нижней панели не имеет, поэтому подсвечиваем «Ещё».
  const inMore =
    pathname === moreHref ||
    sections.some((s) => s.mobile === 'more' && pathname === sectionHref(role, s.path))

  const unread = useUnread()
  // На компьютере настройки открываются по аватару внизу бокового меню.
  const auth = useAuth()
  const initials = auth.status === 'signedIn' ? initialsOf(auth.account.fullName) : ''
  const bellLabel =
    unread > 0 ? t('notifications.bell', { count: unread }) : t('notifications.bellNone')
  const badge = unread > 0 && (
    <span className="nav-badge" aria-hidden="true">
      {unread > 99 ? '99+' : unread}
    </span>
  )
  const bell = sections.find((s) => s.mobile === 'bell')
  const bellHref = bell && sectionHref(role, bell.path)

  // Глубже раздела (карточка, отчёт, визит) нижней панели нет: назад ведёт кнопка экрана.
  const subpage = isSubpage(role, pathname)
  useBlockEdgeSwipe(!subpage)
  // Кнопка «Назад» подстраниц смотрит, что было шагом раньше (BackLink).
  useHistoryTrail()

  const inHome = role === 'admin' && pathname.startsWith('/admin/locations/')

  // Нижняя панель меняет раздел, а не добавляет шаг в историю: «свайп назад» на iOS не уводит
  // на прошлую вкладку. На подстраницах история обычная.
  const link = (section: Section, place: 'sidebar' | 'sidebarBottom' | 'tabbar') => {
    const isBell = section.key === 'notifications'
    const label = isBell ? bellLabel : t(`nav.${section.key}`)
    return (
      <NavLink
        key={section.key}
        to={sectionHref(role, section.path)}
        replace={place === 'tabbar'}
        // Карточка локации открывается из аналитики: подсвечиваем «Аналитику», а не справочник.
        end={section.path === '' ? !inHome : section.path === 'locations' && inHome}
        className="nav-link"
        aria-label={label}
        title={label}
      >
        {place === 'sidebarBottom' && section.key === 'settings' && initials ? (
          <span className="avatar nav-avatar" aria-hidden="true">
            {initials}
          </span>
        ) : (
          <Icon name={section.icon} />
        )}
        {isBell && badge}
      </NavLink>
    )
  }

  return (
    <div
      className="shell"
      data-role={role}
      data-bell={bellHref ? '' : undefined}
      data-subpage={subpage ? '' : undefined}
    >
      <PullToRefresh
        enabled={pullRefreshAllowed(role, pathname)}
        media={role === 'agent' ? TOUCH_QUERY : PHONE_QUERY}
      />
      {role !== 'agent' && (
        <nav className="sidebar" aria-label={t('nav.main')}>
          <Link
            className="logo"
            to={sectionHref(role, '')}
            aria-label={t('nav.home')}
            title={t('nav.home')}
          >
            <img src="/navat-mark.svg" alt="" width={40} height={40} />
          </Link>
          {sections.filter((s) => !s.desktopBottom).map((s) => link(s, 'sidebar'))}
          <div className="sidebar-bottom">
            {sections.filter((s) => s.desktopBottom).map((s) => link(s, 'sidebarBottom'))}
          </div>
        </nav>
      )}
      <main className="content">
        {/* На телефоне у админа и куратора колокольчик живёт в правом верхнем углу. */}
        {bellHref && pathname !== bellHref && (
          <Link
            className="round-link mobile-bell"
            to={bellHref}
            replace={!subpage}
            aria-label={bellLabel}
            title={bellLabel}
          >
            <Icon name="bell" />
            {badge}
          </Link>
        )}
        {/* Другой пользователь (вход в другой вкладке): экраны роли заново, без чужих данных
            и чужого состояния на экране. */}
        <Outlet key={auth.status === 'signedIn' ? auth.account.id : ''} />
        <UpdatePrompt />
      </main>
      {!subpage && (
        <>
          {/* Контент, уходящий под панель, плавно тает. Нажатий не перехватывает. */}
          <div className="tabbar-fade" aria-hidden="true" />
          <nav className="tabbar" aria-label={t('nav.main')}>
            {sections.filter((s) => s.mobile === 'tab').map((s) => link(s, 'tabbar'))}
            {sections.some((s) => s.mobile === 'more') && (
              <Link
                to={moreHref}
                replace
                className={inMore ? 'nav-link active' : 'nav-link'}
                aria-current={pathname === moreHref ? 'page' : inMore ? 'true' : undefined}
                aria-label={t('nav.more')}
                title={t('nav.more')}
              >
                <Icon name="more" />
              </Link>
            )}
          </nav>
        </>
      )}
    </div>
  )
}
