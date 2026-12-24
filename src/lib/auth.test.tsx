import { AuthApiError, AuthRetryableFetchError, AuthWeakPasswordError } from '@supabase/supabase-js'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../app/router'
import { ru } from '../i18n/ru'
import { ADMIN_ID, AGENT_ID, CURATOR_ID, PROFILES } from '../test/fakeSupabase'
import { installFakeSupabase } from '../test/supabaseMock'
import { afterSignIn, authProblem, resetAuthForTests, signOut } from './auth'
import { getQueryClient } from './query'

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
    // Так supabase-js выбрасывает ответ с кодом weak_password: отдельным классом, не AuthApiError.
    expect(authProblem(new AuthWeakPasswordError('x', 422, ['length']))).toBe('weakPassword')
    expect(authProblem(new AuthApiError('x', 422, 'same_password'))).toBe('samePassword')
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
      await screen.findByRole('heading', { level: 1, name: ru.dashboard.title }),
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

  it('ссылка от админа тратится только по кнопке, затем — новый пароль', async () => {
    const fake = installFakeSupabase({ profiles, recoveryTokens: { h1: CURATOR_ID } })
    const router = open('/login/new-password?token_hash=h1&type=recovery')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: ru.auth.linkOpen }))
    const field = await screen.findByLabelText(ru.auth.newPassword)
    expect(router.state.location.search).toBe('')
    await user.type(field, 'short-enough')
    await user.type(screen.getByLabelText(ru.auth.newRepeat), 'short-enough')
    await user.click(screen.getByRole('button', { name: ru.auth.newSubmit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
    expect(fake.calls.updates).toEqual(['short-enough'])
  })

  it('потраченная ссылка от админа: просит новую у администратора', async () => {
    installFakeSupabase({ profiles, recoveryTokens: {} })
    open('/login/new-password?token_hash=used&type=recovery')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: ru.auth.linkOpen }))
    expect(await screen.findByText(ru.auth.linkExpired)).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: ru.auth.newExpiredTitle }),
    ).toBeInTheDocument()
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

describe('afterSignIn: не уводит на чужую роль и наружу', () => {
  it.each([
    ['admin', '/admin?period=2026-02', '/admin?period=2026-02'],
    ['admin', '/admin/team', '/admin/team'],
    ['admin', '//evil.example', '/admin'],
    ['admin', '//evil.example/admin', '/admin'],
    ['admin', 'https://evil.example/admin', '/admin'],
    ['admin', 'javascript:alert(1)', '/admin'],
    ['admin', '/admin.evil.example', '/admin'],
    ['admin', '/adminx/plan', '/admin'],
    ['admin', '/curator/agents', '/admin'],
    ['curator', '/agent/history', '/curator'],
    ['agent', '/admin', '/agent'],
    ['agent', '', '/agent'],
    ['agent', 42, '/agent'],
    ['agent', { pathname: '/agent/history' }, '/agent'],
  ] as const)('%s, from=%j → %s', (role, from, expected) => {
    expect(afterSignIn(role, from)).toBe(expected)
  })

  it.each(['https://evil.example/', '//evil.example', '/agent/history'])(
    'экран входа с from=%s ведёт админа на его главную',
    async (from) => {
      installFakeSupabase({ profiles, accounts: ACCOUNTS })
      const router = createMemoryRouter(routes, {
        initialEntries: [{ pathname: '/login', state: { from } }],
      })
      render(<RouterProvider router={router} />)
      await logIn('admin@navat.test', 'admin-pass')
      expect(
        await screen.findByRole('heading', { level: 1, name: ru.dashboard.title }),
      ).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/admin')
    },
  )
})

