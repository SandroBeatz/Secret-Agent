// ИИ-резюме отчёта заведению (#39). Ключ OpenAI есть только здесь (Supabase Secrets:
// OPENAI_API_KEY, по желанию OPENAI_MODEL). Запросы к базе идут от имени пользователя.
// Что делает функция — см. handler.ts.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')!
const anon = Deno.env.get('SUPABASE_ANON_KEY')!

Deno.serve(
  createHandler({
    db: (token) =>
      createClient(url, anon, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    apiKey: Deno.env.get('OPENAI_API_KEY') || undefined,
    model: Deno.env.get('OPENAI_MODEL') || 'gpt-6.3-astra',
    fetch,
  }),
)
