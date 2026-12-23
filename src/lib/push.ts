import { useEffect, useState, useSyncExternalStore } from 'react'
import { getSupabase } from './supabase'

// Пуши на этом устройстве (#28): разрешение, подписка, установка на экран «Домой».
// Отправляет пуши сервер (функция send-push), здесь только подписка браузера.

/** Открытый ключ VAPID — публичный по устройству Web Push. Закрытый живёт в Supabase Secrets. */
export const VAPID_PUBLIC_KEY =
  (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) ||
  'BKdfE7PRWzL2G2OxE55-oFN0II2tJf5J2FNIMYXEFyLrPHUevhxvCOQGSqpzfGGxXBha9sR6yDlD04AqwEx3DIc'

/**
 * install — iPhone в Safari: пуши заработают только после «На экран Домой» (iOS 16.4+).
 * default — можно спросить разрешение; enabled — подписка есть; denied — запрещено в браузере.
 */
export type PushState = 'unsupported' | 'install' | 'default' | 'denied' | 'enabled'

export function isIos(): boolean {
  const ua = navigator.userAgent
  // iPad с iPadOS 13+ представляется Mac-ом, но у него есть тач.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ?? null
}

export async function pushState(): Promise<PushState> {
  if (isIos() && !isStandalone()) return 'install'
  if (!supported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission === 'granted' && (await currentSubscription())) return 'enabled'
  return 'default'
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/')
  const raw = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

async function save(subscription: PushSubscription): Promise<boolean> {
  const json = subscription.toJSON()
  const { error } = await getSupabase().rpc('save_push_subscription', {
    endpoint: subscription.endpoint,
    p256dh: json.keys?.p256dh ?? '',
    auth_key: json.keys?.auth ?? '',
  })
  return !error
}

/** service worker может не успеть зарегистрироваться: ждём не дольше 10 секунд. */
function ready(): Promise<ServiceWorkerRegistration | null> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
  ])
}

/** Спросить разрешение и подписать устройство. Вызывать только по нажатию кнопки. */
export async function enablePush(): Promise<'enabled' | 'denied' | 'failed' | 'dismissed'> {
  if (!supported()) return 'failed'
  const permission = await Notification.requestPermission()
  if (permission === 'denied') return 'denied'
  // Окно разрешения закрыли без ответа: это не ошибка, спросим ещё раз по кнопке.
  if (permission !== 'granted') return 'dismissed'
  try {
    const registration = await ready()
    if (!registration) return 'failed'
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(VAPID_PUBLIC_KEY),
      }))
    return (await save(subscription)) ? 'enabled' : 'failed'
  } catch {
    return 'failed'
  }
}

/**
 * При входе: подписка этого устройства закрепляется за тем, кто вошёл. Если раньше на телефоне
 * работал другой человек, его пуши сюда больше не придут.
 */
export async function syncPush(): Promise<void> {
  try {
    if (!supported() || Notification.permission !== 'granted') return
    const subscription = await currentSubscription()
    if (subscription) await save(subscription)
  } catch {
    // Нет сети — закрепим при следующем входе.
  }
}

/** При выходе: пуши на это устройство больше не нужны. */
export async function forgetPush(): Promise<void> {
  try {
    if (!supported()) return
    const subscription = await currentSubscription()
    if (!subscription) return
    const { error } = await getSupabase().rpc('delete_push_subscription', {
      endpoint: subscription.endpoint,
    })
    // Без сети подписку браузера оставляем: при следующем входе она перейдёт к вошедшему.
    if (!error) await subscription.unsubscribe()
  } catch {
    // То же: подписка останется и перейдёт к тому, кто войдёт следующим.
  }
}

// ─── «Позже» и установка на Android ──────────────────────────────────────────

const LATER_KEY = 'push-later'

export function pushLater(): boolean {
  try {
    return localStorage.getItem(LATER_KEY) === '1'
  } catch {
    return false
  }
}

export function setPushLater() {
  try {
    localStorage.setItem(LATER_KEY, '1')
  } catch {
    // Не сохранилось — карточка появится снова после перезагрузки.
  }
}

interface InstallEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let installEvent: InstallEvent | null = null
const installListeners = new Set<() => void>()

/** Chrome на Android сообщает, что приложение можно установить. Слушаем с самого запуска. */
export function listenInstall() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installEvent = event as InstallEvent
    installListeners.forEach((l) => l())
  })
  window.addEventListener('appinstalled', () => {
    installEvent = null
    installListeners.forEach((l) => l())
  })
}

export function useCanInstall(): boolean {
  return useSyncExternalStore(
    (listener) => {
      installListeners.add(listener)
      return () => installListeners.delete(listener)
    },
    () => installEvent !== null,
  )
}

export async function install(): Promise<void> {
  const event = installEvent
  if (!event) return
  await event.prompt()
  await event.userChoice
  installEvent = null
  installListeners.forEach((l) => l())
}

/** Состояние пушей на этом устройстве; refresh — перечитать после нажатия. */
export function usePushState(): { state: PushState | null; refresh: () => void } {
  const [state, setState] = useState<PushState | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let alive = true
    void pushState().then((s) => {
      if (alive) setState(s)
    })
    return () => {
      alive = false
    }
  }, [version])
  return { state, refresh: () => setVersion((v) => v + 1) }
}
