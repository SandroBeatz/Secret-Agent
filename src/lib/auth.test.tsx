import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../app/router'
import { ru } from '../i18n/ru'
import { ADMIN_ID, AGENT_ID, CURATOR_ID, PROFILES } from '../test/fakeSupabase'
import { installFakeSupabase } from '../test/supabaseMock'
import { afterSignIn, authProblem, resetAuthForTests } from './auth'

vi.mock('./supabase', () => import('../test/supabaseMock').then((m) => m.supabaseModule))

const ACCOUNTS: Record<string, [string, string]> = {
  'admin@navat.test': [ADMIN_ID, 'admin-pass'],
  'curator@navat.test': [CURATOR_ID, 'curator-pass'],
  'off@navat.test': ['off', 'off-pass'],
  'ghost@navat.test': ['ghost', 'ghost-pass'],
}
const profiles = {
  ...PROFILES,
  off: { role: 'curator' as const, status: 'deactivated' as const, full_name: 'Отключённый' },
}

function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

async function logIn(email: string, password: string) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText(ru.auth.email), email)
  await user.type(screen.getByLabelText(ru.auth.password), password)
  await user.click(screen.getByRole('button', { name: ru.auth.submit }))
}

beforeEach(() => resetAuthForTests())

describe('authProblem', () => {
  it('различает неверный пароль, сеть и лимит попыток', () => {
    expect(authProblem(new AuthApiError('x', 400, 'invalid_credentials'))).toBe(
      'invalidCredentials',
    )
    expect(authProblem(new AuthRetryableFetchError('x', 0))).toBe('network')
    expect(authProblem(new AuthApiError('x', 429, 'over_request_rate_limit'))).toBe('rateLimit')
    expect(authProblem(new AuthApiError('x', 422, 'weak_password'))).toBe('weakPassword')
    expect(authProblem(new Error('x'))).toBe('unknown')
  })
})

describe('afterSignIn', () => {
  it('возвращает на запрошенную страницу только своей роли', () => {
    expect(afterSignIn('admin', '/admin/plan')).toBe('/admin/plan')
    expect(afterSignIn('admin', '/admin')).toBe('/admin')
    expect(afterSignIn('curator', '/admin/plan')).toBe('/curator')
    expect(afterSignIn('curator', '/curatorx')).toBe('/curator')
    expect(afterSignIn('agent', 'https://evil.example')).toBe('/agent')
    expect(afterSignIn('agent', undefined)).toBe('/agent')
  })
})

