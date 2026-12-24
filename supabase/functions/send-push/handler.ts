// Обработчик функции send-push (#28). Вызывает её база (триггер notifications_push) на каждое
// новое уведомление, если у получателя есть подписки. Клиент базы и отправка пуша передаются
// снаружи: так их можно подменить в тестах (handler.test.ts).
//
// POST { notification_id } с заголовком x-push-secret. Ответ: { sent, removed } или { error }.

import { ru } from '../../../src/i18n/ru.ts'
import {
  notificationHref,
  pushRole,
  shouldPush,
  type NotifyPrefs,
  type PushRole,
} from '../../../src/lib/pushRules.ts'

export interface Subscription {
  endpoint: string
  p256dh: string
  auth: string
}

/** Отправка одного пуша. Бросает ошибку со statusCode, если сервис пушей отказал. */
export type Send = (subscription: Subscription, payload: string) => Promise<void>

/** То, что нужно функции от клиента service_role. */
export interface Store {
  notification(
    id: string,
  ): Promise<{ id: string; user_id: string; type: string; payload: Record<string, unknown> } | null>
  profile(
    id: string,
  ): Promise<{ role: string; status: string; notify_prefs: NotifyPrefs | null } | null>
  subscriptions(userId: string): Promise<Subscription[]>
  removeSubscription(endpoint: string): Promise<void>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Что увидит человек: заголовок события и общий текст. Названий и имён на экране блокировки нет. */
export function pushMessage(
  role: PushRole,
  n: { id: string; type: string; payload: Record<string, unknown> },
) {
  const titles = ru.push.title as Record<string, string>
  return {
    title: titles[n.type] ?? ru.app.name,
    body: ru.push.body,
    url: notificationHref(role, n as never),
    tag: n.id,
  }
}

export function createHandler(store: Store, send: Send, secret: string) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    if (!secret || request.headers.get('x-push-secret') !== secret) {
      return reply(401, { error: 'unauthorized' })
    }
    let id: unknown
    try {
      id = ((await request.json()) as { notification_id?: unknown }).notification_id
    } catch {
      return reply(400, { error: 'bad_request' })
    }
    if (typeof id !== 'string' || !UUID.test(id)) return reply(400, { error: 'bad_request' })

    const note = await store.notification(id)
    if (!note) return reply(404, { error: 'not_found' })
    const profile = await store.profile(note.user_id)
    const role = profile && pushRole(profile.role)
    if (
      !profile ||
      !role ||
      profile.status !== 'active' ||
      !shouldPush(role, profile.notify_prefs, note.type)
    ) {
      return reply(200, { sent: 0, removed: 0 })
    }
    const message = JSON.stringify(pushMessage(role, note))
    let sent = 0
    let removed = 0
    for (const subscription of await store.subscriptions(note.user_id)) {
      try {
        await send(subscription, message)
        sent++
      } catch (error) {
        // Подписки больше нет (приложение удалили, разрешение отозвали): забываем её.
        const status = (error as { statusCode?: number } | null | undefined)?.statusCode
        if (status === 404 || status === 410) {
          await store.removeSubscription(subscription.endpoint)
          removed++
        }
      }
    }
    return reply(200, { sent, removed })
  }
}
