import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'
import { Button } from '../../components/Button'
import { TextField } from '../../components/Field'
import { requestPasswordReset, useAuth, type AuthProblem } from '../../lib/auth'
import { AuthLayout, AuthNotice } from './AuthLayout'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function ResetPasswordPage() {
  const { t } = useTranslation()
  const auth = useAuth()
  const location = useLocation()
  const initial = (location.state as { email?: unknown } | null)?.email
  const [email, setEmail] = useState(typeof initial === 'string' ? initial : '')
  const [error, setError] = useState<string>()
  const [problem, setProblem] = useState<AuthProblem | null>(null)
  const [sent, setSent] = useState(false)
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    const value = email.trim()
    const next = !value
      ? t('auth.emailRequired')
      : !EMAIL.test(value)
        ? t('auth.emailInvalid')
        : undefined
    setError(next)
    setProblem(null)
    if (next) return
    setPending(true)
    const result = await requestPasswordReset(value)
    setPending(false)
    setProblem(result)
    setSent(!result)
  }

  return (
    <AuthLayout title={t('auth.resetTitle')}>
      <form className="auth-card" onSubmit={submit} noValidate>
        <h1>{t('auth.resetTitle')}</h1>
        {auth.status === 'unavailable' ? (
          <AuthNotice tone="error">{t('auth.unavailable')}</AuthNotice>
        ) : sent ? (
          <AuthNotice tone="info">{t('auth.resetSent')}</AuthNotice>
        ) : (
          <>
            <p className="muted auth-lead">{t('auth.resetLead')}</p>
            <TextField
              label={t('auth.email')}
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              error={error}
              onChange={(e) => {
                setEmail(e.target.value)
                setError(undefined)
              }}
            />
            {problem && <AuthNotice tone="error">{t(`auth.problems.${problem}`)}</AuthNotice>}
            <Button type="submit" size="lg" block loading={pending}>
              {t('auth.resetSubmit')}
            </Button>
          </>
        )}
        <Link className="auth-link auth-link-start" to="/login" state={{ email: email.trim() }}>
          {t('auth.backToLogin')}
        </Link>
      </form>
    </AuthLayout>
  )
}
