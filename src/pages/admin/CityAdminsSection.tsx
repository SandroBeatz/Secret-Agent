import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { SelectField, TextField } from '../../components/Field'
import { SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { PersonListSkeleton } from '../team/PersonSkeleton'
import { focusFirstInvalid } from '../../lib/forms'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  cityAdminLink,
  inviteCityAdmin,
  loadCityAdmins,
  setActive,
  type City,
  type TeamCityAdmin,
  type TeamError,
} from '../../lib/team'
import { LinkCard } from '../team/LinkCard'
import { STATE_TONE } from '../team/agentView'

interface Data {
  cityAdmins: TeamCityAdmin[]
  cities: City[]
}

type Open = { kind: 'invite' } | { kind: 'cityAdmin'; id: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Админы городов на экране «Команда» админа сети (#42): приглашение, новая ссылка, отключение. */
export function CityAdminsSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery<Data, LoadError<TeamError>>({
    queryKey: queryKeys.team.cityAdmins(),
    queryFn: () => unwrap(loadCityAdmins()),
  })
  const load = viewOf(query)
  const reload = () => queryClient.invalidateQueries({ queryKey: queryKeys.team.cityAdmins() })
  const [dialog, setDialog] = useState<Open | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  function open(next: Open) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setDialog(next)
  }
  function close() {
    setDialog(null)
    const target = opener.current
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus()
    })
  }

  const ready = load.state === 'ready' ? load.data : null
  const cityName = new Map(ready?.cities.map((c) => [c.id, c.name]))
  const current =
    dialog?.kind === 'cityAdmin' ? ready?.cityAdmins.find((a) => a.id === dialog.id) : undefined

  return (
    <section className="card" aria-labelledby="city-admins-title">
      <div className="section-head">
        <h2 id="city-admins-title">
          {t('team.cityAdminsCount', { count: ready?.cityAdmins.length ?? 0 })}
        </h2>
        <Button size="sm" disabled={!ready} onClick={() => open({ kind: 'invite' })}>
          {t('team.inviteCityAdmin')}
        </Button>
      </div>
      <p className="muted">{t('team.cityAdminsLead')}</p>
      {load.state === 'loading' && (
        <SkeletonRegion>
          <PersonListSkeleton count={1} />
        </SkeletonRegion>
      )}
      {load.state === 'error' && (
        <ErrorState
          text={t(load.error === 'network' ? 'team.errors.network' : 'team.errors.load')}
          onRetry={() => void query.refetch()}
        />
      )}
      {ready && ready.cityAdmins.length === 0 && (
        <EmptyState
          icon="team"
          title={t('team.emptyCityAdmins')}
          text={t('team.emptyCityAdminsText')}
        />
      )}
      {ready && ready.cityAdmins.length > 0 && (
        <ul className="person-list">
          {ready.cityAdmins.map((a) => {
            const state = a.status === 'deactivated' ? 'off' : a.signed_in ? 'active' : 'invited'
            return (
              <li key={a.id}>
                <button
                  type="button"
                  className="person-card"
                  onClick={() => open({ kind: 'cityAdmin', id: a.id })}
                >
                  <span className="avatar" aria-hidden="true">
                    {a.full_name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0]?.toUpperCase() ?? '')
                      .join('')}
                  </span>
                  <span className="person-text">
                    <strong>{a.full_name}</strong>
                    <span className="muted">{cityName.get(a.city_id) ?? ''}</span>
                  </span>
                  <Badge tone={STATE_TONE[state]}>{t(`team.status.${state}`)}</Badge>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {ready && dialog?.kind === 'invite' && (
        <InviteCityAdminDialog
          cities={ready.cities}
          onClose={close}
          onCreated={() => void reload()}
        />
      )}
      {ready && current && (
        <CityAdminDialog
          cityAdmin={current}
          city={cityName.get(current.city_id) ?? ''}
          onClose={close}
          onChanged={() => void reload()}
        />
      )}
    </section>
  )
}

function InviteCityAdminDialog({
  cities,
  onClose,
  onCreated,
}: {
  cities: City[]
  onClose: () => void
  onCreated: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [city, setCity] = useState(cities.length === 1 ? cities[0]!.id : '')
  const [errors, setErrors] = useState<{ name?: string; email?: string; city?: string }>({})
  const [problem, setProblem] = useState<TeamError | null>(null)
  const [pending, setPending] = useState(false)
  const [link, setLink] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const next = {
      name: name.trim() ? undefined : t('team.invalid.name'),
      email: EMAIL.test(email.trim()) ? undefined : t('team.invalid.email'),
      city: city ? undefined : t('team.invalid.city'),
    }
    setErrors(next)
    if (next.name || next.email || next.city) {
      focusFirstInvalid(form)
      return
    }
    setPending(true)
    setProblem(null)
    const result = await inviteCityAdmin({
      full_name: name.trim(),
      email: email.trim(),
      city_id: city,
    })
    setPending(false)
    if (result.error) {
      if (result.error === 'link_failed') onCreated()
      return setProblem(result.error)
    }
    setLink(result.data.link)
    onCreated()
  }

  return (
    <Dialog open onClose={onClose} title={t('team.newCityAdmin')}>
      {link ? (
        <div className="stack">
          <LinkCard
            name={name.trim()}
            url={link}
            message={t('team.shareCityAdmin')}
            note={t('team.cityAdminLinkNote')}
          />
          <div className="dialog-actions">
            <Button variant="secondary" onClick={onClose}>
              {t('team.close')}
            </Button>
          </div>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
          <TextField
            label={t('team.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={errors.name}
            autoComplete="off"
          />
          <TextField
            label={t('team.email')}
            hint={t('team.cityAdminEmailHint')}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
            autoComplete="off"
          />
          <SelectField
            label={t('team.city')}
            value={city}
            onChange={(e) => setCity(e.target.value)}
            error={errors.city}
          >
            <option value="">{t('team.choose')}</option>
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          {problem && (
            <p className="auth-notice auth-notice-error" role="alert">
              {t(`team.errors.${problem}`)}
            </p>
          )}
          <div className="dialog-actions">
            <Button variant="light" onClick={onClose}>
              {t('team.cancel')}
            </Button>
            <Button type="submit" loading={pending}>
              {t('team.create')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

function CityAdminDialog({
  cityAdmin,
  city,
  onClose,
  onChanged,
}: {
  cityAdmin: TeamCityAdmin
  city: string
  onClose: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const off = cityAdmin.status === 'deactivated'
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState<'link' | 'status' | null>(null)
  const [problem, setProblem] = useState<TeamError | null>(null)
  const [link, setLink] = useState<string | null>(null)

  async function newLink() {
    setPending('link')
    setProblem(null)
    const result = await cityAdminLink(cityAdmin.id)
    setPending(null)
    if (result.error) return setProblem(result.error)
    setLink(result.data.link)
  }

  async function toggle() {
    setProblem(null)
    if (!off && !confirm) return setConfirm(true)
    setPending('status')
    const error = await setActive(cityAdmin.id, off)
    setPending(null)
    if (error) return setProblem(error)
    onChanged()
    if (!off) onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={cityAdmin.full_name}
      description={[city, cityAdmin.email].filter(Boolean).join(' · ')}
    >
      <div className="stack">
        {!off &&
          (link ? (
            <LinkCard
              name={cityAdmin.full_name}
              url={link}
              message={t('team.shareCityAdmin')}
              note={t('team.cityAdminLinkNote')}
            />
          ) : (
            <div className="inset stack-tight">
              <p className="field-hint">{t('team.newLinkHint')}</p>
              <div className="row">
                <Button size="sm" loading={pending === 'link'} onClick={() => void newLink()}>
                  {t('team.newLink')}
                </Button>
              </div>
            </div>
          ))}
        {confirm && !off && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t('team.deactivateCityAdminText')}
          </p>
        )}
        {problem && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t(`team.errors.${problem}`)}
          </p>
        )}
        <div className="dialog-actions">
          <Button
            variant={off ? 'secondary' : 'danger'}
            loading={pending === 'status'}
            onClick={() => void toggle()}
          >
            {off ? t('team.activate') : confirm ? t('team.deactivateSure') : t('team.deactivate')}
          </Button>
          <Button variant="light" onClick={onClose}>
            {t('team.close')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
