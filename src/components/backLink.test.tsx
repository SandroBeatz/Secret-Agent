import { fireEvent, render, screen } from '@testing-library/react'
import { createBrowserRouter, Link, Outlet, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { previousHref, resetHistoryTrail, useHistoryTrail } from '../lib/historyTrail'
import { BackLink } from './BackLink'

function Layout() {
  useHistoryTrail()
  return <Outlet />
}

function setup(start: string, back = '/admin/review?tab=approved') {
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
              <BackLink to={back} label="К отчётам" />
            </>
          ),
        },
        { path: '/admin/payouts', element: <h1>Выплаты</h1> },
      ],
    },
  ])
  render(<RouterProvider router={router} />)
  return router
}

const idx = () => (window.history.state as { idx: number }).idx

async function openReport() {
  fireEvent.click(screen.getByRole('link', { name: 'Отчёт' }))
  await screen.findByRole('heading', { name: 'Отчёт' })
}

afterEach(() => {
  resetHistoryTrail()
  window.history.replaceState(null, '', '/')
})

describe('BackLink', () => {
  it('круглая кнопка: имя — куда ведёт, видна на любом экране', () => {
    setup('/admin/review/t1')
    const link = screen.getByRole('link', { name: 'К отчётам' })
    expect(link).toHaveClass('round-link', 'back-link')
    expect(link).toHaveAttribute('title', 'К отчётам')
    expect(link).toHaveAttribute('href', '/admin/review?tab=approved')
  })

  it('пришли из раздела — шаг назад по истории, а не новая запись', async () => {
    setup('/admin/review?tab=approved')
    const start = idx()
    await openReport()
    expect(idx()).toBe(start + 1)
    fireEvent.click(screen.getByRole('link', { name: 'К отчётам' }))
    await screen.findByRole('heading', { name: 'Очередь' })
    // Стопка [раздел, подстраница] стала [раздел]: «свайп назад» не вернёт на подстраницу.
    expect(idx()).toBe(start)
  })

  it('раздел тот же, параметры другие — тоже шаг назад: список таким, каким его оставили', async () => {
    setup('/admin/review')
    const start = idx()
    await openReport()
    fireEvent.click(screen.getByRole('link', { name: 'К отчётам' }))
    await screen.findByRole('heading', { name: 'Очередь' })
    expect(idx()).toBe(start)
    expect(window.location.search).toBe('')
  })

  it('пришли с другого экрана — подстраница заменяется разделом', async () => {
    const router = setup('/admin/payouts')
    const start = idx()
    await router.navigate('/admin/review/t1')
    await screen.findByRole('heading', { name: 'Отчёт' })
    fireEvent.click(screen.getByRole('link', { name: 'К отчётам' }))
    await screen.findByRole('heading', { name: 'Очередь' })
    // [выплаты, очередь]: на подстраницу жест не вернёт, а выплаты остались шагом назад.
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

describe('след истории', () => {
  it('лежит в sessionStorage: после перезагрузки «Назад» всё ещё знает прошлую запись', async () => {
    const router = setup('/admin/review')
    await openReport()
    const saved = JSON.parse(sessionStorage.getItem('history-trail')!) as Record<
      string,
      { href: string }
    >
    expect(Object.values(saved).map((e) => e.href)).toEqual(['/admin/review', '/admin/review/t1'])
    expect(previousHref(router.state.location.key)).toBe('/admin/review')
  })

  it('чужой след (ключ прошлой записи не совпал) не используется', async () => {
    const router = setup('/admin/review')
    await openReport()
    const saved = JSON.parse(sessionStorage.getItem('history-trail')!) as Record<
      string,
      { href: string; key: string; prev: string | null }
    >
    const [first] = Object.keys(saved)
    // Будто прошлую запись открыли заново в другой раз: её ключ уже другой.
    saved[first!]!.key = 'other'
    resetHistoryTrail()
    sessionStorage.setItem('history-trail', JSON.stringify(saved))
    expect(previousHref(router.state.location.key)).toBeNull()
  })

  it('у записи новой загрузки (пуш, адрес вручную) настоящий ключ, а не «default»', async () => {
    const router = setup('/admin/review')
    // Ключ «default» у каждой новой загрузки: записи разных загрузок по нему не отличить.
    await vi.waitFor(() => expect(router.state.location.key).not.toBe('default'))
    const saved = JSON.parse(sessionStorage.getItem('history-trail')!) as Record<
      string,
      { key: string }
    >
    expect(Object.values(saved).map((e) => e.key)).not.toContain('default')
  })

  it('испорченный след (не объект) не ломает кнопку', async () => {
    const router = setup('/admin/review')
    await openReport()
    resetHistoryTrail()
    sessionStorage.setItem('history-trail', 'null')
    expect(previousHref(router.state.location.key)).toBeNull()
  })
})
