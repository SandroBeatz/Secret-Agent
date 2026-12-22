import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { ErrorState, LoadingState } from '../components/States'
import { homeOf, retryAuth, useAuth } from '../lib/auth'
import type { Role } from './nav'

/**
 * Пускает в разделы роли только вошедшего с этой ролью. Остальных отправляет на вход
 * или на главную своей роли. Данные всё равно закрывает RLS: это лишь навигация.
 */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const auth = useAuth()
  const { pathname, search } = useLocation()

  switch (auth.status) {
    case 'loading':
      return (
        <main className="centered">
          <LoadingState />
        </main>
      )
    case 'error':
      return (
        <main className="centered">
          <ErrorState onRetry={() => void retryAuth()} />
        </main>
      )
    case 'signedIn':
      return auth.account.role === role ? (
        children
      ) : (
        <Navigate to={homeOf(auth.account.role)} replace />
      )
    default:
      return <Navigate to="/login" replace state={{ from: pathname + search }} />
  }
}

/** Корень сайта: вошедшего — на главную его роли, остальных — на вход. */
export function HomeRedirect() {
  const auth = useAuth()
  if (auth.status === 'loading') {
    return (
      <main className="centered">
        <LoadingState />
      </main>
    )
  }
  if (auth.status === 'error') {
    return (
      <main className="centered">
        <ErrorState onRetry={() => void retryAuth()} />
      </main>
    )
  }
  return <Navigate to={auth.status === 'signedIn' ? homeOf(auth.account.role) : '/login'} replace />
}
