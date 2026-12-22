import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation } from 'react-router'
import { Button } from '../../components/Button'
import { TextField } from '../../components/Field'
import { LoadingState } from '../../components/States'
import { afterSignIn, signInAgent, useAuth, type AuthProblem } from '../../lib/auth'
import { normalizePhone } from '../../lib/phone'
import { focusFirstInvalid } from '../../lib/forms'
import { AuthLayout, AuthNotice } from './AuthLayout'

/** Вход агента по телефону и паролю (макет AgentLogin). */
export function AgentLoginPage() {
  const { t } = useTranslation()
  const auth = useAuth()
  const location = useLocation()
  const routeState = location.state as { from?: unknown; phone?: unknown; saved?: unknown } | null
  const [phone, setPhone] = useState(typeof routeState?.phone === 'string' ? routeState.phone : '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ phone?: string; password?: string }>({})
  const [problem, setProblem] = useState<AuthProblem | null>(null)
  const [pending, setPending] = useState(false)

  if (auth.status === 'signedIn') {
    if (auth.recovery) return <Navigate to="/login/new-password" replace />
    return <Navigate to={afterSignIn(auth.account.role, routeState?.from)} replace />
  }

  const shown = problem ?? (auth.status === 'signedOut' ? auth.problem : undefined)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    const normalized = normalizePhone(phone)
    const next = {
      phone: normalized ? undefined : t('agentAuth.phoneInvalid'),
      password: password ? undefined : t('auth.passwordRequired'),
    }
    setErrors(next)
    setProblem(null)
    if (!normalized || next.password)
      return focusFirstInvalid(event.currentTarget as HTMLFormElement)
    setPending(true)
    const result = await signInAgent(normalized, password)
    setPending(false)
    setProblem(result)
  }

  return (
    <AuthLayout title={t('agentAuth.title')}>
      {auth.status === 'loading' ? (
        <div className="auth-card">
          <LoadingState />
        </div>
      ) : (
        <form className="auth-card" onSubmit={submit} noValidate>
          <h1>{t('agentAuth.title')}</h1>
          <p className="muted auth-lead">{t('agentAuth.lead')}</p>
          {auth.status === 'unavailable' ? (
            <AuthNotice tone="error">{t('auth.unavailable')}</AuthNotice>
          ) : (
            <>
              <TextField
                label={t('agentAuth.phone')}
                type="tel"
                name="phone"
                autoComplete="username"
                inputMode="tel"
                value={phone}
                error={errors.phone}
                onChange={(e) => {
                  setPhone(e.target.value)
                  setErrors((old) => ({ ...old, phone: undefined }))
                }}
              />
              <TextField
                label={t('agentAuth.password')}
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
              <p className="auth-hint">{t('agentAuth.forgot')}</p>
              {routeState?.saved === true && !shown && (
                <AuthNotice tone="info">{t('agentAuth.saved')}</AuthNotice>
              )}
              {shown && (
                <AuthNotice tone="error">
                  {shown === 'invalidCredentials'
                    ? t('agentAuth.invalidCredentials')
                    : t(`auth.problems.${shown}`)}
                </AuthNotice>
              )}
              <Button type="submit" size="lg" block loading={pending}>
                {t('agentAuth.submit')}
              </Button>
            </>
          )}
          <Link className="auth-link auth-link-start" to="/login">
            {t('agentAuth.staffLink')}
          </Link>
        </form>
      )}
    </AuthLayout>
  )
}
