import '@fontsource-variable/manrope'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { routes } from './app/router'
import './i18n'
import { initTheme } from './lib/theme'
import './styles/global.css'

initTheme()

const root = document.getElementById('root')
if (!root) throw new Error('В index.html нет элемента #root')

createRoot(root).render(
  <StrictMode>
    <RouterProvider router={createBrowserRouter(routes)} />
  </StrictMode>,
)
