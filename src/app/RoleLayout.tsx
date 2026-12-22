import { useTranslation } from 'react-i18next'
import { NavLink, Outlet } from 'react-router'
import { Icon } from '../components/Icon'
import { SECTIONS, sectionHref, type Role, type Section } from './nav'

/** Каркас роли: боковое меню на широком экране, нижняя панель на телефоне. */
export function RoleLayout({ role }: { role: Role }) {
  const { t } = useTranslation()
  const sections = SECTIONS[role]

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
          <img src="/navat-mark.svg" alt={t('app.brand')} width={40} height={40} />
          {sections.filter((s) => !s.desktopBottom).map(link)}
          <div className="sidebar-bottom">{sections.filter((s) => s.desktopBottom).map(link)}</div>
        </nav>
      )}
      <main className="content">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label={t('nav.main')}>
        {sections.filter((s) => s.mobile === 'tab').map(link)}
        {sections.some((s) => s.mobile === 'more') && (
          <NavLink
            to={sectionHref(role, 'more')}
            className="nav-link"
            aria-label={t('nav.more')}
            title={t('nav.more')}
          >
            <Icon name="more" />
          </NavLink>
        )}
      </nav>
    </div>
  )
}
