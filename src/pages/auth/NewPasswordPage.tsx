import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useSearchParams } from 'react-router'
import { Button, ButtonLink } from '../../components/Button'
import { TextField } from '../../components/Field'
import { ErrorState, LoadingState } from '../../components/States'
import {
  homeOf,
  MIN_PASSWORD_LENGTH,
  openRecoveryLink,
  retryAuth,
  setNewPassword,
  useAuth,
  type AuthProblem,
} from '../../lib/auth'
import { AuthLayout, AuthNotice } from './AuthLayout'

/** Сюда ведёт ссылка из письма: Supabase сам входит по ней, остаётся задать пароль. */
export function NewPasswordPage() {
  const { t } = useTranslation()
  const auth = useAuth()
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [errors, setErrors] = useState<{ password?: string; repeat?: string }>({})
  const [problem, setProblem] = useState<AuthProblem | null>(null)
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const min = MIN_PASSWORD_LENGTH
  const [params, setParams] = useSearchParams()
  const tokenHash = params.get('type') === 'recovery' ? params.get('token_hash') : null
  const [linkProblem, setLinkProblem] = useState<AuthProblem | 'expired' | null>(null)

  if (done && auth.status === 'signedIn') return <Navigate to={homeOf(auth.account.role)} replace />

  async function openLink() {
    if (!tokenHash) return
    setPending(true)
    setLinkProblem(null)
    const result = await openRecoveryLink(tokenHash)
    setPending(false)
    setLinkProblem(result)
    if (!result) setParams({}, { replace: true })
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    if (tokenHash) return void openLink()
    const tooShort = password.length < min
    const next = {
      password: tooShort ? t('auth.newTooShort', { min }) : undefined,
      repeat: !tooShort && repeat !== password ? t('auth.newMismatch') : undefined,
    }
    setErrors(next)
    setProblem(null)
    if (next.password || next.repeat) return
    setPending(true)
    const result = await setNewPassword(password)
    setPending(false)
    setProblem(result)
    setDone(!result)
  }

  let body
  if (auth.status === 'loading') {
    body = <LoadingState />
  } else if (auth.status === 'error') {
    body = <ErrorState onRetry={() => void retryAuth()} />
  } else if (auth.status === 'unavailable') {
    body = <AuthNotice tone="error">{t('auth.unavailable')}</AuthNotice>
  } else if (tokenHash && linkProblem !== 'expired') {
    // Ссылку от админа открывает кнопка: превью в мессенджере не должно её потратить.
    body = (
      <div className="stack">
        <p className="muted auth-lead">{t('auth.linkLead')}</p>
        {linkProblem && <AuthNotice tone="error">{t(`auth.problems.${linkProblem}`)}</AuthNotice>}
        <Button type="submit" size="lg" block loading={pending}>
          {t('auth.linkOpen')}
        </Button>
      </div>
    )
  } else if (tokenHash) {
    body = <AuthNotice tone="error">{t('auth.linkExpired')}</AuthNotice>
  } else if (auth.status === 'signedOut') {
    body = (
      <div className="stack">
        <AuthNotice tone="error">
          {auth.problem ? t(`auth.problems.${auth.problem}`) : t('auth.newExpiredText')}
        </AuthNotice>
        <ButtonLink to="/login/reset" size="lg" block>
          {t('auth.newRequest')}
        </ButtonLink>
      </div>
    )
  } else {
    body = (
      <>
        <p className="muted auth-lead">{t('auth.newLead', { min })}</p>
        <TextField
          label={t('auth.newPassword')}
          type="password"
          name="new-password"
          autoComplete="new-password"
          minLength={min}
          value={password}
          error={errors.password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <TextField
          label={t('auth.newRepeat')}
          type="password"
          name="repeat-password"
          autoComplete="new-password"
          value={repeat}
          error={errors.repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
        {problem && <AuthNotice tone="error">{t(`auth.problems.${problem}`)}</AuthNotice>}
        <Button type="submit" size="lg" block loading={pending}>
          {t('auth.newSubmit')}
        </Button>
      </>
    )
  }

  return (
    <AuthLayout title={t('auth.newTitle')}>
      <form className="auth-card" onSubmit={submit} noValidate>
        <h1>
          {linkProblem === 'expired' || (!tokenHash && auth.status === 'signedOut')
            ? t('auth.newExpiredTitle')
            : t('auth.newTitle')}
        </h1>
        {body}
        <Link className="auth-link auth-link-start" to="/login">
          {t('auth.backToLogin')}
        </Link>
      </form>
    </AuthLayout>
  )
}
