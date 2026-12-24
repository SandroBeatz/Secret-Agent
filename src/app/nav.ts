import type { IconName } from '../components/Icon'
import type { ru } from '../i18n/ru'

/** Роль разделов: у каждой свой адрес /<роль>. */
export type Role = 'admin' | 'curator' | 'agent' | 'manager'

/** Роль из профиля. Админ города (#42) работает в разделах админа, ограниченных его городом. */
export type UserRole = Role | 'city_admin'

/** В чьих разделах работает человек с этой ролью. */
export function routeRole(role: UserRole): Role {
  return role === 'city_admin' ? 'admin' : role
}

export interface Section {
  key: keyof (typeof ru)['nav']
  /** Путь внутри роли. Пустая строка — главный экран роли. */
  path: string
  icon: IconName
  /** Куда попадает раздел на телефоне: в нижнюю панель, в «Ещё» или в колокольчик вверху. */
  mobile: 'tab' | 'more' | 'bell'
  /** На десктопе настройки стоят отдельно, внизу бокового меню. */
  desktopBottom?: boolean
}

export const SECTIONS: Record<Role, Section[]> = {
  admin: [
    { key: 'analytics', path: '', icon: 'chart', mobile: 'tab' },
    { key: 'plan', path: 'plan', icon: 'calendar', mobile: 'more' },
    { key: 'review', path: 'review', icon: 'check', mobile: 'tab' },
    { key: 'questionnaires', path: 'questionnaires', icon: 'doc', mobile: 'more' },
    { key: 'locations', path: 'locations', icon: 'pin', mobile: 'more' },
    { key: 'payouts', path: 'payouts', icon: 'card', mobile: 'tab' },
    { key: 'venueReports', path: 'venue-reports', icon: 'file', mobile: 'more' },
    { key: 'team', path: 'team', icon: 'team', mobile: 'more' },
    { key: 'notifications', path: 'notifications', icon: 'bell', mobile: 'bell' },
    { key: 'settings', path: 'settings', icon: 'user', mobile: 'more', desktopBottom: true },
  ],
  curator: [
    { key: 'board', path: '', icon: 'board', mobile: 'tab' },
    { key: 'review', path: 'review', icon: 'check', mobile: 'tab' },
    { key: 'agents', path: 'agents', icon: 'team', mobile: 'tab' },
    { key: 'notifications', path: 'notifications', icon: 'bell', mobile: 'bell' },
    { key: 'settings', path: 'settings', icon: 'user', mobile: 'tab', desktopBottom: true },
  ],
  agent: [
    { key: 'tasks', path: '', icon: 'pin', mobile: 'tab' },
    { key: 'history', path: 'history', icon: 'clock', mobile: 'tab' },
    { key: 'notifications', path: 'notifications', icon: 'bell', mobile: 'tab' },
    { key: 'profile', path: 'profile', icon: 'user', mobile: 'tab' },
  ],
  // Управляющий заведения (#41): только отправленные отчёты своих заведений.
  manager: [
    { key: 'managerReports', path: '', icon: 'file', mobile: 'tab' },
    { key: 'settings', path: 'settings', icon: 'user', mobile: 'tab', desktopBottom: true },
  ],
}

export const ROLES = Object.keys(SECTIONS) as Role[]

export function sectionHref(role: Role, path: string): string {
  return path ? `/${role}/${path}` : `/${role}`
}

/** Путь без косой черты в конце: /agent/ и /agent — один экран. */
function trimPath(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}

/**
 * Подстраница — экран глубже разделов роли: карточка задания, отчёт на проверке, визит и т. п.
 * Разделы меню (в том числе из «Ещё») и сам экран «Ещё» подстраницами не считаются.
 * На подстранице телефон прячет нижнюю панель, а назад ведёт кнопка экрана.
 */
export function isSubpage(role: Role, pathname: string): boolean {
  const path = trimPath(pathname)
  const sections = SECTIONS[role]
  if (path === sectionHref(role, 'more') && sections.some((s) => s.mobile === 'more')) return false
  return !sections.some((s) => sectionHref(role, s.path) === path)
}

/**
 * Где на телефоне работает «потянуть вниз, чтобы обновить». Визит агента (начало, разделы,
 * проверка, «отправлено») держит ответы в своём черновике на телефоне, а не в кэше запросов:
 * обновлять там нечего, а случайный жест посреди анкеты только мешает.
 */
export function pullRefreshAllowed(role: Role, pathname: string): boolean {
  return !(role === 'agent' && /^\/agent\/tasks\/[^/]+\/./.test(trimPath(pathname)))
}
