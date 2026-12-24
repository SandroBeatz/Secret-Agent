import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { ErrorState, LoadingState } from '../components/States'
import { homeOf, retryAuth, useAuth, useCityAdmin } from '../lib/auth'
import { NotFoundPage } from '../pages/NotFoundPage'
import { routeRole, type Role } from './nav'

const NEW_PASSWORD = '/login/new-password'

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
      if (auth.recovery) return <Navigate to={NEW_PASSWORD} replace />
      if (routeRole(auth.account.role) !== role) {
        return <Navigate to={homeOf(auth.account.role)} replace />
      }
      return children
    default: {
      // После «Выйти» не запоминаем страницу: следующий вход ведёт на главную.
      const manual = auth.status === 'signedOut' && auth.manual
      return (
        <Navigate
          to={role === 'agent' ? '/login/agent' : '/login'}
          replace
          state={manual ? undefined : { from: pathname + search }}
        />
      )
    }
  }
}

/** Экран только админа сети (#42): админ города видит «Страница не найдена». */
export function NetworkOnly({ children }: { children: ReactNode }) {
  return useCityAdmin() ? <NotFoundPage /> : children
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
  if (auth.status !== 'signedIn') return <Navigate to="/login" replace />
  return <Navigate to={auth.recovery ? NEW_PASSWORD : homeOf(auth.account.role)} replace />
}
