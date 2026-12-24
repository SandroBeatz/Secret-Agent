import type { MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { previousHref } from '../lib/historyTrail'
import { Icon } from './Icon'

/**
 * Круглая кнопка «‹» слева от заголовка подстраницы (макеты MCurReview, AgentTaskDetail).
 * label — куда она ведёт («К отчётам»): это доступное имя и подсказка.
 *
 * Кнопка уводит с экрана, поэтому сам экран в истории не остаётся. Если шагом раньше был ровно
 * тот адрес, куда она ведёт, — это шаг назад по истории: стопка [раздел, подстраница] становится
 * [раздел], а не [раздел, подстраница, раздел], и «свайп назад» в iOS не возвращает на
 * подстраницу. Иначе (открыли по ссылке, после перезагрузки, адрес раздела другой) — замена
 * текущей записи: [раздел, раздел с параметрами из кнопки], на подстраницу жест тоже не вернёт.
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
  const navigate = useNavigate()

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (previousHref() !== to) return
    event.preventDefault()
    void navigate(-1)
  }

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
