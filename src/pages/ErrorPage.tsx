import { useTranslation } from 'react-i18next'

export function ErrorPage() {
  const { t } = useTranslation()

  return (
    <main className="centered">
      <title>{`${t('error.title')} · ${t('app.name')}`}</title>
      <section className="card" role="alert">
        <h1>{t('error.title')}</h1>
        <p className="muted">{t('error.text')}</p>
        <button type="button" className="button" onClick={() => window.location.reload()}>
          {t('error.reload')}
        </button>
      </section>
    </main>
  )
}
