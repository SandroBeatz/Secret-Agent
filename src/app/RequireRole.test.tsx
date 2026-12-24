import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../i18n/ru'
import { resetAuthForTests } from '../lib/auth'
import { ADMIN_ID, AGENT_ID, CURATOR_ID, MANAGER_ID, PROFILES } from '../test/fakeSupabase'
import { installFakeSupabase } from '../test/supabaseMock'
import { ROLES, SECTIONS, sectionHref, type Role } from './nav'
import { routes } from './router'

vi.mock('../lib/supabase', () => import('../test/supabaseMock').then((m) => m.supabaseModule))

const USERS: Record<Role, string> = {
  admin: ADMIN_ID,
  curator: CURATOR_ID,
  agent: AGENT_ID,
  manager: MANAGER_ID,
}
const HOME_TITLE: Record<Role, string> = {
  admin: ru.dashboard.title,
  curator: ru.nav.board,
  agent: ru.nav.tasks,
  manager: ru.manager.title,
}

function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

/** Все адреса роли: разделы и «Ещё», если оно есть. */
function hrefsOf(role: Role) {
  const hrefs = SECTIONS[role].map((s) => sectionHref(role, s.path))
  if (SECTIONS[role].some((s) => s.mobile === 'more')) hrefs.push(sectionHref(role, 'more'))
  return hrefs
}

beforeEach(() => resetAuthForTests())

describe('чужие разделы закрыты', () => {
  // Задача #8: «После входа открывается раздел своей роли, чужие разделы недоступны».
  const foreign = ROLES.flatMap((owner) =>
    ROLES.filter((visitor) => visitor !== owner).flatMap((visitor) =>
      hrefsOf(owner).map((href) => ({ visitor, href })),
    ),
  )

  it.each(foreign)('$visitor на $href попадает на свою главную', async ({ visitor, href }) => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: USERS[visitor] })
    const router = open(href)
    expect(
      await screen.findByRole('heading', { level: 1, name: HOME_TITLE[visitor] }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/${visitor}`)
  })

  const guest = ROLES.flatMap((owner) => hrefsOf(owner).map((href) => ({ owner, href })))

  // Агента — на вход по телефону, остальных — на вход по email.
  it.each(guest)('гость на $href попадает на вход', async ({ owner, href }) => {
    installFakeSupabase({ profiles: PROFILES })
    const router = open(href)
    const title = owner === 'agent' ? ru.agentAuth.title : ru.auth.title
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(owner === 'agent' ? '/login/agent' : '/login')
    expect(router.state.location.state).toEqual({ from: href })
  })

  it('пока профиль грузится, раздел не показывается', async () => {
    const fake = installFakeSupabase({
      profiles: PROFILES,
      signedInAs: AGENT_ID,
      holdProfiles: true,
    })
    const router = open('/admin/payouts')
    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    fake.releaseProfiles()
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.tasks })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/agent')
  })

  it('отключённый с сохранённой сессией не попадает в раздел и видит причину', async () => {
    const fake = installFakeSupabase({
      profiles: {
        [CURATOR_ID]: { role: 'curator', status: 'deactivated', full_name: 'Отключённый' },
      },
      signedInAs: CURATOR_ID,
    })
    const router = open('/curator/agents')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.deactivated)
    expect(router.state.location.pathname).toBe('/login')
    expect(screen.queryByRole('heading', { level: 1, name: ru.nav.agents })).toBeNull()
    expect(fake.calls.signOut).toBe(1)
  })

  it('сессия без профиля не попадает в раздел и видит причину', async () => {
    const fake = installFakeSupabase({ profiles: PROFILES, signedInAs: 'no-profile' })
    const router = open('/admin')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.noProfile)
    expect(router.state.location.pathname).toBe('/login')
    expect(fake.calls.signOut).toBe(1)
  })
})
