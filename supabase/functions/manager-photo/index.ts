// Фото отчёта для управляющего заведения (#41). Что делает функция — см. handler.ts.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')!
const anon = Deno.env.get('SUPABASE_ANON_KEY')!
const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

Deno.serve(
  createHandler({
    report: (token, id) =>
      createClient(url, anon, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      }).rpc('manager_report', { report: id }),
    photo: async (id) => {
      const row = await service.from('photos').select('storage_path').eq('id', id).maybeSingle()
      if (row.error) throw row.error
      if (!row.data) return null
      const file = await service.storage.from('reports').download(row.data.storage_path)
      if (file.error) throw file.error
      return file.data
    },
  }),
)
