import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useEffect } from 'react'
import { Icon } from '../components/Icon'
import { startSync } from '../lib/offline'
import { UpdatePrompt } from './UpdatePrompt'
import { SECTIONS, sectionHref, type Role, type Section } from './nav'

/** Каркас роли: боковое меню на широком экране, нижняя панель на телефоне. */
export function RoleLayout({ role }: { role: Role }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const sections = SECTIONS[role]
  // Агент: черновик уходит на сервер сам, как только появляется связь (#21).
  useEffect(() => {
    if (role === 'agent') startSync()
  }, [role])
  const moreHref = sectionHref(role, 'more')
  // Раздел из списка «Ещё» своей кнопки в нижней панели не имеет, поэтому подсвечиваем «Ещё».
  const inMore =
    pathname === moreHref ||
    sections.some((s) => s.mobile === 'more' && pathname === sectionHref(role, s.path))

  const link = (section: Section) => (
    <NavLink
      key={section.key}
      to={sectionHref(role, section.path)}
      end={section.path === ''}
      className="nav-link"
      aria-label={t(`nav.${section.key}`)}
      title={t(`nav.${section.key}`)}
    >
      <Icon name={section.icon} />
    </NavLink>
  )

  return (
    <div className="shell" data-role={role}>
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
          {sections.filter((s) => !s.desktopBottom).map(link)}
          <div className="sidebar-bottom">{sections.filter((s) => s.desktopBottom).map(link)}</div>
        </nav>
      )}
      <main className="content">
        <Outlet />
        <UpdatePrompt />
      </main>
      <nav className="tabbar" aria-label={t('nav.main')}>
        {sections.filter((s) => s.mobile === 'tab').map(link)}
        {sections.some((s) => s.mobile === 'more') && (
          <Link
            to={moreHref}
            className={inMore ? 'nav-link active' : 'nav-link'}
            aria-current={pathname === moreHref ? 'page' : inMore ? 'true' : undefined}
            aria-label={t('nav.more')}
            title={t('nav.more')}
          >
            <Icon name="more" />
          </Link>
        )}
      </nav>
    </div>
  )
}
