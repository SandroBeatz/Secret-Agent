import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import { readSupabaseEnv } from './env'

let client: SupabaseClient<Database> | undefined

/** Единственная точка доступа к Supabase. Создаёт клиент при первом обращении. */
export function getSupabase(): SupabaseClient<Database> {
  if (!client) {
    const env = readSupabaseEnv(import.meta.env)
    if (!env) throw new Error('Supabase не подключён: заполните .env.local по образцу .env.example')
    client = createClient<Database>(env.url, env.publishableKey)
  }
  return client
}
