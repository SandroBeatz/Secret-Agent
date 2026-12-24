import { fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../i18n/ru'
import { resetAuthForTests } from '../lib/auth'
import {
  ADMIN_ID,
  AGENT_ID,
  CITY_ADMIN_ID,
  CURATOR_ID,
  MANAGER_ID,
  PROFILES,
} from '../test/fakeSupabase'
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

// Админ города (#42) работает в разделах админа, без только сетевого.
describe('админ города', () => {
  beforeEach(() => {
    resetAuthForTests()
    installFakeSupabase({ profiles: PROFILES, signedInAs: CITY_ADMIN_ID })
  })

  it('открывает разделы админа: главная — аналитика его города', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/'] })
    render(<RouterProvider router={router} />)
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.dashboard.titleCity }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it.each(SECTIONS.admin.map((s) => sectionHref('admin', s.path)))(
    '%s открывается',
    async (href) => {
      const router = createMemoryRouter(routes, { initialEntries: [href] })
      render(<RouterProvider router={router} />)
      expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
      expect(router.state.location.pathname).toBe(href)
      expect(screen.queryByRole('heading', { name: ru.notFound.title })).not.toBeInTheDocument()
    },
  )

  it('разделы куратора закрыты: ведут на главную админа', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/curator'] })
    render(<RouterProvider router={router} />)
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.dashboard.titleCity }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('конструктор опросника не открывается: опросники ведёт админ сети', async () => {
    open('/admin/questionnaires/q1/edit')
    expect(await screen.findByRole('heading', { name: ru.notFound.title })).toBeInTheDocument()
  })

  it('на неизвестной странице вошедший может выйти', async () => {
    open('/city_admin')
    expect(await screen.findByRole('heading', { name: ru.notFound.title })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ru.auth.signOut })).toBeInTheDocument()
  })

  it('в справочниках только локации: городов, брендов и категорий нет', async () => {
    open('/admin/locations?tab=cities')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.catalog.tabs.locations }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      ru.catalog.tabs.locations,
    ])
  })

  it('в «Ещё» подпись роли — «Админ города»', async () => {
    open('/admin/more')
    expect(await screen.findByText(ru.roles.city_admin)).toBeInTheDocument()
  })
})

// На подстранице нижней панели нет: назад ведёт кнопка экрана (боковое меню остаётся).
describe('нижняя панель на подстраницах', () => {
  beforeEach(() => resetAuthForTests())

  it('у агента: в разделе панель есть, в карточке задания — нет, а «Назад» есть', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: AGENT_ID })
    open('/agent/history')
    expect(await screen.findByRole('navigation', { name: ru.nav.main })).toBeInTheDocument()
  })

  it('карточка задания агента — без панели, с кнопкой назад', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: AGENT_ID })
    open('/agent/tasks/t1')
    expect(await screen.findByRole('link', { name: ru.agentTasks.detail.back })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: ru.nav.main })).not.toBeInTheDocument()
  })

  it('у админа на отчёте остаётся только боковое меню', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: ADMIN_ID })
    open('/admin/review')
    expect(await screen.findAllByRole('navigation', { name: ru.nav.main })).toHaveLength(2)
    resetAuthForTests()
  })

  it('отчёт на проверке у админа — одна навигация (боковая), нижней нет', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: ADMIN_ID })
    open('/admin/review/t1')
    const navs = await screen.findAllByRole('navigation', { name: ru.nav.main })
    expect(navs).toHaveLength(1)
    expect(navs[0]).toHaveClass('sidebar')
  })
})

describe('переходы по нижней панели', () => {
  beforeEach(() => resetAuthForTests())

  function openRouter(path: string) {
    const router = createMemoryRouter(routes, { initialEntries: [path] })
    render(<RouterProvider router={router} />)
    return router
  }

  it('у агента вкладка заменяет раздел в истории: «свайп назад» не уводит на прошлую', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: AGENT_ID })
    const router = openRouter('/agent/history')
    const tabbar = await screen.findByRole('navigation', { name: ru.nav.main })
    fireEvent.click(within(tabbar).getByRole('link', { name: ru.nav.profile }))
    expect(router.state.location.pathname).toBe('/agent/profile')
    expect(router.state.historyAction).toBe('REPLACE')
  })

  it('у админа на телефоне вкладки и «Ещё» заменяют раздел, а боковое меню — обычный шаг', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: ADMIN_ID })
    const router = openRouter('/admin/review')
    await screen.findAllByRole('navigation', { name: ru.nav.main })
    const tabbar = document.querySelector<HTMLElement>('.tabbar')!
    fireEvent.click(within(tabbar).getByRole('link', { name: ru.nav.payouts }))
    expect(router.state.location.pathname).toBe('/admin/payouts')
    expect(router.state.historyAction).toBe('REPLACE')

    fireEvent.click(within(tabbar).getByRole('link', { name: ru.nav.more }))
    expect(router.state.location.pathname).toBe('/admin/more')
    expect(router.state.historyAction).toBe('REPLACE')

    const sidebar = document.querySelector<HTMLElement>('.sidebar')!
    fireEvent.click(within(sidebar).getByRole('link', { name: ru.nav.review }))
    expect(router.state.location.pathname).toBe('/admin/review')
    expect(router.state.historyAction).toBe('PUSH')
    resetAuthForTests()
  })
})
