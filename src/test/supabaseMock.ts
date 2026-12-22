import { fakeSupabase, type FakeSupabase } from './fakeSupabase'

/**
 * Подмена src/lib/supabase в тестах. В файле теста:
 *   vi.mock('../lib/supabase', () => import('../test/supabaseMock').then((m) => m.supabaseModule))
 */
const holder: { client: FakeSupabase | null } = { client: null }

export const supabaseModule = {
  getSupabase: () => {
    if (!holder.client) throw new Error('Supabase не подключён')
    return holder.client
  },
}

/** Новый поддельный клиент для теста. Без аргумента — Supabase не подключён. */
export function installFakeSupabase(options?: Parameters<typeof fakeSupabase>[0] | null) {
  holder.client = options === null ? null : fakeSupabase(options)
  return holder.client as FakeSupabase
}
