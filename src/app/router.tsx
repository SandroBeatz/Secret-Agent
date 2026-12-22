import type { RouteObject } from 'react-router'
import { ErrorPage } from '../pages/ErrorPage'
import { MorePage } from '../pages/MorePage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { SectionPage } from '../pages/SectionPage'
import { ShowcasePage } from '../pages/ShowcasePage'
import { AgentInvitePage } from '../pages/auth/AgentInvitePage'
import { AgentLoginPage } from '../pages/auth/AgentLoginPage'
import { LoginPage } from '../pages/auth/LoginPage'
import { NewPasswordPage } from '../pages/auth/NewPasswordPage'
import { ResetPasswordPage } from '../pages/auth/ResetPasswordPage'
import { ROLES, SECTIONS, type Role } from './nav'
import { HomeRedirect, RequireRole } from './RequireRole'
import { RoleLayout } from './RoleLayout'

function roleRoutes(role: Role): RouteObject {
  const children: RouteObject[] = SECTIONS[role].map((section) => {
    const element = <SectionPage role={role} section={section} />
    return section.path ? { path: section.path, element } : { index: true, element }
  })
  if (SECTIONS[role].some((s) => s.mobile === 'more')) {
    children.push({ path: 'more', element: <MorePage role={role} /> })
  }
  return {
    path: role,
    element: (
      <RequireRole role={role}>
        <RoleLayout role={role} />
      </RequireRole>
    ),
    children,
  }
}

// Разделы роли открывает RequireRole, но настоящая защита данных — RLS в базе.
export const routes: RouteObject[] = [
  {
    errorElement: <ErrorPage />,
    children: [
      { index: true, element: <HomeRedirect /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'login/reset', element: <ResetPasswordPage /> },
      { path: 'login/new-password', element: <NewPasswordPage /> },
      { path: 'login/agent', element: <AgentLoginPage /> },
      { path: 'i/:code', element: <AgentInvitePage /> },
      { path: 'ui', element: <ShowcasePage /> },
      ...ROLES.map(roleRoutes),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]
