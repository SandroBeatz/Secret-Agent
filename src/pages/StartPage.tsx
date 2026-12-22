import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { ROLES, sectionHref } from '../app/nav'

/** Временная стартовая страница. Её место займёт вход. */
export function StartPage() {
  const { t } = useTranslation()

  return (
    <main className="centered">
      <title>{t('app.name')}</title>
      <section className="card">
        <img src="/navat-mark.svg" alt={t('app.brand')} width={56} height={56} />
        <h1>{t('start.title')}</h1>
        <p className="muted">{t('start.lead')}</p>
        <nav className="stack" aria-label={t('start.choose')}>
          {ROLES.map((role) => (
            <Link key={role} className="button" to={sectionHref(role, '')}>
              {t(`roles.${role}`)}
            </Link>
          ))}
        </nav>
      </section>
    </main>
  )
}
