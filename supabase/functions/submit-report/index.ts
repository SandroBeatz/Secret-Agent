// Отправка отчёта агентом (#23). Ключ service_role есть только здесь, в браузер он не попадает.
// Что делает функция — см. handler.ts.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler } from './handler.ts'

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
)

Deno.serve(createHandler(admin))
