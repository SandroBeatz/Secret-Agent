import '@fontsource-variable/manrope'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { routes } from './app/router'
import './i18n'
import { listenInstall } from './lib/push'
import { getQueryClient } from './lib/query'
import { initTheme } from './lib/theme'
import './styles/global.css'

initTheme()
// Кнопка «Установить» на Android (#28): событие приходит один раз, поэтому слушаем сразу.
listenInstall()

const root = document.getElementById('root')
if (!root) throw new Error('В index.html нет элемента #root')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={getQueryClient()}>
      <RouterProvider router={createBrowserRouter(routes)} />
    </QueryClientProvider>
  </StrictMode>,
)
