import {
  isAuthError,
  isAuthRetryableFetchError,
  isAuthWeakPasswordError,
  type Session,
} from '@supabase/supabase-js'
import { useSyncExternalStore } from 'react'
import { routeRole, type Role, type UserRole } from '../app/nav'
import { clearOffline, setOfflineUser } from './offline'
import { agentLoginEmail } from './phone'
import { forgetPush } from './push'
import { clearQueryCache } from './query'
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
  role: UserRole
  fullName: string
  /** Город админа города (#42); у остальных не нужен. */
  cityId?: string | null
}

export type AuthState =
  /** Сессия и профиль ещё загружаются. */
  | { status: 'loading' }
  /** Supabase не подключён: в окружении нет VITE_SUPABASE_*. */
  | { status: 'unavailable' }
  /** Не удалось загрузить профиль, например нет сети. */
  | { status: 'error' }
  /** manual — человек сам нажал «Выйти»: после входа не возвращаем его туда, откуда вышел. */
  | { status: 'signedOut'; problem?: AuthProblem; manual?: boolean }
  /** recovery — вошли по ссылке из письма о сбросе: сначала нужно задать новый пароль. */
  | { status: 'signedIn'; account: Account; recovery?: boolean }

let state: AuthState = { status: 'loading' }
const listeners = new Set<() => void>()
let started = false
/** Номер последней загрузки профиля: ответ устаревшей загрузки не перезаписывает новую. */
let generation = 0
/** Причина, по которой нас только что вывели. Показывается на экране входа до новой попытки. */
let exitProblem: AuthProblem | undefined
/** Выход по кнопке «Выйти». */
let manualExit = false
/** Пришло событие PASSWORD_RECOVERY: пока пароль не сменён, пускаем только на экран нового пароля. */
let recovery = false

/** Чьи данные сейчас в кэше запросов. */
let cacheOwner: string | null = null

function setState(next: AuthState) {
  state = next
  // Кэш запросов принадлежит одному человеку: вышел или вошёл другой — очищаем. Загрузка и
  // ошибка профиля владельца не меняют (повтор после сбоя сети — тот же человек).
  const owner =
    next.status === 'signedIn'
      ? next.account.id
      : next.status === 'loading' || next.status === 'error'
        ? cacheOwner
        : null
  if (owner !== cacheOwner) {
    cacheOwner = owner
    clearQueryCache()
  }
  // Офлайн-черновик у каждого агента свой (#21).
  setOfflineUser(next.status === 'signedIn' ? next.account.id : null)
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
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') recovery = true
    // Внутри обработчика нельзя ждать других вызовов Supabase: клиент держит блокировку.
    setTimeout(() => void resolveSession(session), 0)
  })
  // Без сети supabase-js долго пытается обновить истёкший токен, прежде чем сообщить о сессии.
  // Агента, который уже входил на этом телефоне, пускаем сразу.
  const known = isOffline() ? rememberedAccount(storedSessionUser() ?? '') : null
  if (known) {
    waitForNetwork()
    setState({ status: 'signedIn', account: known })
  }
}

async function resolveSession(session: Session | null) {
  const current = ++generation
  if (!session) {
    // Без сети supabase-js не может обновить истёкший токен и присылает «нет сессии», хотя
    // сессия в хранилище жива. Агента, который уже входил на этом телефоне, пускаем офлайн:
    // токен обновится, когда вернётся сеть, а окончательный отказ сервера выведет его.
    const known = isOffline() ? rememberedAccount(storedSessionUser() ?? '') : null
    if (known) {
      waitForNetwork()
      return setState({ status: 'signedIn', account: known })
    }
    recovery = false
    setState({ status: 'signedOut', problem: exitProblem, manual: manualExit || undefined })
    return
  }
  // Обновление токена приходит каждый час: профиль того же человека не перечитываем.
  if (state.status === 'signedIn' && state.account.id === session.user.id) {
    if (recovery && !state.recovery) setState({ ...state, recovery: true })
    return
  }

  // Телефон без сети: не ждём повторов запроса профиля, пускаем того, кто уже входил здесь.
  const known = isOffline() ? rememberedAccount(session.user.id) : null
  if (known) return setState({ status: 'signedIn', account: known })

  const { data, error } = await getSupabase()
    .from('profiles')
    .select('role, status, full_name, city_id')
    .eq('id', session.user.id)
    .maybeSingle()
  if (current !== generation) return

  if (error) {
    // Без сети пускаем того, кто уже входил на этом телефоне: агент работает в зале офлайн.
    const known = rememberedAccount(session.user.id)
    setState(known ? { status: 'signedIn', account: known } : { status: 'error' })
  } else if (!data || data.status === 'deactivated') {
    // Нет профиля — значит, аккаунт создан мимо приглашения. Отключённому вход закрыт.
    exitProblem = data ? 'deactivated' : 'noProfile'
    await getSupabase().auth.signOut({ scope: 'local' })
    setState({ status: 'signedOut', problem: exitProblem })
  } else {
    const account: Account = {
      id: session.user.id,
      role: data.role,
      fullName: data.full_name,
      cityId: data.role === 'city_admin' ? data.city_id : null,
    }
    rememberAccount(account)
    setState({
      status: 'signedIn',
      account,
      recovery: recovery || undefined,
    })
  }
}

const ACCOUNT_KEY = 'auth-account'

function isOffline() {
  return typeof navigator !== 'undefined' && !navigator.onLine
}

