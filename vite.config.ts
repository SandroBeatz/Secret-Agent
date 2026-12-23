import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    react(),
    // Приложение открывается без сети (#21): оболочка и сборка лежат в кеше service worker.
    // Обновление ставится только по кнопке, чтобы не перезагрузить страницу посреди опросника.
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Нават · Тайный гость',
        short_name: 'Тайный гость',
        lang: 'ru',
        start_url: '/',
        display: 'standalone',
        background_color: '#EFEDE8',
        theme_color: '#EFEDE8',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/navat-mark.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2,png}'],
        // PDF отчёта заведению нужен только админу: агентам этот код не скачиваем.
        globIgnores: ['**/venuePdfAssets-*.js'],
        // Пуши (#28): приём и нажатие — в public/push-sw.js.
        importScripts: ['/push-sw.js'],
        navigateFallback: '/index.html',
        // Запросы к Supabase не кешируем: данные для офлайна хранит само приложение.
        navigateFallbackDenylist: [/^\/rest\//, /^\/auth\//, /^\/functions\//],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
  },
})
