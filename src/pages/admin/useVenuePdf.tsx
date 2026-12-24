import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import { Icon } from '../../components/Icon'
import { tRu } from '../../i18n'
import { venuePdfName, type VenueReport } from '../../lib/venueReports'

type Notice = { error: boolean; text: string }

/**
 * Кнопки «Открыть PDF» и «Скачать PDF» отчёта заведению: у админа и у управляющего (#41).
 * pdf-lib и шрифты грузятся только по нажатию.
 */
/** managerReport — отчёт открыт управляющим: фото берутся из функции manager-photo. */
export function useVenuePdf(onNotice: (notice: Notice | null) => void, managerReport?: string) {
  const { t } = useTranslation()
  const [pdf, setPdf] = useState<'open' | 'download' | null>(null)
  const pdfUrl = useRef<string | null>(null)
  // Ссылка на файл живёт, пока открыт экран: вкладка может его перечитать.
  useEffect(
    () => () => {
      if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current)
    },
    [],
  )

  async function run(report: VenueReport, mode: 'open' | 'download') {
    if (pdf) return
    // Вкладку открываем сразу по нажатию: после ожидания браузер счёл бы её всплывающим окном.
    const tab = mode === 'open' ? window.open('', '_blank') : null
    setPdf(mode)
    onNotice(null)
    const r = await import('../../lib/venuePdfAssets')
      .then(({ makeVenuePdf }) => makeVenuePdf(report, managerReport))
      .catch(() => ({ error: 'network' as const }))
    setPdf(null)
    if ('error' in r) {
      tab?.close()
      return onNotice({ error: true, text: t(`venuePdf.errors.${r.error}`) })
    }
    if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current)
    const url = URL.createObjectURL(r.blob)
    pdfUrl.current = url
    if (tab) tab.location.href = url
    else {
      const link = document.createElement('a')
      link.href = url
      link.download = venuePdfName(tRu, report)
      link.click()
    }
    onNotice(
      r.missed > 0
        ? { error: true, text: t('venuePdf.missed', { count: r.missed }) }
        : // Вкладку могли заблокировать: тогда файл скачан, так и пишем.
          { error: false, text: t(tab ? 'venuePdf.opened' : 'venuePdf.downloaded') },
    )
  }

  /** Кнопки для отчёта, каким он показан: у админа — с несохранённым текстом. */
  const buttons = (report: VenueReport) => (
    <div className="venue-actions">
      <Button
        variant="secondary"
        aria-disabled={pdf !== null || undefined}
        aria-busy={pdf === 'open' || undefined}
        onClick={() => void run(report, 'open')}
      >
        <Icon name="file" size={18} />
        {t(pdf === 'open' ? 'venuePdf.working' : 'venuePdf.open')}
      </Button>
      <Button
        variant="secondary"
        aria-disabled={pdf !== null || undefined}
        aria-busy={pdf === 'download' || undefined}
        onClick={() => void run(report, 'download')}
      >
        {t(pdf === 'download' ? 'venuePdf.working' : 'venuePdf.download')}
      </Button>
    </div>
  )
  return { buttons, busy: pdf !== null }
}
