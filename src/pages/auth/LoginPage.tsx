import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation } from 'react-router'
import { Button } from '../../components/Button'
import { TextField } from '../../components/Field'
import { LoadingState } from '../../components/States'
import { afterSignIn, signIn, useAuth, type AuthProblem } from '../../lib/auth'
import { focusFirstInvalid } from '../../lib/forms'
import { AuthLayout, AuthNotice } from './AuthLayout'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function LoginPage() {
  const { t } = useTranslation()
  const auth = useAuth()
  const location = useLocation()
  const routeState = location.state as { from?: unknown; email?: unknown } | null
  const from = routeState?.from
  const [email, setEmail] = useState(typeof routeState?.email === 'string' ? routeState.email : '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const [problem, setProblem] = useState<AuthProblem | null>(null)
  const [pending, setPending] = useState(false)

  if (auth.status === 'signedIn') {
    if (auth.recovery) return <Navigate to="/login/new-password" replace />
    return <Navigate to={afterSignIn(auth.account.role, from)} replace />
  }

  // Причина, по которой нас вывели (например, доступ отключили), видна до новой попытки.
  const shown = problem ?? (auth.status === 'signedOut' ? auth.problem : undefined)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    const value = email.trim()
    const next = {
      email: !value
        ? t('auth.emailRequired')
        : !EMAIL.test(value)
          ? t('auth.emailInvalid')
          : undefined,
      password: password ? undefined : t('auth.passwordRequired'),
    }
    setErrors(next)
    setProblem(null)
    if (next.email || next.password)
      return focusFirstInvalid(event.currentTarget as HTMLFormElement)
    setPending(true)
    const result = await signIn(value, password)
    setPending(false)
    setProblem(result)
  }

  return (
    <AuthLayout title={t('auth.title')}>
      {auth.status === 'loading' ? (
        <div className="auth-card">
          <LoadingState />
        </div>
      ) : (
        <form className="auth-card" onSubmit={submit} noValidate>
          <h1>{t('auth.title')}</h1>
          <p className="muted auth-lead">{t('auth.lead')}</p>
          {auth.status === 'unavailable' ? (
            <AuthNotice tone="error">{t('auth.unavailable')}</AuthNotice>
          ) : (
            <>
              <TextField
                label={t('auth.email')}
                type="email"
                name="email"
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                error={errors.email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setErrors((old) => ({ ...old, email: undefined }))
                }}
              />
              <TextField
                label={t('auth.password')}
                type="password"
                name="password"
                autoComplete="current-password"
                value={password}
                error={errors.password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setErrors((old) => ({ ...old, password: undefined }))
                }}
              />
              <Link className="auth-link" to="/login/reset" state={{ email: email.trim() }}>
                {t('auth.forgot')}
              </Link>
              {shown && <AuthNotice tone="error">{t(`auth.problems.${shown}`)}</AuthNotice>}
              <Button type="submit" size="lg" block loading={pending}>
                {t('auth.submit')}
              </Button>
            </>
          )}
          <p className="auth-hint">{t('auth.agentNote')}</p>
          <Link className="auth-link auth-link-start" to="/login/agent">
            {t('auth.agentLink')}
          </Link>
        </form>
      )}
    </AuthLayout>
  )
}
