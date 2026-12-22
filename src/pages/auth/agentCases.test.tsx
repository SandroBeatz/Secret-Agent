// Крайние случаи приглашения и входа агента (#9): ошибки полей, ответы сервера, сеть, двойная отправка.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../../app/router'
import { ru } from '../../i18n/ru'
import { resetAuthForTests } from '../../lib/auth'
import { AGENT_ID, CURATOR_ID, PROFILES } from '../../test/fakeSupabase'
import { installFakeSupabase } from '../../test/supabaseMock'

vi.mock('../../lib/supabase', () => import('../../test/supabaseMock').then((m) => m.supabaseModule))

const CODE = 'ABCD-EFGH-JKMN-PQRS'
const AGENT_EMAIL = '996555000002@agent.invalid'
const min = (text: string) => text.replace('{{min}}', '8')

function open(path: string, state?: unknown) {
  const router = createMemoryRouter(routes, { initialEntries: [{ pathname: path, state }] })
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

type Answer = { status: number; body: unknown } | 'offline'

/** Приглашение: info всегда действующая, accept отвечает как скажут. */
function inviteWith(accept: (body: Record<string, unknown>) => Answer, accounts = {}) {
  return installFakeSupabase({
    profiles: PROFILES,
    accounts,
    invite: (body) => (body.action === 'info' ? { status: 200, body: valid } : accept(body)),
  })
}

const accepts = (fake: { calls: { invite: Record<string, unknown>[] } }) =>
  fake.calls.invite.filter((b) => b.action === 'accept')

beforeEach(() => resetAuthForTests())

describe('приглашение: проверка полей до отправки', () => {
  it('пустое имя, неверный телефон и короткий пароль — три ошибки, на сервер ничего', async () => {
    const fake = inviteWith(() => ({ status: 200, body: { phone: valid.phone } }))
    open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.clear(await screen.findByLabelText(ru.invite.name))
    await user.type(screen.getByLabelText(ru.invite.name), '   ')
    await user.clear(screen.getByLabelText(ru.invite.phone))
    await user.type(screen.getByLabelText(ru.invite.phone), '12345')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))

    expect(screen.getByText(ru.invite.errors.name_required)).toBeInTheDocument()
    expect(screen.getByText(ru.invite.errors.phone_invalid)).toBeInTheDocument()
    expect(screen.getByText(min(ru.invite.errors.password_short))).toBeInTheDocument()
    for (const label of [ru.invite.name, ru.invite.phone, ru.invite.password]) {
      expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true')
    }
    expect(accepts(fake)).toHaveLength(0)
  })

  it('пароль из 7 символов не проходит, из 8 — проходит', async () => {
    const fake = inviteWith(() => ({ status: 500, body: { error: 'server_error' } }))
    open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.invite.password), '1234567')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    expect(screen.getByText(min(ru.invite.errors.password_short))).toBeInTheDocument()
    expect(accepts(fake)).toHaveLength(0)

    await user.type(screen.getByLabelText(ru.invite.password), '8')
    expect(screen.queryByText(min(ru.invite.errors.password_short))).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    await waitFor(() => expect(accepts(fake)).toHaveLength(1))
    expect(accepts(fake)[0]).toMatchObject({ password: '12345678' })
  })

  it('имя без пробелов по краям, телефон в любой записи уходит как +996XXXXXXXXX', async () => {
    const fake = inviteWith(() => ({ status: 500, body: { error: 'server_error' } }))
    open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.clear(await screen.findByLabelText(ru.invite.name))
    await user.type(screen.getByLabelText(ru.invite.name), '  Арсен  ')
    await user.clear(screen.getByLabelText(ru.invite.phone))
    await user.type(screen.getByLabelText(ru.invite.phone), '0700 12-34-56')
    await user.type(screen.getByLabelText(ru.invite.password), 'long-enough')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    await waitFor(() => expect(accepts(fake)).toHaveLength(1))
    expect(accepts(fake)[0]).toMatchObject({
      code: CODE,
      full_name: 'Арсен',
      phone: '+996700123456',
    })
  })
})

