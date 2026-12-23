import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../../app/router'
import { ru } from '../../i18n/ru'
import { resetAuthForTests } from '../../lib/auth'
import { AGENT_ID, PROFILES } from '../../test/fakeSupabase'
import { installFakeSupabase } from '../../test/supabaseMock'

vi.mock('../../lib/supabase', () => import('../../test/supabaseMock').then((m) => m.supabaseModule))

const CODE = 'ABCD-EFGH-JKMN-PQRS'
const AGENT_EMAIL = '996555000002@agent.invalid'

function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

const valid = {
  status: 'valid',
  full_name: 'Арсен Маматов',
  phone: '+996555000002',
  curator_name: 'Айгерим',
  city_name: 'Бишкек',
}

beforeEach(() => resetAuthForTests())

describe('вход агента', () => {
  it('номер в любом формате превращается в технический email', async () => {
    const fake = installFakeSupabase({
      profiles: PROFILES,
      accounts: { [AGENT_EMAIL]: [AGENT_ID, 'agent-pass'] },
    })
    const router = open('/login/agent')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.agentAuth.phone), '0555 00 00 02')
    await user.type(screen.getByLabelText(ru.agentAuth.password), 'agent-pass')
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent'))
    expect(fake.calls.signIn).toBe(1)
  })

  it('неверный номер не уходит на сервер, неверный пароль — про телефон, а не email', async () => {
    const fake = installFakeSupabase({ profiles: PROFILES, accounts: {} })
    open('/login/agent')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.agentAuth.phone), '12345')
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    expect(screen.getByText(ru.agentAuth.phoneInvalid)).toBeInTheDocument()
    expect(fake.calls.signIn).toBe(0)
    // Фокус на поле с ошибкой ставится в следующем кадре: ждём его, иначе он перескочит
    // на пароль посреди набора номера.
    await waitFor(() => expect(screen.getByLabelText(ru.agentAuth.phone)).toHaveFocus())

    await user.clear(screen.getByLabelText(ru.agentAuth.phone))
    await user.type(screen.getByLabelText(ru.agentAuth.phone), '+996 555 00 00 02')
    await user.type(screen.getByLabelText(ru.agentAuth.password), 'wrong')
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.agentAuth.invalidCredentials)
  })

  it('раздел агента без входа ведёт на вход по телефону', async () => {
    installFakeSupabase({ profiles: PROFILES })
    const router = open('/agent/history')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.agentAuth.title }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login/agent')
  })

  it('с экрана входа сотрудников есть путь ко входу агента', async () => {
    installFakeSupabase({ profiles: PROFILES })
    open('/login')
    await userEvent.setup().click(await screen.findByRole('link', { name: ru.auth.agentLink }))
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.agentAuth.title }),
    ).toBeInTheDocument()
  })
})

describe('приглашение агента', () => {
  it('показывает куратора и город, заполняет имя и телефон, после пароля пускает в задания', async () => {
    const fake = installFakeSupabase({
      profiles: PROFILES,
      accounts: { [AGENT_EMAIL]: [AGENT_ID, 'new-password'] },
      invite: (body) =>
        body.action === 'info'
          ? { status: 200, body: valid }
          : { status: 200, body: { phone: '+996555000002' } },
    })
    const router = open(`/i/${CODE}`)
    expect(await screen.findByText(/Айгерим приглашает вас/)).toHaveTextContent('Бишкек')
    expect(screen.getByLabelText(ru.invite.name)).toHaveValue('Арсен Маматов')
    expect(screen.getByLabelText(ru.invite.phone)).toHaveValue('+996 555 00 00 02')

    const user = userEvent.setup()
    await user.type(screen.getByLabelText(ru.invite.password), 'short')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    expect(screen.getByText('Пароль должен быть не короче 8 символов')).toBeInTheDocument()
    expect(fake.calls.invite).toHaveLength(1)

    await user.clear(screen.getByLabelText(ru.invite.password))
    await user.type(screen.getByLabelText(ru.invite.password), 'new-password')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent'))
    expect(fake.calls.invite[1]).toEqual({
      action: 'accept',
      code: CODE,
      full_name: 'Арсен Маматов',
      phone: '+996555000002',
      password: 'new-password',
    })
  })

  it.each([
    ['not_found', ru.invite.errors.not_found],
    ['expired', ru.invite.errors.expired],
    ['used', ru.invite.errors.used],
  ])('ссылка «%s»: объясняет и ведёт ко входу', async (status, text) => {
    installFakeSupabase({ profiles: PROFILES, invite: () => ({ status: 200, body: { status } }) })
    open(`/i/${CODE}`)
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.invite.badTitle }),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(screen.getByRole('link', { name: ru.invite.toLogin })).toHaveAttribute(
      'href',
      '/login/agent',
    )
  })

  it('занятый номер подсвечивает поле телефона', async () => {
    installFakeSupabase({
      profiles: PROFILES,
      invite: (body) =>
        body.action === 'info'
          ? { status: 200, body: valid }
          : { status: 409, body: { error: 'phone_taken' } },
    })
    open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.invite.password), 'long-enough')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    expect(await screen.findByText(ru.invite.errors.phone_taken)).toBeInTheDocument()
    expect(screen.getByLabelText(ru.invite.phone)).toHaveAttribute('aria-invalid', 'true')
  })

  it('ссылку погасили, пока форма была открыта: экран «Ссылка не работает»', async () => {
    installFakeSupabase({
      profiles: PROFILES,
      invite: (body) =>
        body.action === 'info'
          ? { status: 200, body: valid }
          : { status: 410, body: { error: 'used' } },
    })
    open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.invite.password), 'long-enough')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.invite.badTitle }),
    ).toBeInTheDocument()
  })

  it('нет сети и лимит попыток: понятная ошибка и «Повторить»', async () => {
    let answer: 'offline' | { status: number; body: unknown } = 'offline'
    installFakeSupabase({ profiles: PROFILES, invite: () => answer })
    open(`/i/${CODE}`)
    expect(await screen.findByText(ru.invite.errors.network)).toBeInTheDocument()
    answer = { status: 429, body: { error: 'rate_limited' } }
    await userEvent.setup().click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByText(ru.invite.errors.rate_limited)).toBeInTheDocument()
    answer = { status: 200, body: valid }
    await userEvent.setup().click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByLabelText(ru.invite.name)).toHaveValue('Арсен Маматов')
  })
})
