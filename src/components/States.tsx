import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'
import { Icon, type IconName } from './Icon'
import { Spinner } from './Spinner'

interface StateProps {
  title: string
  text?: string
  /** Кнопка или ссылка под текстом. */
  action?: ReactNode
}

function State({
  icon,
  title,
  text,
  action,
  role,
}: StateProps & { icon: ReactNode; role?: 'alert' }) {
  return (
    <div className="state" role={role}>
      <span className="state-icon">{icon}</span>
      <h2>{title}</h2>
      {text && <p className="muted">{text}</p>}
      {action}
    </div>
  )
}

/** Пустой список: что здесь появится и, если можно, что сделать. */
export function EmptyState({ icon = 'doc', ...props }: StateProps & { icon?: IconName }) {
  return <State icon={<Icon name={icon} size={24} />} {...props} />
}

/** Загрузка блока. Диктор прочитает подпись. */
export function LoadingState({ label }: { label?: string }) {
  const { t } = useTranslation()
  return (
    <div className="state" role="status">
      <Spinner size={28} />
      <p className="muted">{label ?? t('ui.loading')}</p>
    </div>
  )
}

/** Ошибка загрузки. Если передан onRetry, показывает «Повторить». */
export function ErrorState({
  title,
  text,
  onRetry,
}: {
  title?: string
  text?: string
  onRetry?: () => void
}) {
  const { t } = useTranslation()
  return (
    <State
      role="alert"
      icon={<Icon name="alert" size={24} />}
      title={title ?? t('ui.errorTitle')}
      text={text ?? t('ui.errorText')}
      action={
        onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            {t('ui.retry')}
          </Button>
        )
      }
    />
  )
}
