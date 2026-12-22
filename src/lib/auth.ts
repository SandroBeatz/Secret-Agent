import { isAuthApiError, isAuthRetryableFetchError, type Session } from '@supabase/supabase-js'
import { useSyncExternalStore } from 'react'
import type { Role } from '../app/nav'
import { getSupabase } from './supabase'

/** Почему пользователь не вошёл или вход не удался. Текст для каждого — в ru.ts, `auth.problems`. */
export type AuthProblem =
  | 'invalidCredentials'
  | 'deactivated'
  | 'noProfile'
  | 'network'
  | 'rateLimit'
  | 'weakPassword'
  | 'samePassword'
  | 'unknown'

export interface Account {
  id: string
  role: Role
  fullName: string
}

export type AuthState =
  /** Сессия и профиль ещё загружаются. */
  | { status: 'loading' }
  /** Supabase не подключён: в окружении нет VITE_SUPABASE_*. */
  | { status: 'unavailable' }
  /** Не удалось загрузить профиль, например нет сети. */
  | { status: 'error' }
  | { status: 'signedOut'; problem?: AuthProblem }
  | { status: 'signedIn'; account: Account }

let state: AuthState = { status: 'loading' }
const listeners = new Set<() => void>()
let started = false
/** Номер последней загрузки профиля: ответ устаревшей загрузки не перезаписывает новую. */
let generation = 0
/** Причина, по которой нас только что вывели. Показывается на экране входа до новой попытки. */
let exitProblem: AuthProblem | undefined

function setState(next: AuthState) {
  state = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Состояние входа. Подписка на Supabase запускается при первом обращении. */
export function useAuth(): AuthState {
  startAuth()
  return useSyncExternalStore(subscribe, () => state)
}

export function startAuth() {
  if (started) return
  started = true
  let supabase
  try {
    supabase = getSupabase()
  } catch {
    setState({ status: 'unavailable' })
    return
  }
  supabase.auth.onAuthStateChange((_event, session) => {
    // Внутри обработчика нельзя ждать других вызовов Supabase: клиент держит блокировку.
    setTimeout(() => void resolveSession(session), 0)
  })
}

async function resolveSession(session: Session | null) {
  const current = ++generation
  if (!session) {
    setState({ status: 'signedOut', problem: exitProblem })
    return
  }
  // Обновление токена приходит каждый час: профиль того же человека не перечитываем.
  if (state.status === 'signedIn' && state.account.id === session.user.id) return

  const { data, error } = await getSupabase()
    .from('profiles')
    .select('role, status, full_name')
    .eq('id', session.user.id)
    .maybeSingle()
  if (current !== generation) return

  if (error) {
    setState({ status: 'error' })
  } else if (!data || data.status === 'deactivated') {
    // Нет профиля — значит, аккаунт создан мимо приглашения. Отключённому вход закрыт.
    exitProblem = data ? 'deactivated' : 'noProfile'
    await getSupabase().auth.signOut({ scope: 'local' })
    setState({ status: 'signedOut', problem: exitProblem })
  } else {
    setState({
      status: 'signedIn',
      account: { id: session.user.id, role: data.role, fullName: data.full_name },
    })
  }
}

/** Повторить загрузку профиля после ошибки сети. */
export async function retryAuth() {
  setState({ status: 'loading' })
  const { data } = await getSupabase().auth.getSession()
  await resolveSession(data.session)
}

export function authProblem(error: unknown): AuthProblem {
  if (isAuthRetryableFetchError(error)) return 'network'
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'network'
  if (isAuthApiError(error)) {
    switch (error.code) {
      case 'invalid_credentials':
        return 'invalidCredentials'
      case 'weak_password':
        return 'weakPassword'
      case 'same_password':
        return 'samePassword'
      case 'user_banned':
        return 'deactivated'
    }
    if (error.status === 429) return 'rateLimit'
  }
  return 'unknown'
}

/** Вход по email и паролю. Возвращает причину отказа или null, если вошли. */
export async function signIn(email: string, password: string): Promise<AuthProblem | null> {
  exitProblem = undefined
  if (state.status === 'signedOut') setState({ status: 'signedOut' })
  const { data, error } = await getSupabase().auth.signInWithPassword({ email, password })
  if (error) return authProblem(error)
  // Профиль загрузит подписка на вход: ждём, чем она закончится.
  const settled = await waitFor(
    (s) =>
      (s.status === 'signedIn' && s.account.id === data.user.id) ||
      (s.status === 'signedOut' && s.problem !== undefined) ||
      s.status === 'error',
  )
  if (settled.status === 'signedIn') return null
  if (settled.status === 'signedOut') return settled.problem ?? 'unknown'
  return 'network'
}

function waitFor(done: (s: AuthState) => boolean): Promise<AuthState> {
  return new Promise((resolve) => {
    if (done(state)) return resolve(state)
    const unsubscribe = subscribe(() => {
      if (!done(state)) return
      unsubscribe()
      resolve(state)
    })
  })
}

export async function signOut() {
  exitProblem = undefined
  await getSupabase().auth.signOut({ scope: 'local' })
}

/**
 * Письмо со ссылкой для нового пароля. Есть ли такой адрес, не сообщаем:
 * иначе по форме можно перебирать, кто работает в компании.
 */
export async function requestPasswordReset(email: string): Promise<AuthProblem | null> {
  const { error } = await getSupabase().auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/login/new-password`,
  })
  if (!error) return null
  const problem = authProblem(error)
  return problem === 'network' || problem === 'rateLimit' ? problem : null
}

export const MIN_PASSWORD_LENGTH = 8

export async function setNewPassword(password: string): Promise<AuthProblem | null> {
  const { error } = await getSupabase().auth.updateUser({ password })
  return error ? authProblem(error) : null
}

/** Главный экран роли. */
export function homeOf(role: Role): string {
  return `/${role}`
}

/** Куда вернуть после входа: на запрошенную страницу, если она своей роли, иначе на главную. */
export function afterSignIn(role: Role, from: unknown): string {
  const home = homeOf(role)
  if (typeof from !== 'string') return home
  return from === home || from.startsWith(`${home}/`) || from.startsWith(`${home}?`) ? from : home
}

/** Только для тестов: вернуть модуль в исходное состояние. */
export function resetAuthForTests() {
  state = { status: 'loading' }
  started = false
  generation = 0
  exitProblem = undefined
  listeners.clear()
}
