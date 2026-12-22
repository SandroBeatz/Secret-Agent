export interface SupabaseEnv {
  url: string
  publishableKey: string
}

/** Возвращает null, если проект Supabase ещё не подключён. Половина настроек — это ошибка. */
export function readSupabaseEnv(env: Record<string, unknown>): SupabaseEnv | null {
  const url = String(env.VITE_SUPABASE_URL ?? '').trim()
  const publishableKey = String(env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim()

  if (!url && !publishableKey) return null
  if (!url || !publishableKey) {
    throw new Error('Нужны обе переменные: VITE_SUPABASE_URL и VITE_SUPABASE_PUBLISHABLE_KEY')
  }
  return { url, publishableKey }
}
