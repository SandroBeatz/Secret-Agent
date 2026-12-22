import type { RouteObject } from 'react-router'
import { ErrorPage } from '../pages/ErrorPage'
import { MorePage } from '../pages/MorePage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { SectionPage } from '../pages/SectionPage'
import { ShowcasePage } from '../pages/ShowcasePage'
import { StartPage } from '../pages/StartPage'
import { ROLES, SECTIONS, type Role } from './nav'
import { RoleLayout } from './RoleLayout'

function roleRoutes(role: Role): RouteObject {
  const children: RouteObject[] = SECTIONS[role].map((section) => {
    const element = <SectionPage role={role} section={section} />
    return section.path ? { path: section.path, element } : { index: true, element }
  })
  if (SECTIONS[role].some((s) => s.mobile === 'more')) {
    children.push({ path: 'more', element: <MorePage role={role} /> })
  }
  return { path: role, element: <RoleLayout role={role} />, children }
}

// Доступа по ролям здесь пока нет: он появится вместе со входом, а данные закроет RLS в базе.
export const routes: RouteObject[] = [
  {
    errorElement: <ErrorPage />,
    children: [
      { index: true, element: <StartPage /> },
      { path: 'ui', element: <ShowcasePage /> },
      ...ROLES.map(roleRoutes),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]
