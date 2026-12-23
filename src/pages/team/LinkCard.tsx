import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import { shareLinks } from '../../lib/team'

interface LinkCardProps {
  /** Кому ссылка: «Ссылка готова: Тимур». */
  name: string
  url: string
  /** Текст сообщения перед ссылкой в мессенджере. */
  message: string
  note: string
}

/** Готовая ссылка-приглашение: показать, скопировать, отправить в WhatsApp или Telegram. */
export function LinkCard({ name, url, message, note }: LinkCardProps) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)
  const share = shareLinks(url, message)
  const title = useRef<HTMLParagraphElement>(null)

  // Форма или кнопка, где был фокус, исчезла: ведём фокус сюда, диктор прочтёт «Ссылка готова».
  useEffect(() => title.current?.focus(), [url])

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied('yes')
    } catch {
      setCopied('failed')
    }
  }

  return (
    <section className="inset link-card stack-tight" aria-label={t('team.linkReady', { name })}>
      <p className="strong" ref={title} tabIndex={-1}>
        {t('team.linkReady', { name })}
      </p>
      <p className="link-url">{url}</p>
      <div className="row">
        <Button size="sm" onClick={() => void copy()}>
          {copied === 'yes' ? t('team.copied') : t('team.copy')}
        </Button>
        <a
          className="btn btn-secondary btn-sm"
          href={share.whatsapp}
          target="_blank"
          rel="noreferrer"
        >
          {t('team.whatsapp')}
        </a>
        <a
          className="btn btn-secondary btn-sm"
          href={share.telegram}
          target="_blank"
          rel="noreferrer"
        >
          {t('team.telegram')}
        </a>
      </div>
      <p className="field-hint" role="status">
        {copied === 'failed' ? t('team.copyFailed') : note}
      </p>
    </section>
  )
}