describe('приглашение: ответы сервера при отправке', () => {
  it.each([
    ['name_required', ru.invite.name, ru.invite.errors.name_required],
    ['phone_invalid', ru.invite.phone, ru.invite.errors.phone_invalid],
    ['password_short', ru.invite.password, min(ru.invite.errors.password_short)],
    ['password_weak', ru.invite.password, ru.invite.errors.password_weak],
  ])('ошибка «%s» — у своего поля', async (error, label, text) => {
    inviteWith(() => ({ status: 400, body: { error } }))
    open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.invite.password), 'long-enough')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true')
  })

  it.each([
    [
      'rate_limited',
      { status: 429, body: { error: 'rate_limited' } },
      ru.invite.errors.rate_limited,
    ],
    [
      'server_error',
      { status: 500, body: { error: 'server_error' } },
      ru.invite.errors.server_error,
    ],
    ['ответ без кода', { status: 502, body: 'Bad gateway' }, ru.invite.errors.server_error],
    ['нет сети', 'offline' as const, ru.invite.errors.network],
  ])(
    '%s: сообщение в форме, введённое сохраняется, можно отправить снова',
    async (_, answer, text) => {
      let reply: Answer = answer
      const fake = inviteWith(() => reply, { [AGENT_EMAIL]: [AGENT_ID, 'long-enough'] })
      const router = open(`/i/${CODE}`)
      const user = userEvent.setup()
      await user.type(await screen.findByLabelText(ru.invite.password), 'long-enough')
      await user.click(screen.getByRole('button', { name: ru.invite.submit }))
      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      expect(screen.getByLabelText(ru.invite.password)).toHaveValue('long-enough')
      expect(screen.getByLabelText(ru.invite.name)).toHaveValue('Арсен Маматов')

      reply = { status: 200, body: { phone: valid.phone } }
      await user.click(screen.getByRole('button', { name: ru.invite.submit }))
      await waitFor(() => expect(router.state.location.pathname).toBe('/agent'))
      expect(accepts(fake)).toHaveLength(2)
    },
  )

  it.each([
    ['expired', ru.invite.errors.expired],
    ['not_found', ru.invite.errors.not_found],
  ])('ссылка стала «%s», пока форма была открыта', async (error, text) => {
    inviteWith(() => ({ status: 410, body: { error } }))
    open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.invite.password), 'long-enough')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.invite.badTitle }),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(text)
  })

  it('двойное нажатие «Продолжить» отправляет ссылку один раз', async () => {
    const fake = inviteWith(() => ({ status: 200, body: { phone: valid.phone } }), {
      [AGENT_EMAIL]: [AGENT_ID, 'long-enough'],
    })
    // Ответ на accept держим, пока не нажмём второй раз.
    const invoke = fake.functions.invoke.bind(fake.functions)
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    fake.functions.invoke = async (name, options) => {
      if (options.body.action === 'accept') await gate
      return invoke(name, options)
    }
    const router = open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.invite.password), 'long-enough')
    const button = screen.getByRole('button', { name: ru.invite.submit })
    await user.click(button)
    await user.click(button)
    await user.keyboard('{Enter}')
    release()
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent'))
    expect(accepts(fake)).toHaveLength(1)
  })

  it('пароль сохранён, но вход сразу не удался: экран входа с номером, ссылку не трогаем снова', async () => {
    // Учётки с этим паролем нет: вход после accept вернёт «неверный пароль».
    const fake = inviteWith(() => ({ status: 200, body: { phone: valid.phone } }))
    const router = open(`/i/${CODE}`)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.invite.password), 'long-enough')
    await user.click(screen.getByRole('button', { name: ru.invite.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login/agent'))
    expect(await screen.findByLabelText(ru.agentAuth.phone)).toHaveValue('+996 555 00 00 02')
    expect(accepts(fake)).toHaveLength(1)
    expect(fake.calls.signIn).toBe(1)
  })

  it('нет сети, потом ошибка сервера при открытии ссылки: у каждой своё сообщение', async () => {
    let answer: Answer = 'offline'
    installFakeSupabase({ profiles: PROFILES, invite: () => answer })
    open(`/i/${CODE}`)
    expect(await screen.findByText(ru.invite.errors.network)).toBeInTheDocument()
    answer = { status: 500, body: { error: 'server_error' } }
    await userEvent.setup().click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByText(ru.invite.errors.server_error)).toBeInTheDocument()
  })
})