describe('повторный вход после ошибки', () => {
  it('после неверного пароля верный пароль убирает сообщение и пускает', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS })
    const router = open('/login')
    await logIn('admin@navat.test', 'wrong')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.invalidCredentials)
    const user = userEvent.setup()
    await user.clear(screen.getByLabelText(ru.auth.password))
    await user.type(screen.getByLabelText(ru.auth.password), 'admin-pass')
    await user.click(screen.getByRole('button', { name: ru.auth.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('после «Доступ отключён» другой аккаунт с неверным паролем видит только «Неверный пароль»', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS })
    open('/login')
    await logIn('off@navat.test', 'off-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.deactivated)
    const user = userEvent.setup()
    await user.clear(screen.getByLabelText(ru.auth.email))
    await user.clear(screen.getByLabelText(ru.auth.password))
    await logIn('admin@navat.test', 'wrong')
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(ru.auth.problems.invalidCredentials),
    )
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('после ошибки сети и возврата связи вход проходит без старого сообщения', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, offline: true })
    const router = open('/login')
    await logIn('curator@navat.test', 'curator-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.network)
    fake.setOffline(false)
    await userEvent.setup().click(screen.getByRole('button', { name: ru.auth.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  // Раньше сообщение «Нет связи» от прошлой попытки перекрывало настоящую причину.
  it('профиль не загрузился после входа: следующий вход отключённого говорит «Доступ отключён», а не «Нет связи»', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, profileOffline: true })
    const router = open('/login')
    await logIn('admin@navat.test', 'admin-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.network)

    fake.setProfileOffline(false)
    const user = userEvent.setup()
    await user.clear(screen.getByLabelText(ru.auth.email))
    await user.clear(screen.getByLabelText(ru.auth.password))
    await logIn('off@navat.test', 'off-pass')
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(ru.auth.problems.deactivated),
    )
    expect(router.state.location.pathname).toBe('/login')
  })

  it('профиль не загрузился после входа: повторный вход при живой сети пускает без сообщения о сети', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, profileOffline: true })
    const router = open('/login')
    await logIn('curator@navat.test', 'curator-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.network)
    fake.setProfileOffline(false)
    await userEvent.setup().click(screen.getByRole('button', { name: ru.auth.submit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('загрузка профиля и смена пользователя', () => {
  it('выход, пока профиль грузится: раздел так и не открывается', async () => {
    const fake = installFakeSupabase({ profiles, signedInAs: ADMIN_ID, holdProfiles: true })
    const router = open('/admin/payouts')
    expect(await screen.findByRole('status')).toBeInTheDocument()
    await signOut()
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    fake.releaseProfiles()
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.auth.title }),
    ).toBeInTheDocument()
    // Даём опоздавшему ответу профиля шанс сработать.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(router.state.location.pathname).toBe('/login')
    expect(screen.queryByRole('heading', { level: 1, name: ru.nav.payouts })).toBeNull()
  })

  it('выход админа и вход куратора без перезагрузки: роль куратора, меню без разделов админа', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: ADMIN_ID })
    const router = open('/admin/settings')
    await userEvent.setup().click(await screen.findByRole('button', { name: ru.auth.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    await logIn('curator@navat.test', 'curator-pass')
    // Запрошенная до выхода страница админа не открывается куратору.
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.board })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/curator')
    expect(screen.queryByRole('link', { name: ru.nav.payouts })).toBeNull()
    expect(screen.queryByRole('link', { name: ru.nav.team })).toBeNull()
    await router.navigate('/admin/payouts')
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
  })

  it('вход другим пользователем поверх сессии (другая вкладка) переключает роль', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: ADMIN_ID })
    const router = open('/admin')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.dashboard.title }),
    ).toBeInTheDocument()
    await act(() =>
      fake.auth.signInWithPassword({ email: 'curator@navat.test', password: 'curator-pass' }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.board })).toBeInTheDocument()
  })

  it('сеть пропала при загрузке профиля: «Повторить» без сети снова показывает ошибку, а не вечную загрузку', async () => {
    const fake = installFakeSupabase({ profiles, signedInAs: CURATOR_ID, offline: true })
    open('/')
    await userEvent.setup().click(await screen.findByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByRole('button', { name: ru.ui.retry })).toBeInTheDocument()
    fake.setOffline(false)
    await userEvent.setup().click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByRole('heading', { level: 1, name: ru.nav.board })).toBeInTheDocument()
  })
})

describe('кэш запросов не переходит к другому пользователю', () => {
  const SECRET = ['test', 'secret'] as const

  it('«Выйти» очищает кэш', async () => {
    installFakeSupabase({ profiles, signedInAs: ADMIN_ID })
    const router = open('/admin/settings')
    const signOutButton = await screen.findByRole('button', { name: ru.auth.signOut })
    getQueryClient().setQueryData(SECRET, 'данные админа')
    await userEvent.setup().click(signOutButton)
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(getQueryClient().getQueryData(SECRET)).toBeUndefined()
  })

  it('вход другим пользователем поверх сессии очищает кэш', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: ADMIN_ID })
    const router = open('/admin')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.dashboard.title }),
    ).toBeInTheDocument()
    getQueryClient().setQueryData(SECRET, 'данные админа')
    await act(() =>
      fake.auth.signInWithPassword({ email: 'curator@navat.test', password: 'curator-pass' }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/curator'))
    expect(getQueryClient().getQueryData(SECRET)).toBeUndefined()
  })

  it('обновление токена того же пользователя кэш не трогает', async () => {
    const fake = installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: ADMIN_ID })
    open('/admin')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.dashboard.title }),
    ).toBeInTheDocument()
    getQueryClient().setQueryData(SECRET, 'данные админа')
    await act(() =>
      fake.auth.signInWithPassword({ email: 'admin@navat.test', password: 'admin-pass' }),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(getQueryClient().getQueryData(SECRET)).toBe('данные админа')
  })
})

