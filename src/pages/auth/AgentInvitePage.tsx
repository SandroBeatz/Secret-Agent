import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { Button, ButtonLink } from '../../components/Button'
import { TextField } from '../../components/Field'
import { ErrorState, LoadingState } from '../../components/States'
import { MIN_PASSWORD_LENGTH, signInAgent, useAuth } from '../../lib/auth'
import { acceptInvite, inviteInfo, type InviteError, type InviteInfo } from '../../lib/invites'
import { formatPhone, normalizePhone } from '../../lib/phone'
import { focusFirstInvalid } from '../../lib/forms'
import { AuthLayout, AuthNotice } from './AuthLayout'

type Field = 'name' | 'phone' | 'password'

/** Куда относится ошибка сервера: к полю или ко всей форме. */
const FIELD_OF: Partial<Record<InviteError, Field>> = {
  name_required: 'name',
  phone_invalid: 'phone',
  phone_taken: 'phone',
  password_short: 'password',
  password_weak: 'password',
}

const DEAD: InviteError[] = ['not_found', 'expired', 'used']

/** Экран по ссылке-приглашению (макет AgentInvite): агент задаёт имя, телефон и пароль. */
export function AgentInvitePage() {
  const { t } = useTranslation()
  const { code = '' } = useParams()
  const auth = useAuth()
  const navigate = useNavigate()
  const min = MIN_PASSWORD_LENGTH
  const [info, setInfo] = useState<InviteInfo | 'loading' | InviteError>('loading')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [problem, setProblem] = useState<InviteError | null>(null)
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)

  const load = useCallback(async () => {
    setInfo('loading')
    const { data, error } = await inviteInfo(code)
    if (error) return setInfo(error)
    setInfo(data)
    if (data.status === 'valid') {
      setName(data.full_name)
      setPhone(formatPhone(data.phone))
    }
  }, [code])

  useEffect(() => {
    // Загрузка при открытии ссылки: состояние меняется уже после ответа сервера.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  if (done && auth.status === 'signedIn') return <Navigate to="/agent" replace />

  const message = (error: InviteError) => t(`invite.errors.${error}`, { min })

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    const normalized = normalizePhone(phone)
    const next: Partial<Record<Field, string>> = {
      name: name.trim() ? undefined : message('name_required'),
      phone: normalized ? undefined : message('phone_invalid'),
      password: password.length >= min ? undefined : message('password_short'),
    }
    const form = event.currentTarget as HTMLFormElement
    setErrors(next)
    setProblem(null)
    if (!normalized || next.name || next.password) return focusFirstInvalid(form)
    setPending(true)
    const { data, error } = await acceptInvite({
      code,
      full_name: name.trim(),
      phone: normalized,
      password,
    })
    if (error) {
      setPending(false)
      if (DEAD.includes(error)) return setInfo({ status: error as 'not_found' })
      const field = FIELD_OF[error]
      if (field) {
        setErrors({ [field]: message(error) })
        focusFirstInvalid(form)
      } else setProblem(error)
      return
    }
    // Пароль задан: сразу входим, чтобы агент не вводил его второй раз.
    const signInProblem = await signInAgent(data.phone, password)
    setPending(false)
    // Пароль уже сохранён, не удался только вход: отправляем на вход по телефону.
    if (signInProblem) {
      return navigate('/login/agent', {
        replace: true,
        state: { phone: formatPhone(data.phone), saved: true },
      })
    }
    setDone(true)
  }

  if (info === 'loading') {
    return (
      <AuthLayout title={t('invite.title')}>
        <div className="auth-card">
          <LoadingState />
        </div>
      </AuthLayout>
    )
  }

  if (typeof info === 'string' || info.status !== 'valid') {
    const error = typeof info === 'string' ? info : info.status
    const dead = DEAD.includes(error)
    return (
      <AuthLayout title={dead ? t('invite.badTitle') : t('invite.loadTitle')}>
        <div className="auth-card">
          {dead ? (
            <>
              <h1>{t('invite.badTitle')}</h1>
              <AuthNotice tone="error">{message(error)}</AuthNotice>
              <ButtonLink to="/login/agent" size="lg" block variant="secondary">
                {t('invite.toLogin')}
              </ButtonLink>
            </>
          ) : (
            <>
              <h1>{t('invite.loadTitle')}</h1>
              <ErrorState text={message(error)} onRetry={() => void load()} />
              <Link className="auth-link auth-link-start" to="/login/agent">
                {t('invite.toLogin')}
              </Link>
            </>
          )}
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title={t('invite.title')}>
      <form className="auth-card" onSubmit={submit} noValidate>
        <h1>{t('invite.title')}</h1>
        <p className="muted auth-lead">
          {t('invite.lead', { curator: info.curator_name, city: info.city_name })}
        </p>
        <TextField
          label={t('invite.name')}
          name="name"
          autoComplete="name"
          value={name}
          error={errors.name}
          onChange={(e) => {
            setName(e.target.value)
            setErrors((old) => ({ ...old, name: undefined }))
          }}
        />
        <TextField
          label={t('invite.phone')}
          type="tel"
          name="phone"
          autoComplete="username"
          inputMode="tel"
          hint={t('invite.phoneHint')}
          value={phone}
          error={errors.phone}
          onChange={(e) => {
            setPhone(e.target.value)
            setErrors((old) => ({ ...old, phone: undefined }))
          }}
        />
        <TextField
          label={t('invite.password')}
          type="password"
          name="new-password"
          autoComplete="new-password"
          minLength={min}
          hint={t('invite.passwordHint', { min })}
          value={password}
          error={errors.password}
          onChange={(e) => {
            setPassword(e.target.value)
            setErrors((old) => ({ ...old, password: undefined }))
          }}
        />
        {problem && <AuthNotice tone="error">{message(problem)}</AuthNotice>}
        <p className="auth-hint">{t('invite.note')}</p>
        <Button type="submit" size="lg" block loading={pending}>
          {t('invite.submit')}
        </Button>
      </form>
    </AuthLayout>
  )
}
