import {
  AuthApiError,
  AuthRetryableFetchError,
  FunctionsFetchError,
  FunctionsHttpError,
} from '@supabase/supabase-js'
import type { UserRole } from '../app/nav'

export interface FakeProfile {
  role: UserRole
  status: 'active' | 'deactivated'
  full_name: string
  city_id?: string | null
}

interface Options {
  /** Кто уже вошёл при загрузке страницы. */
  signedInAs?: string | null
  /** Профили по id пользователя. */
  profiles?: Record<string, FakeProfile>
  /** Пароли по email: email → [id пользователя, пароль]. */
  accounts?: Record<string, [string, string]>
  /** Открыли ссылку из письма о сбросе пароля: первым придёт событие PASSWORD_RECOVERY. */
  recovery?: boolean
  /** Сеть недоступна: и вход, и чтение профиля падают. */
  offline?: boolean
  /** Чтение профиля ждёт releaseProfiles(): чтобы поймать момент «профиль ещё грузится». */
  holdProfiles?: boolean
  /** Падает только чтение профиля, вход проходит: сеть пропала после входа. */
  profileOffline?: boolean
  /** Ответ серверной функции agent-invite: статус и тело, или 'offline' — сети нет. */
  invite?: (body: Record<string, unknown>) => { status: number; body: unknown } | 'offline'
  /** Ссылки на пароль от админа: token_hash → id пользователя. Каждая работает один раз. */
  recoveryTokens?: Record<string, string>
}

type Listener = (event: string, session: { user: { id: string } } | null) => void

