import { act, fireEvent, render, screen } from '@testing-library/react'
import { createBrowserRouter, Link, Outlet, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { useHistoryTrail } from '../lib/historyTrail'
import { BackLink } from './BackLink'

function Layout() {
  useHistoryTrail()
  return <Outlet />
}

function setup(start: string, back = '?tab=approved') {
  window.history.replaceState(null, '', start)
  const router = createBrowserRouter([
    {
      element: <Layout />,
      children: [
        {
          path: '/admin/review',
          element: (
            <>
              <h1>Очередь</h1>
              <Link to="/admin/review/t1">Отчёт</Link>
            </>
          ),
        },
        {
          path: '/admin/review/:id',
          element: (
            <>
              <h1>Отчёт</h1>
              <BackLink to={`/admin/review${back}`} label="К отчётам" />
            </>
          ),
        },
      ],
    },
  ])
  render(<RouterProvider router={router} />)
  return router
}

const idx = () => (window.history.state as { idx: number }).idx

afterEach(() => window.history.replaceState(null, '', '/'))

describe('BackLink', () => {
  it('круглая кнопка: имя — куда ведёт, видна на любом экране', () => {
    setup('/admin/review/t1')
    const link = screen.getByRole('link', { name: 'К отчётам' })
    expect(link).toHaveClass('round-link', 'back-link')
    expect(link).toHaveAttribute('title', 'К отчётам')
    expect(link).toHaveAttribute('href', '/admin/review?tab=approved')
  })

  it('пришли из раздела — шаг назад по истории, а не новая запись', async () => {
    window.history.replaceState(null, '', '/admin/review?tab=approved')
    setup('/admin/review?tab=approved')
    const start = idx()
    fireEvent.click(screen.getByRole('link', { name: 'Отчёт' }))
    await screen.findByRole('heading', { name: 'Отчёт' })
    expect(idx()).toBe(start + 1)
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'К отчётам' }))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await screen.findByRole('heading', { name: 'Очередь' })
    // Стопка [раздел, подстраница] стала [раздел]: «свайп назад» не вернёт на подстраницу.
    expect(idx()).toBe(start)
  })

  it('раздел был с другими параметрами — замена, а не шаг назад', async () => {
    setup('/admin/review', '?tab=approved')
    const start = idx()
    fireEvent.click(screen.getByRole('link', { name: 'Отчёт' }))
    await screen.findByRole('heading', { name: 'Отчёт' })
    fireEvent.click(screen.getByRole('link', { name: 'К отчётам' }))
    await screen.findByRole('heading', { name: 'Очередь' })
    expect(idx()).toBe(start + 1)
    expect(window.location.search).toBe('?tab=approved')
  })

  it('открыли по ссылке — подстраница заменяется разделом', async () => {
    setup('/admin/review/t1')
    const start = idx()
    fireEvent.click(screen.getByRole('link', { name: 'К отчётам' }))
    await screen.findByRole('heading', { name: 'Очередь' })
    expect(idx()).toBe(start)
    expect(window.location.search).toBe('?tab=approved')
  })
})