describe('вход', () => {
  it('без входа раздел роли отправляет на экран входа', async () => {
    installFakeSupabase({ profiles })
    const router = open('/admin/plan')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.auth.title }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('после входа возвращает на запрошенную страницу', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS })
    const router = open('/admin/plan')
    await logIn('admin@navat.test', 'admin-pass')
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.plan })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin/plan')
  })

  it('куратор попадает на свою доску, а не в запрошенный раздел админа', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS })
    const router = open('/admin/plan')
    await logIn('curator@navat.test', 'curator-pass')
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.board })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/curator')
  })

  it('вошедший куратор не открывает разделы админа', async () => {
    installFakeSupabase({ profiles, signedInAs: CURATOR_ID })
    const router = open('/admin/payouts')
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.board })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/curator')
  })

  it('корень ведёт вошедшего на главную его роли', async () => {
    installFakeSupabase({ profiles, signedInAs: AGENT_ID })
    const router = open('/')
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.tasks })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/agent')
  })

  it('неверный пароль: понятная ошибка, остаёмся на входе', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS })
    open('/login')
    await logIn('admin@navat.test', 'wrong')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.invalidCredentials)
  })

  it('пустые поля подсвечиваются без запроса к серверу', async () => {
    const fake = installFakeSupabase({ profiles })
    open('/login')
    await userEvent.setup().click(await screen.findByRole('button', { name: ru.auth.submit }))
    expect(screen.getByText(ru.auth.emailRequired)).toBeInTheDocument()
    expect(screen.getByText(ru.auth.passwordRequired)).toBeInTheDocument()
    expect(fake.calls.signIn).toBe(0)
  })

  it('отключённого не пускает и сразу выводит', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS })
    const router = open('/login')
    await logIn('off@navat.test', 'off-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.deactivated)
    expect(fake.calls.signOut).toBe(1)
    expect(router.state.location.pathname).toBe('/login')
  })

  it('аккаунт без профиля (самостоятельная регистрация) не получает доступа', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS })
    open('/login')
    await logIn('ghost@navat.test', 'ghost-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.noProfile)
  })

  it('нет сети: сообщение про интернет', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS, offline: true })
    open('/login')
    await logIn('admin@navat.test', 'admin-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.network)
  })

  it('профиль не загрузился: ошибка с кнопкой «Повторить», после повтора пускает', async () => {
    const fake = installFakeSupabase({ profiles, signedInAs: ADMIN_ID, offline: true })
    open('/admin')
    const retry = await screen.findByRole('button', { name: ru.ui.retry })
    fake.setOffline(false)
    await userEvent.setup().click(retry)
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.nav.analytics }),
    ).toBeInTheDocument()
  })

  it('выход из настроек возвращает на экран входа', async () => {
    installFakeSupabase({ profiles, signedInAs: ADMIN_ID })
    const router = open('/admin/settings')
    await userEvent.setup().click(await screen.findByRole('button', { name: ru.auth.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('без подключённого Supabase экран входа объясняет, что не так', async () => {
    installFakeSupabase(null)
    open('/admin')
    expect(await screen.findByText(ru.auth.unavailable)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: ru.auth.submit })).not.toBeInTheDocument()
  })
})

describe('сброс пароля', () => {
  it('отправляет письмо и не говорит, есть ли такой адрес', async () => {
    const fake = installFakeSupabase({ profiles })
    open('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.auth.email), 'someone@navat.test')
    await user.click(screen.getByRole('link', { name: ru.auth.forgot }))
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.auth.resetTitle }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(ru.auth.email)).toHaveValue('someone@navat.test')
    await user.click(screen.getByRole('button', { name: ru.auth.resetSubmit }))
    expect(await screen.findByRole('status')).toHaveTextContent(ru.auth.resetSent)
    expect(fake.calls.reset).toEqual(['someone@navat.test'])
  })

  it('по ссылке из письма задаёт новый пароль и открывает свой раздел', async () => {
    const fake = installFakeSupabase({ profiles, signedInAs: CURATOR_ID })
    const router = open('/login/new-password')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.auth.newPassword), 'short')
    await user.click(screen.getByRole('button', { name: ru.auth.newSubmit }))
    expect(screen.getByText(ru.auth.newTooShort.replace('{{min}}', '8'))).toBeInTheDocument()

    await user.type(screen.getByLabelText(ru.auth.newPassword), '-enough')
    await user.type(screen.getByLabelText(ru.auth.newRepeat), 'other-one')
    await user.click(screen.getByRole('button', { name: ru.auth.newSubmit }))
    expect(screen.getByText(ru.auth.newMismatch)).toBeInTheDocument()

    await user.clear(screen.getByLabelText(ru.auth.newRepeat))
    await user.type(screen.getByLabelText(ru.auth.newRepeat), 'short-enough')
    await user.click(screen.getByRole('button', { name: ru.auth.newSubmit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
    expect(fake.calls.updates).toEqual(['short-enough'])
  })

  it('устаревшая ссылка: объясняет и предлагает запросить новую', async () => {
    installFakeSupabase({ profiles })
    open('/login/new-password')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.auth.newExpiredTitle }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: ru.auth.newRequest })).toHaveAttribute(
      'href',
      '/login/reset',
    )
  })
})
