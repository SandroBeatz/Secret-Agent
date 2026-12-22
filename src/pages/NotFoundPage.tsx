import { useTranslation } from 'react-i18next'
import { ButtonLink } from '../components/Button'

export function NotFoundPage() {
  const { t } = useTranslation()

  return (
    <main className="centered">
      <title>{`${t('notFound.title')} · ${t('app.name')}`}</title>
      <section className="card">
        <h1>{t('notFound.title')}</h1>
        <p className="muted">{t('notFound.text')}</p>
        <ButtonLink size="lg" to="/">
          {t('notFound.home')}
        </ButtonLink>
      </section>
    </main>
  )
}
