import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import type { Role } from '../app/nav'

export interface FakeProfile {
  role: Role
  status: 'active' | 'deactivated'
  full_name: string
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
}

type Listener = (event: string, session: { user: { id: string } } | null) => void

/** Поддельный клиент Supabase: только то, чем пользуется src/lib/auth.ts. */
export function fakeSupabase(options: Options = {}) {
  let session = options.signedInAs ? { user: { id: options.signedInAs } } : null
  const listeners = new Set<Listener>()
  const emit = (event: string) => listeners.forEach((l) => l(event, session))
  const calls = { signIn: 0, reset: [] as string[], updates: [] as string[], signOut: 0 }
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
    from(table: string) {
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

export const PROFILES: Record<string, FakeProfile> = {
  [ADMIN_ID]: { role: 'admin', status: 'active', full_name: 'Админ' },
  [CURATOR_ID]: { role: 'curator', status: 'active', full_name: 'Куратор' },
  [AGENT_ID]: { role: 'agent', status: 'active', full_name: 'Агент' },
}
