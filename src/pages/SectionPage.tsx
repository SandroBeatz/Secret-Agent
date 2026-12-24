import { useTranslation } from 'react-i18next'
import { sectionHref, type Role, type Section } from '../app/nav'
import { BackLink } from '../components/BackLink'

/** Заглушка раздела. Настоящие экраны заменяют её по одному в router.tsx. */
export function SectionPage({ role, section }: { role: Role; section: Section }) {
  const { t } = useTranslation()
  const parent = { tab: null, more: 'more', bell: '' }[section.mobile]
  const title = t(`nav.${section.key}`)

  return (
    <>
      <title>{`${title} · ${t('app.name')}`}</title>
      <header className="page-header">
        {parent !== null && (
          <BackLink
            to={sectionHref(role, parent)}
            label={t(parent ? 'nav.toMore' : 'nav.home')}
            mobileOnly
          />
        )}
        <div className="page-title">
          <p className="muted">{t(`roles.${role}`)}</p>
          <h1>{title}</h1>
        </div>
      </header>
      <section className="card">
        <h2>{t('placeholder.title')}</h2>
        <p className="muted">{t('placeholder.text')}</p>
      </section>
    </>
  )
}
