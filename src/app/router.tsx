import { PayoutsPage } from '../pages/admin/PayoutsPage'
import { LocationCardPage } from '../pages/admin/LocationCardPage'
import { VenueReportPage } from '../pages/admin/VenueReportPage'
import { VenueReportsPage } from '../pages/admin/VenueReportsPage'
import { DashboardPage } from '../pages/admin/DashboardPage'
import { HistoryPage } from '../pages/agent/HistoryPage'
import { ManagerReportPage } from '../pages/manager/ManagerReportPage'
import { ManagerReportsPage } from '../pages/manager/ManagerReportsPage'
import { NotificationsPage } from '../pages/common/NotificationsPage'
import { SettingsPage } from '../pages/common/SettingsPage'
import { ReviewPage } from '../pages/curator/ReviewPage'
import { ReviewQueuePage } from '../pages/curator/ReviewQueuePage'
import type { ReactElement } from 'react'
import type { RouteObject } from 'react-router'
import { ErrorPage } from '../pages/ErrorPage'
import { MorePage } from '../pages/MorePage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { SectionPage } from '../pages/SectionPage'
import { ShowcasePage } from '../pages/ShowcasePage'
import { CatalogPage } from '../pages/admin/CatalogPage'
import { BuilderPage } from '../pages/admin/builder/BuilderPage'
import { QuestionnairePage } from '../pages/admin/QuestionnairePage'
import { PlanPage } from '../pages/admin/PlanPage'
import { QuestionnairesPage } from '../pages/admin/QuestionnairesPage'
import { TeamPage } from '../pages/admin/TeamPage'
import { AgentsPage } from '../pages/curator/AgentsPage'
import { BoardPage } from '../pages/curator/BoardPage'
import { TaskPage } from '../pages/agent/TaskPage'
import { TasksPage } from '../pages/agent/TasksPage'
import { VisitCheckPage, VisitSubmittedPage } from '../pages/agent/VisitCheckPage'
import { VisitFormPage, VisitSectionsPage, VisitStartPage } from '../pages/agent/VisitPages'
import { AgentInvitePage } from '../pages/auth/AgentInvitePage'
import { AgentLoginPage } from '../pages/auth/AgentLoginPage'
import { LoginPage } from '../pages/auth/LoginPage'
import { NewPasswordPage } from '../pages/auth/NewPasswordPage'
import { ResetPasswordPage } from '../pages/auth/ResetPasswordPage'
import { ROLES, SECTIONS, type Role } from './nav'
import { HomeRedirect, NetworkOnly, RequireRole } from './RequireRole'
import { RoleLayout } from './RoleLayout'

/** Готовые экраны разделов. Остальные пока показывают заглушку SectionPage. */
const SCREENS: Partial<Record<Role, Record<string, ReactElement>>> = {
  admin: {
    '': <DashboardPage />,
    locations: <CatalogPage />,
    team: <TeamPage />,
    questionnaires: <QuestionnairesPage />,
    plan: <PlanPage />,
    review: <ReviewQueuePage role="admin" />,
    payouts: <PayoutsPage />,
    'venue-reports': <VenueReportsPage />,
    notifications: <NotificationsPage role="admin" />,
    settings: <SettingsPage role="admin" />,
  },
  curator: {
    '': <BoardPage />,
    agents: <AgentsPage />,
    review: <ReviewQueuePage />,
    notifications: <NotificationsPage role="curator" />,
    settings: <SettingsPage role="curator" />,
  },
  agent: {
    '': <TasksPage />,
    history: <HistoryPage />,
    notifications: <NotificationsPage role="agent" />,
    profile: <SettingsPage role="agent" />,
  },
  manager: {
    '': <ManagerReportsPage />,
    settings: <SettingsPage role="manager" />,
  },
}

/** Вложенные экраны раздела: карточка опросника и т. п. */
const SUBSCREENS: Partial<Record<Role, RouteObject[]>> = {
  admin: [
    { path: 'questionnaires/:id', element: <QuestionnairePage /> },
    {
      path: 'questionnaires/:id/edit',
      element: (
        <NetworkOnly>
          <BuilderPage />
        </NetworkOnly>
      ),
    },
    { path: 'review/:id', element: <ReviewPage role="admin" /> },
    { path: 'locations/:id', element: <LocationCardPage /> },
    { path: 'venue-reports/:id', element: <VenueReportPage /> },
  ],
  curator: [{ path: 'review/:id', element: <ReviewPage /> }],
  manager: [{ path: 'reports/:id', element: <ManagerReportPage /> }],
  agent: [
    { path: 'tasks/:id', element: <TaskPage /> },
    { path: 'tasks/:id/visit', element: <VisitStartPage /> },
    { path: 'tasks/:id/form', element: <VisitSectionsPage /> },
    { path: 'tasks/:id/form/:section', element: <VisitFormPage /> },
    { path: 'tasks/:id/check', element: <VisitCheckPage /> },
    { path: 'tasks/:id/submitted', element: <VisitSubmittedPage /> },
  ],
}

function roleRoutes(role: Role): RouteObject {
  const children: RouteObject[] = SECTIONS[role].map((section) => {
    const element = SCREENS[role]?.[section.path] ?? <SectionPage role={role} section={section} />
    return section.path ? { path: section.path, element } : { index: true, element }
  })
  children.push(...(SUBSCREENS[role] ?? []))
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
