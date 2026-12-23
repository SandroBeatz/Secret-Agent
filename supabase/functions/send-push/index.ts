// Отправка пушей (#28). Закрытый VAPID-ключ и секрет вызова есть только на сервере (Supabase Vault).
// Что делает функция — см. handler.ts.

import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'
import { createHandler, type Store } from './handler.ts'

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
)

// Ключи: из переменных окружения функции, иначе из Supabase Vault (push_config, только service_role).
const { data: vault } = await admin.rpc('push_config').maybeSingle<{
  vapid_public: string | null
  vapid_private: string | null
  hook_secret: string | null
}>()
const config = {
  publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? vault?.vapid_public ?? '',
  privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? vault?.vapid_private ?? '',
  secret: Deno.env.get('PUSH_HOOK_SECRET') ?? vault?.hook_secret ?? '',
}

if (config.publicKey && config.privateKey) {
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT') ?? 'https://navat-crm.vercel.app',
    config.publicKey,
    config.privateKey,
  )
}

const store: Store = {
  async notification(id) {
    const { data } = await admin
      .from('notifications')
      .select('id, user_id, type, payload')
      .eq('id', id)
      .maybeSingle()
    return data
  },
  async profile(id) {
    const { data } = await admin
      .from('profiles')
      .select('role, status, notify_prefs')
      .eq('id', id)
      .maybeSingle()
    return data
  },
  async subscriptions(userId) {
    const { data } = await admin
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('user_id', userId)
    return data ?? []
  },
  async removeSubscription(endpoint) {
    await admin.from('push_subscriptions').delete().eq('endpoint', endpoint)
  },
}

Deno.serve(
  createHandler(
    store,
    async (s, payload) => {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        // Сутки: телефон был выключен — пуш дойдёт, когда включат. Срочные — сразу.
        { TTL: 86400, urgency: 'high' },
      )
    },
    config.secret,
  ),
)
