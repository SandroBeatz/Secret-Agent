import { describe, expect, it } from 'vitest'
import { readSupabaseEnv } from './env'

describe('readSupabaseEnv', () => {
  it('без настроек возвращает null', () => {
    expect(readSupabaseEnv({})).toBeNull()
    expect(
      readSupabaseEnv({ VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: ' ' }),
    ).toBeNull()
  })

  it('читает обе переменные', () => {
    expect(
      readSupabaseEnv({
        VITE_SUPABASE_URL: 'https://x.supabase.co',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'k',
      }),
    ).toEqual({ url: 'https://x.supabase.co', publishableKey: 'k' })
  })

  it('падает, если заполнена только одна', () => {
    expect(() => readSupabaseEnv({ VITE_SUPABASE_URL: 'https://x.supabase.co' })).toThrow()
  })
})
