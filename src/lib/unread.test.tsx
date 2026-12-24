import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markRead, useUnread } from './notifications'
import { clearQueryCache, getQueryClient } from './query'

// Счётчик непрочитанных на кэше запросов (PR #112, tester; SPEC разд. 10, #27).

const db = vi.hoisted(() => ({
  unread: 0,
  offline: false,
  countCalls: 0,
  updates: 0,
}))

// Счётчик берёт id пользователя для ключа кэша; вход здесь не нужен.
vi.mock('./auth', () => ({
  useAuth: () => ({ status: 'signedIn', account: { id: 'u1' } }),
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from: () => {
      let head = false
      const query: Record<string, unknown> = {
        select: (_c: string, opts?: { head?: boolean }) => {
          head = !!opts?.head
          return query
        },
        update: () => {
          db.updates++
          return query
        },
        is: () => query,
        in: () => query,
        then: (resolve: (v: unknown) => unknown) => {
          if (db.offline)
            return Promise.resolve({
              data: null,
              count: null,
              error: { message: 'TypeError: Failed to fetch' },
            }).then(resolve)
          if (head) db.countCalls++
          // Отметка прочитанного обнуляет счётчик.
          if (!head && db.updates) db.unread = 0
          return Promise.resolve({ data: [], count: db.unread, error: null }).then(resolve)
        },
      }
      return query
    },
  }),
}))

beforeEach(() => {
  db.unread = 0
  db.offline = false
  db.countCalls = 0
  db.updates = 0
})

describe('счётчик непрочитанных', () => {
  it('показывает число из базы', async () => {
    db.unread = 3
    const { result } = renderHook(() => useUnread())
    await waitFor(() => expect(result.current).toBe(3))
  })

  it('«Прочитать» обнуляет счётчик без ожидания минутного опроса', async () => {
    db.unread = 2
    const { result } = renderHook(() => useUnread())
    await waitFor(() => expect(result.current).toBe(2))
    await act(async () => {
      expect(await markRead(['n1'])).toBeNull()
    })
    await waitFor(() => expect(result.current).toBe(0))
    expect(db.countCalls).toBeGreaterThanOrEqual(2)
  })

  it('нет сети — прежнее число остаётся, а не сбрасывается в 0', async () => {
    db.unread = 5
    const { result } = renderHook(() => useUnread())
    await waitFor(() => expect(result.current).toBe(5))
    db.offline = true
    await act(() => getQueryClient().refetchQueries())
    expect(result.current).toBe(5)
  })

  it('опрос раз в минуту подхватывает новое уведомление', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      db.unread = 1
      const { result } = renderHook(() => useUnread())
      await waitFor(() => expect(result.current).toBe(1))
      db.unread = 4
      await act(() => vi.advanceTimersByTimeAsync(59_000))
      expect(result.current).toBe(1)
      await act(() => vi.advanceTimersByTimeAsync(2_000))
      await waitFor(() => expect(result.current).toBe(4))
    } finally {
      vi.useRealTimers()
    }
  })

  it('после смены пользователя число прежнего не показывается из кэша', async () => {
    db.unread = 7
    const first = renderHook(() => useUnread())
    await waitFor(() => expect(first.result.current).toBe(7))
    first.unmount()
    clearQueryCache()
    db.unread = 0
    // До ответа базы новому пользователю на значке 0, а не 7 прежнего.
    expect(getQueryClient().getQueryData(['notifications', 'unread'])).toBeUndefined()
    const second = renderHook(() => useUnread())
    expect(second.result.current).toBe(0)
    await waitFor(() => expect(db.countCalls).toBe(2))
    expect(second.result.current).toBe(0)
  })
})
