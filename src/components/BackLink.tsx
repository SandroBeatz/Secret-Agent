import { Link } from 'react-router'
import { useBackNavigate } from '../lib/historyTrail'
import { Icon } from './Icon'

/**
 * Круглая кнопка «‹» слева от заголовка подстраницы (макеты MCurReview, AgentTaskDetail).
 * label — куда она ведёт («К отчётам»): это доступное имя и подсказка. Сам переход — в
 * useBackNavigate: шаг назад по истории или замена текущей записи, но не новая запись.
 *
 * mobileOnly — только на телефоне (экраны из «Ещё», настройки): на компьютере туда ведёт
 * боковое меню. У агента бокового меню нет, кнопка видна всегда.
 */
export function BackLink({
  to,
  label,
  mobileOnly = false,
}: {
  to: string
  label: string
  mobileOnly?: boolean
}) {
  const onClick = useBackNavigate(to)
  return (
    <Link
      className={mobileOnly ? 'round-link' : 'round-link back-link'}
      to={to}
      replace
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <Icon name="back" />
    </Link>
  )
}
