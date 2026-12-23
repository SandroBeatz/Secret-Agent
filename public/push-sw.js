// Пуши (#28). Подключается в service worker сборки (vite.config.ts, workbox.importScripts).
// Сервер присылает { title, body, url, tag }: текст без названий заведений и имён.

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Тайный гость', {
      body: data.body || '',
      icon: '/icon-192.png',
      tag: data.tag,
      data: { url: data.url || '/' },
    }),
  )
})

// Нажатие на пуш: открытое окно приложения переходит на нужный экран, иначе открываем новое.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const client = clients.find((c) => new URL(c.url).origin === self.location.origin)
      // Окно, которым этот service worker ещё не управляет, перейти не может: тогда новое окно.
      if (client) {
        return client
          .focus()
          .then((c) => c.navigate(url))
          .catch(() => self.clients.openWindow(url))
      }
      return self.clients.openWindow(url)
    }),
  )
})
