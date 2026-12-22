import { useTranslation } from 'react-i18next'
import { Button } from '../components/Button'

export function ErrorPage() {
  const { t } = useTranslation()

  return (
    <main className="centered">
      <title>{`${t('error.title')} · ${t('app.name')}`}</title>
      <section className="card" role="alert">
        <h1>{t('error.title')}</h1>
        <p className="muted">{t('error.text')}</p>
        <Button size="lg" onClick={() => window.location.reload()}>
          {t('error.reload')}
        </Button>
      </section>
    </main>
  )
}
