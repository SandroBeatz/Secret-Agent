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
