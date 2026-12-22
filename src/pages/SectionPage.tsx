import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SECTIONS, sectionHref, type Role, type Section } from '../app/nav'
import { Icon } from '../components/Icon'
import { Button } from '../components/Button'
import { ThemeSwitch } from '../components/ThemeSwitch'
import { signOut } from '../lib/auth'

/** Заглушка раздела. Настоящие экраны заменяют её по одному в router.tsx. */
export function SectionPage({ role, section }: { role: Role; section: Section }) {
  const { t } = useTranslation()
  const bell = section.path === '' && SECTIONS[role].find((s) => s.mobile === 'bell')
  const parent = { tab: null, more: 'more', bell: '' }[section.mobile]
  const title = t(`nav.${section.key}`)

  return (
    <>
      <title>{`${title} · ${t('app.name')}`}</title>
      <header className="page-header">
        {parent !== null && (
          <Link className="round-link" to={sectionHref(role, parent)} aria-label={t('nav.back')}>
            <Icon name="back" />
          </Link>
        )}
        <div className="page-title">
          <p className="muted">{t(`roles.${role}`)}</p>
          <h1>{title}</h1>
        </div>
        {bell && (
          <Link
            className="round-link"
            to={sectionHref(role, bell.path)}
            aria-label={t(`nav.${bell.key}`)}
          >
            <Icon name={bell.icon} />
          </Link>
        )}
      </header>
      <section className="card">
        <h2>{t('placeholder.title')}</h2>
        <p className="muted">{t('placeholder.text')}</p>
      </section>
      {/* Пока экрана настроек нет (#29), выбор темы и выход живут здесь. */}
      {(section.key === 'settings' || section.key === 'profile') && (
        <section className="card">
          <ThemeSwitch />
          <Button variant="danger" className="align-start" onClick={() => void signOut()}>
            {t('auth.signOut')}
          </Button>
        </section>
      )}
    </>
  )
}