/** Чья сессия лежит в хранилище supabase-js (с refresh-токеном), даже если токен доступа истёк. */
function storedSessionUser(): string | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i)
      if (!name || !/^sb-.+-auth-token$/.test(name)) continue
      const stored = JSON.parse(localStorage.getItem(name) ?? 'null') as {
        refresh_token?: string
        user?: { id?: string }
      } | null
      if (stored?.refresh_token && stored.user?.id) return stored.user.id
    }
  } catch {
    // Хранилище закрыто или испорчено: считаем, что сессии нет.
  }
  return null
}

let waiting = false

/** Вернулась сеть — обновляем токен; supabase-js сам сообщит о входе или окончательном выходе. */
function waitForNetwork() {
  if (waiting || typeof window === 'undefined') return
  waiting = true
  window.addEventListener(
    'online',
    () => {
      waiting = false
      void getSupabase()
        .auth.getSession()
        .then(({ data }) => {
          if (data.session) void resolveSession(data.session)
        })
    },
    { once: true },
  )
}

function rememberAccount(account: Account | null) {
  try {
    // Без сети работает только агент (#21): аккаунты куратора и админа не запоминаем.
    if (account?.role === 'agent') localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account))
    else localStorage.removeItem(ACCOUNT_KEY)
  } catch {
    // Хранилище закрыто: без сети просто не войдём.
  }
}

function rememberedAccount(id: string): Account | null {
  try {
    const account = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as Account | null
    return account?.id === id ? account : null
  } catch {
    return null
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
  // supabase-js выбрасывает часть ответов сервера отдельными классами (AuthWeakPasswordError и др.),
  // поэтому смотрим на код любой ошибки Auth, а не только AuthApiError.
  if (isAuthWeakPasswordError(error)) return 'weakPassword'
  if (isAuthError(error)) {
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
  manualExit = false
  // Старое сообщение и прошлая ошибка загрузки профиля не должны стать ответом на эту попытку.
  if (state.status === 'signedOut' || state.status === 'error') setState({ status: 'signedOut' })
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

/** Вход агента: телефон превращается в технический email (см. src/lib/phone.ts). */
export function signInAgent(phone: string, password: string): Promise<AuthProblem | null> {
  return signIn(agentLoginEmail(phone), password)
}

export async function signOut() {
  exitProblem = undefined
  manualExit = true
  // Выход по кнопке: забываем всё, что хранилось на телефоне для работы без сети.
  clearOffline()
  rememberAccount(null)
  clearQueryCache()
  // Пуши этого устройства больше не для него (#28). Пока ещё есть сессия, удаляем подписку.
  await forgetPush()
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
  // Повторное письмо на существующий адрес сервер отклоняет (не чаще раза в минуту), а на
  // несуществующий отвечает «ок». Чтобы по форме нельзя было проверить адрес, это тоже успех.
  if (isAuthError(error) && error.code === 'over_email_send_rate_limit') return null
  // Ответ 5xx («письмо не ушло») сервер даёт только для существующего адреса. supabase-js
  // считает его сетевой ошибкой, а мы — успехом: про сеть говорим, лишь если ответа не было.
  if (isAuthRetryableFetchError(error) && error.status >= 500) return null
  const problem = authProblem(error)
  return problem === 'network' || problem === 'rateLimit' ? problem : null
}

export const MIN_PASSWORD_LENGTH = 8

/**
 * Ссылка на пароль, которую админ передал куратору: токен тратится только здесь, по нажатию.
 * Вход по ней — восстановление: дальше пускаем только на экран нового пароля.
 */
export async function openRecoveryLink(tokenHash: string): Promise<AuthProblem | 'expired' | null> {
  recovery = true
  const { error } = await getSupabase().auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
  if (!error) return null
  recovery = false
  const problem = authProblem(error)
  return problem === 'network' || problem === 'rateLimit' ? problem : 'expired'
}

export async function setNewPassword(password: string): Promise<AuthProblem | null> {
  const { error } = await getSupabase().auth.updateUser({ password })
  if (error) return authProblem(error)
  recovery = false
  if (state.status === 'signedIn' && state.recovery) setState({ ...state, recovery: undefined })
  return null
}

/** Имя сменили в настройках: шапки и меню показывают новое без перезагрузки. */
export function renameAccount(fullName: string) {
  if (state.status !== 'signedIn') return
  const account = { ...state.account, fullName }
  rememberAccount(account)
  setState({ ...state, account })
}

/** Главный экран роли. */
export function homeOf(role: UserRole): string {
  return `/${routeRole(role)}`
}

/**
 * Вошёл админ города (#42): в разделах админа нет сетевого (города, бренды, категории,
 * правка опросников, админы городов, сравнение городов), фильтры города не нужны.
 */
export function useCityAdmin(): boolean {
  const auth = useAuth()
  return auth.status === 'signedIn' && auth.account.role === 'city_admin'
}

/** Роль для подписи в разделах роли: у админа города в разделах админа — «Админ города». */
export function useShownRole(role: Role): UserRole {
  const cityAdmin = useCityAdmin()
  return role === 'admin' && cityAdmin ? 'city_admin' : role
}

/** Куда вернуть после входа: на запрошенную страницу, если она своей роли, иначе на главную. */
export function afterSignIn(role: UserRole, from: unknown): string {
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
  manualExit = false
  recovery = false
  waiting = false
  cacheOwner = null
  listeners.clear()
}
