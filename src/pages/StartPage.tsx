import { useTranslation } from 'react-i18next'
import { ROLES, sectionHref } from '../app/nav'
import { ButtonLink } from '../components/Button'
import { Logo } from '../components/Logo'

/** Временная стартовая страница. Её место займёт вход. */
export function StartPage() {
  const { t } = useTranslation()

  return (
    <main className="centered">
      <title>{t('app.name')}</title>
      <section className="card">
        <Logo size={56} />
        <h1>{t('start.title')}</h1>
        <p className="muted">{t('start.lead')}</p>
        <nav className="stack" aria-label={t('start.choose')}>
          {ROLES.map((role) => (
            <ButtonLink key={role} size="lg" to={sectionHref(role, '')}>
              {t(`roles.${role}`)}
            </ButtonLink>
          ))}
          <ButtonLink variant="secondary" size="lg" to="/ui">
            {t('showcase.link')}
          </ButtonLink>
        </nav>
      </section>
    </main>
  )
}
