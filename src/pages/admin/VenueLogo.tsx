import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useBlobUrl } from '../../lib/blobUrl'
import { venueLogoQuery } from '../../lib/brandLogos'

/**
 * Шапка отчёта заведению: логотип бренда этого отчёта. Нет логотипа или он не скачался —
 * название бренда текстом, а не логотип сети.
 */
export function VenueLogo({ report, brand }: { report: string; brand: string }) {
  const { t } = useTranslation(undefined, { lng: 'ru' })
  const logo = useQuery(venueLogoQuery(report))
  const url = useBlobUrl(logo.data?.blob)
  if (url) {
    return (
      <img
        className="venue-paper-logo"
        src={url}
        alt={t('venuePreview.logo', { brand })}
        height={32}
      />
    )
  }
  // Пока файл грузится, место под логотип пустое: название не мелькает перед картинкой.
  if (logo.isPending || logo.data) {
    return <span className="venue-paper-logo venue-paper-logo-empty" aria-hidden="true" />
  }
  return <p className="venue-paper-brand">{brand}</p>
}
