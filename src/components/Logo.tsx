import { useTranslation } from 'react-i18next'

/** Логотип Нават. mark — только знак, full — знак со словом (для тёмной темы своя картинка). */
export function Logo({
  variant = 'mark',
  size = 40,
}: {
  variant?: 'mark' | 'full'
  size?: number
}) {
  const { t } = useTranslation()
  const alt = t('app.brand')

  if (variant === 'mark') {
    return <img className="logo-img" src="/navat-mark.svg" alt={alt} width={size} height={size} />
  }
  // Ширина по пропорциям картинки (viewBox 1640 × 575).
  const width = Math.round((size * 1640) / 575)
  return (
    <span className="logo-full" role="img" aria-label={alt}>
      <img className="only-light" src="/navat-logo.svg" alt="" width={width} height={size} />
      <img className="only-dark" src="/navat-logo-dark.svg" alt="" width={width} height={size} />
    </span>
  )
}
