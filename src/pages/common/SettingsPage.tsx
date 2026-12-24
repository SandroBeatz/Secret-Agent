import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { sectionHref, type Role } from '../../app/nav'
import type { PushRole } from '../../lib/pushRules'
import { Button } from '../../components/Button'
import { Icon } from '../../components/Icon'
import { TextField } from '../../components/Field'
import { SignOutButton } from '../../components/SignOutButton'
import { ErrorState, LoadingState } from '../../components/States'
import { LanguageSwitch } from '../../components/LanguageSwitch'
import { ThemeSwitch } from '../../components/ThemeSwitch'
import { plain } from '../../i18n'
import { MIN_PASSWORD_LENGTH, renameAccount, useShownRole } from '../../lib/auth'
import { formatPhone, normalizePhone } from '../../lib/phone'
import {
  changeMyPassword,
  initialsOf,
  loadMyProfile,
  updateMyProfile,
  type MyProfile,
  type ProfileError,
} from '../../lib/profile'
import { PushPrefs } from './PushPrefs'
import { DevicePush } from './PushPrompt'
import { usePushPrefs } from './usePushPrefs'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: ProfileError }
  | { state: 'ready'; profile: MyProfile }

/** Настройки (админ, куратор) и профиль агента (#29). */
export function SettingsPage({ role }: { role: Role }) {
  const { t } = useTranslation()
  const [load, setLoad] = useState<Load>({ state: 'loading' })

  const reload = useCallback(async () => {
    const result = await loadMyProfile()
    setLoad(
      result.error
        ? { state: 'error', error: result.error }
        : { state: 'ready', profile: result.data },
    )
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  const title = t(role === 'agent' ? 'nav.profile' : 'nav.settings')
  const shownRole = useShownRole(role)

  return (
    <>
      <title>{`${title} · ${t('app.name')}`}</title>
      <header className="page-header">
        {/* У админа настройки открываются из «Ещё». */}
        {role === 'admin' && (
          <Link className="round-link" to={sectionHref(role, 'more')} aria-label={t('nav.back')}>
            <Icon name="back" />
          </Link>
        )}
        <div className="page-title">
          <p className="muted">{t(`roles.${shownRole}`)}</p>
          <h1>{title}</h1>
        </div>
      </header>
      <div className="settings-grid">
        {load.state === 'loading' && (
          <section className="card">
            <LoadingState />
          </section>
        )}
        {load.state === 'error' && (
          <section className="card">
            <ErrorState
              text={plain(t)(
                load.error === 'network' ? 'settings.errors.network' : 'settings.errors.load',
              )}
              onRetry={() => {
                setLoad({ state: 'loading' })
                void reload()
              }}
            />
          </section>
        )}
        <div className="settings-col">
          {load.state === 'ready' && <ProfileCard role={role} profile={load.profile} />}
          <PasswordCard />
        </div>
        <div className="settings-col">
          {/* Управляющему уведомлений нет: отчёты он видит в списке. */}
          {load.state === 'ready' && role !== 'manager' && (
            <NotifyCard role={role} profile={load.profile} />
          )}
          {/* Тема, язык и выход работают и без связи с сервером. */}
          <section className="card stack-tight">
            <h2>{t('settings.other')}</h2>
            <ThemeSwitch />
            <LanguageSwitch />
            <SignOutButton />
          </section>
        </div>
      </div>
    </>
  )
}

function ProfileCard({ role, profile }: { role: Role; profile: MyProfile }) {
  const { t } = useTranslation()
  const tr = plain(t)
  const [name, setName] = useState(profile.full_name)
  const [phone, setPhone] = useState(profile.phone ? formatPhone(profile.phone) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ProfileError | null>(null)
  const [saved, setSaved] = useState(false)
  const [shown, setShown] = useState(profile.full_name)
  const agent = role === 'agent'
  const shownRole = useShownRole(role)
  // Телефон управляющего не нужен, а проверка «номер занят» выдала бы ему агентов (#41).
  const withPhone = role !== 'manager'

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaved(false)
    if (!name.trim()) return setError('name_required')
    const normalized = agent || !withPhone || !phone.trim() ? null : normalizePhone(phone)
    if (!agent && withPhone && phone.trim() && !normalized) return setError('phone_invalid')
    setBusy(true)
    setError(null)
    const problem = await updateMyProfile(name.trim(), agent ? null : normalized)
    setBusy(false)
    if (problem) return setError(problem)
    setShown(name.trim())
    renameAccount(name.trim())
    if (normalized) setPhone(formatPhone(normalized))
    setSaved(true)
  }

  const nameError = error === 'name_required' ? tr('settings.errors.name_required') : undefined
  const phoneError =
    error === 'phone_invalid' || error === 'phone_taken'
      ? tr(`settings.errors.${error}`)
      : undefined
  const otherError = error && !nameError && !phoneError ? tr(`settings.errors.${error}`) : null

  return (
    <section className="card stack-tight settings-profile">
      {/* У агента экран и так называется «Профиль». */}
      <h2 className={agent ? 'visually-hidden' : undefined}>{t('settings.profile')}</h2>
      <div className="settings-who">
        <span className="avatar avatar-lg" aria-hidden="true">
          {initialsOf(shown)}
        </span>
        <span className="settings-who-text">
          <strong>{shown}</strong>
          <span className="muted">
            {profile.city_name
              ? t('settings.roleCity', { role: t(`roles.${shownRole}`), city: profile.city_name })
              : t(`roles.${shownRole}`)}
          </span>
        </span>
      </div>
      <form className="stack-tight" onSubmit={(event) => void save(event)} noValidate>
        <TextField
          label={t('settings.name')}
          value={name}
          autoComplete="name"
          maxLength={120}
          error={nameError}
          onChange={(event) => {
            setName(event.target.value)
            setSaved(false)
          }}
        />
        {withPhone && (
          <TextField
            label={t('settings.phone')}
            value={phone}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            readOnly={agent}
            hint={agent ? t('settings.loginPhoneHint') : t('settings.phoneHint')}
            error={phoneError}
            onChange={(event) => {
              setPhone(event.target.value)
              setSaved(false)
            }}
          />
        )}
        {!agent && profile.email && (
          <TextField
            label={t('settings.email')}
            value={profile.email}
            readOnly
            hint={role === 'admin' ? undefined : t('settings.emailHint')}
          />
        )}
        {agent && profile.curator_name && (
          <TextField label={t('settings.curator')} value={profile.curator_name} readOnly />
        )}
        {otherError && (
          <p className="auth-notice auth-notice-error" role="alert">
            {otherError}
          </p>
        )}
        <p className={saved ? 'auth-notice auth-notice-info' : 'visually-hidden'} role="status">
          {saved ? t('settings.saved') : ''}
        </p>
        <Button type="submit" className="align-start" disabled={busy}>
          {t('settings.save')}
        </Button>
      </form>
    </section>
  )
}

function PasswordCard() {
  const { t } = useTranslation()
  const tr = plain(t)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ProfileError | null>(null)
  const [done, setDone] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setDone(false)
    if (!current) return setError('wrong_password')
    if (next.length < MIN_PASSWORD_LENGTH) return setError('weak_password')
    if (next === current) return setError('same_password')
    setBusy(true)
    setError(null)
    const problem = await changeMyPassword(current, next)
    setBusy(false)
    if (problem) return setError(problem)
    setCurrent('')
    setNext('')
    setDone(true)
  }

  const currentError = error === 'wrong_password' ? tr('settings.errors.wrong_password') : undefined
  const nextError =
    error === 'weak_password' || error === 'same_password'
      ? tr(`settings.errors.${error}`)
      : undefined
  const otherError = error && !currentError && !nextError ? tr(`settings.errors.${error}`) : null

  return (
    <section className="card stack-tight">
      <h2>{t('settings.password')}</h2>
      <form className="stack-tight" onSubmit={(event) => void submit(event)} noValidate>
        <TextField
          label={t('settings.currentPassword')}
          type="password"
          autoComplete="current-password"
          value={current}
          error={currentError}
          onChange={(event) => setCurrent(event.target.value)}
        />
        <TextField
          label={t('settings.newPassword')}
          type="password"
          autoComplete="new-password"
          value={next}
          hint={t('settings.passwordHint')}
          error={nextError}
          onChange={(event) => setNext(event.target.value)}
        />
        {otherError && (
          <p className="auth-notice auth-notice-error" role="alert">
            {otherError}
          </p>
        )}
        <p className={done ? 'auth-notice auth-notice-info' : 'visually-hidden'} role="status">
          {done ? t('settings.passwordChanged') : ''}
        </p>
        <Button type="submit" variant="secondary" className="align-start" disabled={busy}>
          {t('settings.changePassword')}
        </Button>
      </form>
    </section>
  )
}

function NotifyCard({ role, profile }: { role: PushRole; profile: MyProfile }) {
  const { t } = useTranslation()
  const { prefs, error, change } = usePushPrefs(profile.notify_prefs)
  return (
    <section className="card stack-tight">
      <h2>{t('settings.notifications')}</h2>
      <DevicePush />
      <PushPrefs role={role} prefs={prefs} onChange={(next) => void change(next)} />
      {error && (
        <p className="auth-notice auth-notice-error" role="alert">
          {plain(t)(`settings.errors.${error}`)}
        </p>
      )}
      <p className="muted">{t('settings.pushNote')}</p>
    </section>
  )
}