describe('вход агента: поля, ошибки, переходы', () => {
  it('пустые телефон и пароль — обе ошибки, исправление поля убирает его ошибку', async () => {
    const fake = installFakeSupabase({ profiles: PROFILES, accounts: {} })
    open('/login/agent')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: ru.agentAuth.submit }))
    expect(screen.getByText(ru.agentAuth.phoneInvalid)).toBeInTheDocument()
    expect(screen.getByText(ru.auth.passwordRequired)).toBeInTheDocument()
    expect(fake.calls.signIn).toBe(0)

    await user.type(screen.getByLabelText(ru.agentAuth.phone), '0')
    expect(screen.queryByText(ru.agentAuth.phoneInvalid)).not.toBeInTheDocument()
    expect(screen.getByText(ru.auth.passwordRequired)).toBeInTheDocument()
  })

  it('верный телефон без пароля на сервер не уходит', async () => {
    const fake = installFakeSupabase({ profiles: PROFILES, accounts: {} })
    open('/login/agent')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.agentAuth.phone), '+996555000002')
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    expect(screen.getByText(ru.auth.passwordRequired)).toBeInTheDocument()
    expect(screen.queryByText(ru.agentAuth.phoneInvalid)).not.toBeInTheDocument()
    expect(fake.calls.signIn).toBe(0)
  })

  it('нет сети: сообщение о связи, после возврата сети вход проходит', async () => {
    const fake = installFakeSupabase({
      profiles: PROFILES,
      accounts: { [AGENT_EMAIL]: [AGENT_ID, 'agent-pass'] },
      offline: true,
    })
    const router = open('/login/agent')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.agentAuth.phone), '0555000002')
    await user.type(screen.getByLabelText(ru.agentAuth.password), 'agent-pass')
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.network)

    fake.setOffline(false)
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent'))
  })

  it('отключённый агент не входит и видит почему', async () => {
    installFakeSupabase({
      profiles: {
        ...PROFILES,
        [AGENT_ID]: { role: 'agent', status: 'deactivated', full_name: 'Агент' },
      },
      accounts: { [AGENT_EMAIL]: [AGENT_ID, 'agent-pass'] },
    })
    const router = open('/login/agent')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.agentAuth.phone), '0555000002')
    await user.type(screen.getByLabelText(ru.agentAuth.password), 'agent-pass')
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.deactivated)
    expect(router.state.location.pathname).toBe('/login/agent')
  })

  it('после входа возвращает туда, куда агент шёл', async () => {
    installFakeSupabase({
      profiles: PROFILES,
      accounts: { [AGENT_EMAIL]: [AGENT_ID, 'agent-pass'] },
    })
    const router = open('/agent/history')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.agentAuth.phone), '555 00 00 02')
    await user.type(screen.getByLabelText(ru.agentAuth.password), 'agent-pass')
    await user.click(screen.getByRole('button', { name: ru.agentAuth.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent/history'))
  })

  it('уже вошедшего агента экран входа сразу пускает в задания', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: AGENT_ID })
    const router = open('/login/agent')
    await waitFor(() => expect(router.state.location.pathname).toBe('/agent'))
  })

  it('вошедшего куратора экран входа агента ведёт в раздел куратора, а не агента', async () => {
    installFakeSupabase({ profiles: PROFILES, signedInAs: CURATOR_ID })
    const router = open('/login/agent')
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/curator/))
  })

  it('телефон, переданный при переходе, уже стоит в поле', async () => {
    installFakeSupabase({ profiles: PROFILES })
    open('/login/agent', { phone: '+996 555 00 00 02' })
    expect(await screen.findByLabelText(ru.agentAuth.phone)).toHaveValue('+996 555 00 00 02')
  })

  it('Supabase не подключён: формы нет, есть объяснение', async () => {
    installFakeSupabase(null)
    open('/login/agent')
    expect(await screen.findByText(ru.auth.unavailable)).toBeInTheDocument()
    expect(screen.queryByLabelText(ru.agentAuth.phone)).not.toBeInTheDocument()
  })
})
