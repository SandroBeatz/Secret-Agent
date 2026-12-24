import { useTranslation } from 'react-i18next'
import { UpdatePrompt } from '../app/UpdatePrompt'
import { ButtonLink } from '../components/Button'
import { SignOutButton } from '../components/SignOutButton'
import { useAuth } from '../lib/auth'

/**
 * Неизвестный адрес. Вошедшему даём выход и предложение обновиться: старая версия приложения
 * из кэша может не знать новую роль или раздел, и без этого из страницы не выбраться.
 */
export function NotFoundPage() {
  const { t } = useTranslation()
  const auth = useAuth()

  return (
    <main className="centered">
      <title>{`${t('notFound.title')} · ${t('app.name')}`}</title>
      <section className="card stack-tight">
        <h1>{t('notFound.title')}</h1>
        <p className="muted">{t('notFound.text')}</p>
        <ButtonLink size="lg" to="/">
          {t('notFound.home')}
        </ButtonLink>
        {auth.status === 'signedIn' && <SignOutButton />}
      </section>
      <UpdatePrompt />
    </main>
  )
}