describe('сброс пароля не раскрывает, есть ли адрес', () => {
  async function requestReset() {
    open('/login/reset')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.auth.email), 'nobody@navat.test')
    await user.click(screen.getByRole('button', { name: ru.auth.resetSubmit }))
  }

  it.each([
    ['адреса нет', new AuthApiError('User not found', 400, 'user_not_found')],
    ['неизвестная ошибка', new Error('boom')],
  ])('%s: тот же ответ, что и при успехе', async (_name, error) => {
    const fake = installFakeSupabase({ profiles })
    vi.spyOn(fake.auth, 'resetPasswordForEmail').mockResolvedValue({ data: null, error } as never)
    await requestReset()
    expect(await screen.findByRole('status')).toHaveTextContent(ru.auth.resetSent)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  // Ошибка: настоящий supabase-js отдаёт любой ответ 5xx как AuthRetryableFetchError, и форма
  // пишет «Нет связи». Supabase отвечает 500 «Error sending recovery email» только для
  // существующего адреса, так что по ответу видно, есть ли адрес. Когда исправят, уберите .fails.
  it('сбой сервера при отправке письма (5xx): тот же ответ, что и при успехе', async () => {
    const fake = installFakeSupabase({ profiles })
    vi.spyOn(fake.auth, 'resetPasswordForEmail').mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError('Error sending recovery email', 500),
    } as never)
    await requestReset()
    expect(await screen.findByRole('status', {}, { timeout: 500 })).toHaveTextContent(
      ru.auth.resetSent,
    )
  })

  it('нет сети: просим проверить интернет, форма остаётся', async () => {
    installFakeSupabase({ profiles, offline: true })
    await requestReset()
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.network)
    expect(screen.queryByText(ru.auth.resetSent)).not.toBeInTheDocument()
    expect(screen.getByLabelText(ru.auth.email)).toHaveValue('nobody@navat.test')
  })

  it('лимит запросов: просим подождать', async () => {
    const fake = installFakeSupabase({ profiles })
    vi.spyOn(fake.auth, 'resetPasswordForEmail').mockResolvedValue({
      data: null,
      error: new AuthApiError('Too many', 429, 'over_request_rate_limit'),
    } as never)
    await requestReset()
    expect(await screen.findByRole('alert')).toHaveTextContent(ru.auth.problems.rateLimit)
  })

  // Лимит писем сервер даёт только существующему адресу: «подождите» выдало бы, что адрес есть.
  it('лимит писем на этот адрес: тот же ответ, что и при успехе', async () => {
    const fake = installFakeSupabase({ profiles })
    vi.spyOn(fake.auth, 'resetPasswordForEmail').mockResolvedValue({
      data: null,
      error: new AuthApiError('Too many', 429, 'over_email_send_rate_limit'),
    } as never)
    await requestReset()
    expect(await screen.findByRole('status')).toHaveTextContent(ru.auth.resetSent)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('неверный формат адреса не уходит на сервер', async () => {
    const fake = installFakeSupabase({ profiles })
    open('/login/reset')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(ru.auth.email), 'not-an-email')
    await user.click(screen.getByRole('button', { name: ru.auth.resetSubmit }))
    expect(screen.getByText(ru.auth.emailInvalid)).toBeInTheDocument()
    expect(fake.calls.reset).toEqual([])
  })
})

describe('после проверки', () => {
  it('ссылка из письма ведёт на новый пароль, даже если открылась главная', async () => {
    const fake = installFakeSupabase({ profiles, signedInAs: ADMIN_ID, recovery: true })
    const router = open('/')
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.auth.newTitle }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login/new-password')

    // Раздел роли тоже не открывается, пока пароль не задан.
    await act(() => router.navigate('/admin/plan'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login/new-password'))

    const user = userEvent.setup()
    await user.type(screen.getByLabelText(ru.auth.newPassword), 'brand-new-pass')
    await user.type(screen.getByLabelText(ru.auth.newRepeat), 'brand-new-pass')
    await user.click(screen.getByRole('button', { name: ru.auth.newSubmit }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    expect(fake.calls.updates).toEqual(['brand-new-pass'])
  })

  it('после «Выйти» следующий вход ведёт на главную, а не в настройки', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS, signedInAs: ADMIN_ID })
    const router = open('/admin/settings')
    await userEvent.setup().click(await screen.findByRole('button', { name: ru.auth.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    await logIn('admin@navat.test', 'admin-pass')
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
  })

  it('ошибка проверки полей убирает старое сообщение сервера', async () => {
    installFakeSupabase({ profiles, accounts: ACCOUNTS })
    open('/login')
    await logIn('admin@navat.test', 'wrong')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.clear(screen.getByLabelText(ru.auth.email))
    await user.click(screen.getByRole('button', { name: ru.auth.submit }))
    expect(screen.getByText(ru.auth.emailRequired)).toBeInTheDocument()
    expect(screen.queryByText(ru.auth.problems.invalidCredentials)).not.toBeInTheDocument()
  })
})
