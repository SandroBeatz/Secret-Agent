import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

export function NotFoundPage() {
  const { t } = useTranslation()

  return (
    <main className="centered">
      <title>{`${t('notFound.title')} · ${t('app.name')}`}</title>
      <section className="card">
        <h1>{t('notFound.title')}</h1>
        <p className="muted">{t('notFound.text')}</p>
        <Link className="button" to="/">
          {t('notFound.home')}
        </Link>
      </section>
    </main>
  )
}
