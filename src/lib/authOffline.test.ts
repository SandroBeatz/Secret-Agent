import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuthForTests, signOut, useAuth } from './auth'
import {
  cacheTasks,
  cachedTasks,
  pendingCount,
  queueAnswer,
  resetOfflineForTests,
  setOfflineUser,
} from './offline'
import type { AgentTask } from './agentTasks'

// Вход без сети (#21, решения #76, п. 8 и 10): пускаем того, кто уже входил на этом телефоне.

type Listener = (event: string, session: { user: { id: string } } | null) => void

const fake = vi.hoisted(() => ({
  listener: null as Listener | null,
  profileCalls: 0,
  profile: null as { data: unknown; error: unknown } | null,
  signOuts: 0,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    auth: {
      onAuthStateChange: (listener: Listener) => {
        fake.listener = listener
        return { data: { subscription: { unsubscribe: () => {} } } }
      },
      signOut: async () => {
        fake.signOuts += 1
        return { error: null }
      },
      getSession: async () => ({ data: { session: null }, error: null }),
    },
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => {
          fake.profileCalls += 1
          return fake.profile
        },
      }
      return query
    },
  }),
}))

const AGENT = 'agent-a'
const OTHER = 'agent-b'
const agentProfile = { role: 'agent', status: 'active', full_name: 'Агент Тестовый' }
const network = { data: null, error: { message: 'TypeError: Failed to fetch' } }

const online = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })

/** Открыть приложение с сессией этого пользователя и дождаться, чем кончится загрузка. */
async function openAs(id: string | null) {
  const hook = renderHook(() => useAuth())
  await waitFor(() => expect(fake.listener).not.toBeNull())
  act(() => fake.listener!('INITIAL_SESSION', id ? { user: { id } } : null))
  await waitFor(() => expect(hook.result.current.status).not.toBe('loading'))
  return hook
}

/** Агент однажды вошёл с сетью: аккаунт запомнен на телефоне. */
async function rememberAgent() {
  fake.profile = { data: agentProfile, error: null }
  const hook = await openAs(AGENT)
  expect(hook.result.current.status).toBe('signedIn')
  hook.unmount()
  resetAuthForTests()
  fake.listener = null
  fake.profileCalls = 0
}

beforeEach(() => {
  resetAuthForTests()
  resetOfflineForTests()
  online(true)
  fake.listener = null
  fake.profileCalls = 0
  fake.profile = null
  fake.signOuts = 0
})
afterEach(() => online(true))

describe('вход без сети (tester)', () => {
  it('с сетью: профиль читается, аккаунт запоминается', async () => {
    fake.profile = { data: agentProfile, error: null }
    const hook = await openAs(AGENT)
    expect(hook.result.current).toMatchObject({
      status: 'signedIn',
      account: { id: AGENT, role: 'agent', fullName: 'Агент Тестовый' },
    })
    expect(JSON.parse(localStorage.getItem('auth-account')!)).toMatchObject({ id: AGENT })
  })

  it('телефон без сети, тот же агент: пускаем по запомненному, профиль не запрашиваем', async () => {
    await rememberAgent()
    online(false)
    const hook = await openAs(AGENT)
    expect(hook.result.current).toMatchObject({
      status: 'signedIn',
      account: { id: AGENT, role: 'agent' },
    })
    expect(fake.profileCalls).toBe(0)
  })

  it('без сети, сессия другого человека: запомненный аккаунт не подходит, вход не открыт', async () => {
    await rememberAgent()
    online(false)
    fake.profile = network
    const hook = await openAs(OTHER)
    expect(hook.result.current.status).toBe('error')
  })

  it('сеть «есть», но профиль не загрузился из-за обрыва: тот же агент входит', async () => {
    await rememberAgent()
    fake.profile = network
    const hook = await openAs(AGENT)
    expect(hook.result.current).toMatchObject({ status: 'signedIn', account: { id: AGENT } })
    expect(fake.profileCalls).toBe(1)
  })

  it('профиль не загрузился, а запомненного нет: ошибка, а не вход', async () => {
    fake.profile = network
    const hook = await openAs(AGENT)
    expect(hook.result.current.status).toBe('error')
  })

  it('сессии нет (истекла) и сети нет: войти нельзя, даже если аккаунт запомнен', async () => {
    await rememberAgent()
    online(false)
    const hook = await openAs(null)
    expect(hook.result.current.status).toBe('signedOut')
  })

  it('вошедший агент читает свой черновик', async () => {
    setOfflineUser(AGENT)
    online(false)
    queueAnswer('g1', 'x1', { option_id: 'o1', not_applicable: false, note: null })
    setOfflineUser(null)
    await rememberAgent()
    const hook = await openAs(AGENT)
    expect(hook.result.current.status).toBe('signedIn')
    expect(pendingCount()).toBe(1)
  })

  it('выход: офлайн-хранилище агента и запомненный аккаунт стёрты, чужое осталось', async () => {
    setOfflineUser(OTHER)
    cacheTasks([{ id: 'g9', status: 'accepted' } as AgentTask])
    setOfflineUser(null)
    fake.profile = { data: agentProfile, error: null }
    await openAs(AGENT)
    online(false)
    queueAnswer('g1', 'x1', { option_id: 'o1', not_applicable: false, note: null })
    cacheTasks([{ id: 'g1', status: 'in_progress' } as AgentTask])
    expect(pendingCount()).toBe(1)
    await act(() => signOut())
    expect(fake.signOuts).toBe(1)
    expect(localStorage.getItem('auth-account')).toBeNull()
    expect(Object.keys(localStorage).filter((k) => k.startsWith(`offline:${AGENT}:`))).toEqual([])
    setOfflineUser(OTHER)
    expect(cachedTasks()).toHaveLength(1)
    // После выхода без сети тот же человек уже не входит по запомненному аккаунту.
    resetAuthForTests()
    fake.listener = null
    fake.profile = network
    const hook = await openAs(AGENT)
    expect(hook.result.current.status).toBe('error')
  })
})
