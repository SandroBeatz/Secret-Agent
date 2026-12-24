import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { CheckField, TextField } from '../../components/Field'
import { SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { PersonListSkeleton } from '../team/PersonSkeleton'
import { focusFirstInvalid } from '../../lib/forms'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  inviteManager,
  loadManagers,
  managerLink,
  setActive,
  setManagerVenues,
  type TeamError,
  type TeamManager,
  type Venue,
} from '../../lib/team'
import { LinkCard } from '../team/LinkCard'
import { STATE_TONE } from '../team/agentView'

interface Data {
  managers: TeamManager[]
  venues: Venue[]
}

type Open = { kind: 'invite' } | { kind: 'manager'; id: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Управляющие заведений на экране «Команда» (#41): приглашение, заведения, отключение. */
export function ManagersSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery<Data, LoadError<TeamError>>({
    queryKey: queryKeys.team.managers(),
    queryFn: () => unwrap(loadManagers()),
  })
  const load = viewOf(query)
  const reload = () => queryClient.invalidateQueries({ queryKey: queryKeys.team.managers() })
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
  const current =
    dialog?.kind === 'manager' ? ready?.managers.find((m) => m.id === dialog.id) : undefined

  return (
    <section className="card" aria-labelledby="managers-title">
      <div className="section-head">
        <h2 id="managers-title">
          {t('team.managersCount', { count: ready?.managers.length ?? 0 })}
        </h2>
        <Button size="sm" disabled={!ready} onClick={() => open({ kind: 'invite' })}>
          {t('team.inviteManager')}
        </Button>
      </div>
      <p className="muted">{t('team.managersLead')}</p>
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
      {ready && ready.managers.length === 0 && (
        <EmptyState
          icon="team"
          title={t('team.emptyManagers')}
          text={t('team.emptyManagersText')}
        />
      )}
      {ready && ready.managers.length > 0 && (
        <ul className="person-list">
          {ready.managers.map((m) => {
            const state = m.status === 'deactivated' ? 'off' : m.signed_in ? 'active' : 'invited'
            return (
              <li key={m.id}>
                <button
                  type="button"
                  className="person-card"
                  onClick={() => open({ kind: 'manager', id: m.id })}
                >
                  <span className="avatar" aria-hidden="true">
                    {m.full_name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0]?.toUpperCase() ?? '')
                      .join('')}
                  </span>
                  <span className="person-text">
                    <strong>{m.full_name}</strong>
                    <span className="muted">
                      {t('team.managerVenues', { count: m.location_ids.length })}
                    </span>
                  </span>
                  <Badge tone={STATE_TONE[state]}>{t(`team.status.${state}`)}</Badge>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {ready && dialog?.kind === 'invite' && (
        <InviteManagerDialog
          venues={ready.venues}
          onClose={close}
          onCreated={() => void reload()}
        />
      )}
      {ready && current && (
        <ManagerDialog
          manager={current}
          venues={ready.venues}
          onClose={close}
          onChanged={() => void reload()}
        />
      )}
    </section>
  )
}

function VenuePicker({
  venues,
  value,
  onChange,
  error,
}: {
  venues: Venue[]
  value: string[]
  onChange: (next: string[]) => void
  error?: string
}) {
  const { t } = useTranslation()
  return (
    <fieldset className="venue-picker" aria-invalid={error ? true : undefined}>
      <legend>{t('team.venues')}</legend>
      <p className="field-hint">{t('team.venuesHint')}</p>
      <div className="venue-picker-list">
        {venues.map((v) => (
          <CheckField
            key={v.id}
            label={v.name}
            checked={value.includes(v.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, v.id] : value.filter((id) => id !== v.id))
            }
          />
        ))}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

function InviteManagerDialog({
  venues,
  onClose,
  onCreated,
}: {
  venues: Venue[]
  onClose: () => void
  onCreated: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [chosen, setChosen] = useState<string[]>(venues.length === 1 ? [venues[0]!.id] : [])
  const [errors, setErrors] = useState<{ name?: string; email?: string; venues?: string }>({})
  const [problem, setProblem] = useState<TeamError | null>(null)
  const [pending, setPending] = useState(false)
  const [link, setLink] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const next = {
      name: name.trim() ? undefined : t('team.invalid.name'),
      email: EMAIL.test(email.trim()) ? undefined : t('team.invalid.email'),
      venues: chosen.length > 0 ? undefined : t('team.invalid.venues'),
    }
    setErrors(next)
    if (next.name || next.email || next.venues) {
      if (next.name || next.email) focusFirstInvalid(form)
      else form.querySelector<HTMLInputElement>('.venue-picker input')?.focus()
      return
    }
    setPending(true)
    setProblem(null)
    const result = await inviteManager({
      full_name: name.trim(),
      email: email.trim(),
      location_ids: chosen,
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
    <Dialog open onClose={onClose} title={t('team.newManager')}>
      {link ? (
        <div className="stack">
          <LinkCard
            name={name.trim()}
            url={link}
            message={t('team.shareManager')}
            note={t('team.managerLinkNote')}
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
            hint={t('team.managerEmailHint')}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
            autoComplete="off"
          />
          <VenuePicker venues={venues} value={chosen} onChange={setChosen} error={errors.venues} />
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

function ManagerDialog({
  manager,
  venues,
  onClose,
  onChanged,
}: {
  manager: TeamManager
  venues: Venue[]
  onClose: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const off = manager.status === 'deactivated'
  const [chosen, setChosen] = useState(manager.location_ids)
  const [venuesError, setVenuesError] = useState<string | undefined>()
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState<'link' | 'status' | 'venues' | null>(null)
  const [problem, setProblem] = useState<TeamError | null>(null)
  const [saved, setSaved] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  const changed =
    chosen.length !== manager.location_ids.length ||
    chosen.some((id) => !manager.location_ids.includes(id))

  async function newLink() {
    setPending('link')
    setProblem(null)
    const result = await managerLink(manager.id)
    setPending(null)
    if (result.error) return setProblem(result.error)
    setLink(result.data.link)
  }

  async function saveVenues() {
    setSaved(false)
    if (chosen.length === 0) return setVenuesError(t('team.invalid.venues'))
    setVenuesError(undefined)
    setPending('venues')
    setProblem(null)
    const error = await setManagerVenues(manager.id, chosen)
    setPending(null)
    if (error) {
      setProblem(error)
      // Часть изменений могла пройти: показываем, что сохранилось.
      return onChanged()
    }
    setSaved(true)
    onChanged()
  }

  async function toggle() {
    setProblem(null)
    if (!off && !confirm) return setConfirm(true)
    setPending('status')
    const error = await setActive(manager.id, off)
    setPending(null)
    if (error) return setProblem(error)
    onChanged()
    if (!off) onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={manager.full_name}
      description={manager.email ?? undefined}
    >
      <div className="stack">
        {!off &&
          (link ? (
            <LinkCard
              name={manager.full_name}
              url={link}
              message={t('team.shareManager')}
              note={t('team.managerLinkNote')}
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
        <VenuePicker
          venues={venues}
          value={chosen}
          onChange={(next) => {
            setChosen(next)
            setSaved(false)
          }}
          error={venuesError}
        />
        <div className="row">
          <Button
            size="sm"
            variant="secondary"
            disabled={!changed}
            loading={pending === 'venues'}
            onClick={() => void saveVenues()}
          >
            {t('team.saveVenues')}
          </Button>
        </div>
        {saved && (
          <p className="auth-notice" role="status">
            {t('team.venuesSaved')}
          </p>
        )}
        {confirm && !off && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t('team.deactivateManagerText')}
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
