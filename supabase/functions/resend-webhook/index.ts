// События доставки писем от Resend (#40). Секрет RESEND_WEBHOOK_SECRET — в Supabase Secrets,
// адрес функции указывается в Resend → Webhooks (события email.delivered, email.bounced,
// email.failed). Ключ service_role нужен только для venue_email_event: вызывает Resend, не человек.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler } from './handler.ts'

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
)

Deno.serve(
  createHandler({
    secret: Deno.env.get('RESEND_WEBHOOK_SECRET') || undefined,
    event: async (provider, event, detail) => {
      const { data, error } = await admin.rpc('venue_email_event', { provider, event, detail })
      if (error) throw new Error(error.message)
      return data === true
    },
  }),
)
