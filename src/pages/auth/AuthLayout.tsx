import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Logo } from '../../components/Logo'

/** Экран входа по макету `Login`: тёмная панель с названием программы и карточка с формой. */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="auth">
      <title>{title === t('app.name') ? title : `${title} · ${t('app.name')}`}</title>
      <section className="auth-promo" aria-label={t('app.name')}>
        <img src="/navat-mark.svg" alt={t('app.brand')} width={72} height={72} />
        <div className="auth-promo-text">
          <p className="auth-promo-title">{t('auth.promoTitle')}</p>
          <p className="auth-promo-lead">{t('auth.promoText')}</p>
        </div>
        <p className="auth-promo-brands">{t('auth.promoBrands')}</p>
      </section>
      <main className="auth-main">
        <span className="auth-logo">
          <Logo size={48} />
        </span>
        {children}
      </main>
    </div>
  )
}

/** Сообщение под формой: ошибка или результат. */
export function AuthNotice({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  return (
    <p className={`auth-notice auth-notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  )
}