/** Поддельный клиент Supabase: только то, чем пользуется src/lib/auth.ts. */
export function fakeSupabase(options: Options = {}) {
  let session = options.signedInAs ? { user: { id: options.signedInAs } } : null
  const listeners = new Set<Listener>()
  const emit = (event: string) => listeners.forEach((l) => l(event, session))
  const calls = {
    signIn: 0,
    reset: [] as string[],
    updates: [] as string[],
    signOut: 0,
    invite: [] as Record<string, unknown>[],
  }
  const offline = () => new AuthRetryableFetchError('Failed to fetch', 0)
  let held: (() => void)[] = []

  const client = {
    calls,
    setOffline(value: boolean) {
      options.offline = value
    },
    setProfileOffline(value: boolean) {
      options.profileOffline = value
    },
    /** Отпустить все задержанные чтения профиля и больше не задерживать. */
    releaseProfiles() {
      options.holdProfiles = false
      const waiting = held
      held = []
      waiting.forEach((resume) => resume())
    },
    auth: {
      onAuthStateChange(listener: Listener) {
        listeners.add(listener)
        queueMicrotask(() => {
          if (options.recovery) listener('PASSWORD_RECOVERY', session)
          listener('INITIAL_SESSION', session)
        })
        return { data: { subscription: { unsubscribe: () => listeners.delete(listener) } } }
      },
      async getSession() {
        return { data: { session }, error: null }
      },
      async signInWithPassword({ email, password }: { email: string; password: string }) {
        calls.signIn++
        if (options.offline) return { data: { user: null, session: null }, error: offline() }
        const account = options.accounts?.[email]
        if (!account || account[1] !== password) {
          const error = new AuthApiError('Invalid login credentials', 400, 'invalid_credentials')
          return { data: { user: null, session: null }, error }
        }
        session = { user: { id: account[0] } }
        emit('SIGNED_IN')
        return { data: { user: session.user, session }, error: null }
      },
      async verifyOtp({ token_hash }: { token_hash: string; type: string }) {
        if (options.offline) return { data: { user: null, session: null }, error: offline() }
        const id = options.recoveryTokens?.[token_hash]
        if (!id) {
          const error = new AuthApiError('Token has expired or is invalid', 403, 'otp_expired')
          return { data: { user: null, session: null }, error }
        }
        delete options.recoveryTokens![token_hash]
        session = { user: { id } }
        emit('SIGNED_IN')
        return { data: { user: session.user, session }, error: null }
      },
      async signOut() {
        calls.signOut++
        session = null
        emit('SIGNED_OUT')
        return { error: null }
      },
      async resetPasswordForEmail(email: string) {
        if (options.offline) return { data: null, error: offline() }
        calls.reset.push(email)
        return { data: {}, error: null }
      },
      async updateUser({ password }: { password: string }) {
        if (options.offline) return { data: { user: null }, error: offline() }
        calls.updates.push(password)
        return { data: { user: session?.user ?? null }, error: null }
      },
    },
    functions: {
      async invoke(name: string, { body }: { body: Record<string, unknown> }) {
        if (name !== 'agent-invite') throw new Error(`Функция ${name} в подделке не описана`)
        calls.invite.push(body)
        const answer = options.invite?.(body) ?? { status: 500, body: { error: 'server_error' } }
        if (answer === 'offline') {
          return { data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) }
        }
        if (answer.status >= 400) {
          const response = new Response(JSON.stringify(answer.body), { status: answer.status })
          return { data: null, error: new FunctionsHttpError(response) }
        }
        return { data: answer.body, error: null }
      },
    },
    // Функции базы в этой подделке не описаны: доска куратора и дашборд получают пустой период
    // (без сообщения об ошибке, которое мешало бы проверкам входа), остальные — ошибку.
    async rpc(name: string) {
      if (name.startsWith('board_')) return { data: [], error: null }
      // Дашборд админа: периодов нет, экран показывает «Пока нечего показать».
      if (name === 'analytics_periods') return { data: [], error: null }
      return {
        data: null,
        error: { code: 'PGRST202', message: `Функция ${name} в подделке не описана` },
      }
    },
    from(table: string) {
      // Колокольчик (#27) и фильтры аналитики (#32): данных нет, любой запрос отдаёт пустой список.
      if (table === 'notifications' || table === 'cities' || table === 'brands') {
        const empty: Record<string, unknown> = {
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({ data: [], count: 0, error: null }).then(resolve),
        }
        for (const method of ['select', 'update', 'is', 'in', 'order', 'limit', 'eq']) {
          empty[method] = () => empty
        }
        return empty as never
      }
      if (table !== 'profiles') throw new Error(`Таблица ${table} в подделке не описана`)
      let id = ''
      const query = {
        select: () => query,
        eq: (_column: string, value: string) => {
          id = value
          return query
        },
        maybeSingle: async () => {
          if (options.holdProfiles) await new Promise<void>((resume) => held.push(resume))
          return options.offline || options.profileOffline
            ? { data: null, error: { message: 'Failed to fetch' } }
            : { data: options.profiles?.[id] ?? null, error: null }
        },
      }
      return query
    },
  }
  return client
}

export type FakeSupabase = ReturnType<typeof fakeSupabase>

export const ADMIN_ID = '00000000-0000-0000-0000-00000000000a'
export const CURATOR_ID = '00000000-0000-0000-0000-00000000000c'
export const AGENT_ID = '00000000-0000-0000-0000-00000000000e'
export const MANAGER_ID = '00000000-0000-0000-0000-00000000000f'
export const CITY_ADMIN_ID = '00000000-0000-0000-0000-0000000000ca'

export const PROFILES: Record<string, FakeProfile> = {
  [ADMIN_ID]: { role: 'admin', status: 'active', full_name: 'Админ' },
  [CURATOR_ID]: { role: 'curator', status: 'active', full_name: 'Куратор' },
  [AGENT_ID]: { role: 'agent', status: 'active', full_name: 'Агент' },
  [MANAGER_ID]: { role: 'manager', status: 'active', full_name: 'Управляющий' },
  [CITY_ADMIN_ID]: {
    role: 'city_admin',
    status: 'active',
    full_name: 'Админ города',
    city_id: '00000000-0000-0000-0000-0000000000c1',
  },
}
