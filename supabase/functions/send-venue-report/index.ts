// Письмо с отчётом заведению (#40). Секреты в Supabase Secrets: RESEND_API_KEY, RESEND_FROM
// («Нават <reports@домен>», домен подтверждён в Resend) и на тестовом стенде
// EMAIL_TEST_RECIPIENT — тогда реальным управляющим ничего не уходит.
// Запросы к базе и хранилищу идут от имени пользователя. Что делает функция — см. handler.ts.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')!
const anon = Deno.env.get('SUPABASE_ANON_KEY')!

Deno.serve(
  createHandler({
    db: (token) => {
      const client = createClient(url, anon, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      })
      return {
        rpc: (fn, args) => client.rpc(fn, args),
        download: async (path) => {
          const { data, error } = await client.storage.from('venue-pdfs').download(path)
          return error || !data ? null : new Uint8Array(await data.arrayBuffer())
        },
      }
    },
    apiKey: Deno.env.get('RESEND_API_KEY') || undefined,
    from: Deno.env.get('RESEND_FROM') || undefined,
    testRecipient: Deno.env.get('EMAIL_TEST_RECIPIENT') || undefined,
    fetch,
  }),
)
