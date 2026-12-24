import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../i18n/ru'
import { resetAuthForTests } from '../lib/auth'
import { ADMIN_ID, AGENT_ID, CURATOR_ID, MANAGER_ID, PROFILES } from '../test/fakeSupabase'
import { installFakeSupabase } from '../test/supabaseMock'
import { ROLES, SECTIONS, sectionHref } from './nav'
import { routes } from './router'

vi.mock('../lib/supabase', () => import('../test/supabaseMock').then((m) => m.supabaseModule))
// Экраны с данными проверяются своими тестами; здесь важен только маршрут.
vi.mock('../lib/catalog', async (original) => ({
  ...(await original<typeof import('../lib/catalog')>()),
  loadCatalog: () => new Promise(() => {}),
}))
vi.mock('../lib/questionnaires', async (original) => ({
  ...(await original<typeof import('../lib/questionnaires')>()),
  loadQuestionnaires: () => new Promise(() => {}),
  loadQuestionnaire: () => new Promise(() => {}),
}))
vi.mock('../lib/team', async (original) => ({
  ...(await original<typeof import('../lib/team')>()),
  loadAgents: () => new Promise(() => {}),
  loadCurators: () => new Promise(() => {}),
}))

vi.mock('../lib/manager', async (original) => ({
  ...(await original<typeof import('../lib/manager')>()),
  loadManagerReports: () => new Promise(() => {}),
}))

const USERS = { admin: ADMIN_ID, curator: CURATOR_ID, agent: AGENT_ID, manager: MANAGER_ID }

function open(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

describe('маршруты', () => {
  const pages = ROLES.flatMap((role) =>
    SECTIONS[role].map((s) => ({
      role,
      href: sectionHref(role, s.path),
      // У дашборда сети свой заголовок, не как пункт меню.
      title:
        role === 'admin' && s.key === 'analytics'
          ? ru.dashboard.title
          : s.key === 'managerReports'
            ? ru.manager.title
            : ru.nav[s.key],
    })),
  )

  beforeEach(() => resetAuthForTests())

  it.each(pages)('$href открывает «$title»', async ({ role, href, title }) => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: USERS[role] })
    open(href)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  })

  it('неизвестный адрес показывает «Страница не найдена»', async () => {
    installFakeSupabase({ profiles: PROFILES })
    open('/admin/unknown')
    expect(await screen.findByRole('heading', { name: ru.notFound.title })).toBeInTheDocument()
  })
})
