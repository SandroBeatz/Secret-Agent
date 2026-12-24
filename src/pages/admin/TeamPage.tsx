import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { SelectField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { PersonListSkeleton } from '../team/PersonSkeleton'
import { useCityAdmin } from '../../lib/auth'
import { focusFirstInvalid } from '../../lib/forms'
import { usePhone } from '../../lib/media'
import { queryKeys, viewOf, LoadError } from '../../lib/query'
import {
  curatorLink,
  deactivateCurator,
  inviteCurator,
  loadAgents,
  loadCurators,
  setActive,
  type City,
  type TeamAgent,
  type TeamCurator,
  type TeamError,
} from '../../lib/team'
import { LinkCard } from '../team/LinkCard'
import { CityAdminsSection } from './CityAdminsSection'
import { ManagersSection } from './ManagersSection'
import { agentState, overdueCount, returnShare, STATE_TONE } from '../team/agentView'
import { AgentScore } from '../team/AgentStats'

interface People {
  curators: TeamCurator[]
  agents: TeamAgent[]
  cities: City[]
}

async function loadPeople(): Promise<People> {
  const [curators, agents] = await Promise.all([loadCurators(), loadAgents()])
  const error = curators.error ?? agents.error
  if (error || !curators.data || !agents.data) throw new LoadError<TeamError>(error ?? 'server')
  return { curators: curators.data, agents: agents.data.agents, cities: agents.data.cities }
}

type Open = { kind: 'invite' } | { kind: 'curator'; id: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Команда у админа (#11): кураторы с приглашением и отключением, все агенты по городам.
 * У админа сети ещё админы городов (#42); у админа города всё только его города, без фильтра.
 */
export function TeamPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  const cityAdmin = useCityAdmin()
  const queryClient = useQueryClient()
  const query = useQuery<People, LoadError<TeamError>>({
    queryKey: queryKeys.team.people(),
    queryFn: loadPeople,
  })
  const load = viewOf(query)
  // Люди видны и в плане (кураторы) и на доске (агенты): помечаем и их.
  const reload = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.team.people() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.plan.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.board.all }),
      // Отключённый куратор передаёт дела: очередь проверки группирует по куратору.
      queryClient.invalidateQueries({ queryKey: queryKeys.review.all }),
    ])
  const [city, setCity] = useState('')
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
  const curatorName = new Map(ready?.curators.map((c) => [c.id, c.full_name]))
  const agents = (ready?.agents ?? []).filter((a) => !city || a.city_id === city)
  const current =
    dialog?.kind === 'curator' ? ready?.curators.find((c) => c.id === dialog.id) : undefined

  return (
    <>
      <title>{`${t('nav.team')} · ${t('app.name')}`}</title>
      <header className="page-header">
        {phone && (
          <Link className="round-link" to="/admin/more" aria-label={t('nav.back')}>
            <Icon name="back" />
          </Link>
        )}
        <div className="page-title">
          <p className="muted">{t('team.eyebrow')}</p>
          <h1>{t('nav.team')}</h1>
        </div>
        <div className="page-actions">
          <Button onClick={() => open({ kind: 'invite' })} disabled={!ready}>
            {t('team.inviteCurator')}
          </Button>
        </div>
      </header>

      {load.state === 'loading' && <TeamSkeleton phone={phone} cityAdmin={cityAdmin} />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(load.error === 'network' ? 'team.errors.network' : 'team.errors.load')}
            onRetry={() => void query.refetch()}
          />
        </section>
      )}
      {ready && (
        <div className="stack-section">
          <section className="card" aria-labelledby="curators-title">
            <h2 id="curators-title">{t('team.curatorsCount', { count: ready.curators.length })}</h2>
            {ready.curators.length === 0 ? (
              <EmptyState
                icon="team"
                title={t('team.emptyCurators')}
                text={t('team.emptyCuratorsText')}
              />
            ) : (
              <ul className="person-list">
                {ready.curators.map((c) => {
                  const state = c.status === 'deactivated' ? 'off' : c.joined ? 'active' : 'invited'
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="person-card"
                        onClick={() => open({ kind: 'curator', id: c.id })}
                      >
                        <span className="avatar" aria-hidden="true">
                          {initials(c.full_name)}
                        </span>
                        <span className="person-text">
                          <strong>{c.full_name}</strong>
                          <span className="muted">
                            {t('team.curatorLine', {
                              city: cityName.get(c.city_id) ?? '',
                              count: c.agents,
                            })}
                          </span>
                        </span>
                        <Badge tone={STATE_TONE[state]}>{t(`team.status.${state}`)}</Badge>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {!cityAdmin && <CityAdminsSection />}

          <ManagersSection />

          <section className="card" aria-labelledby="agents-title">
            <div className="section-head">
              <h2 id="agents-title">{t('team.agentsCount', { count: agents.length })}</h2>
              {!cityAdmin && (
                <SelectField
                  label={t('team.cityFilter')}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="section-filter"
                >
                  <option value="">{t('team.allCities')}</option>
                  {ready.cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </SelectField>
              )}
            </div>
            {agents.length === 0 ? (
              <EmptyState
                icon="team"
                title={t('team.emptyAgents')}
                text={t(city ? 'team.noResultsText' : 'team.emptyTeamText')}
              />
            ) : phone ? (
              <ul className="catalog-cards" aria-label={t('nav.agents')}>
                {agents.map((a) => {
                  const state = agentState(a)
                  return (
                    <li key={a.id} className="inset">
                      <span className="catalog-card-head">
                        <strong>{a.full_name}</strong>
                        <Badge tone={STATE_TONE[state]}>{t(`team.status.${state}`)}</Badge>
                      </span>
                      <span className="muted">
                        {cityName.get(a.city_id)} · {curatorName.get(a.curator_id)} ·{' '}
                        {t('team.visits', { count: a.visits })}
                      </span>
                      {a.stat && a.joined && (
                        <span className="muted small agent-stats-line">
                          {t('team.statsLine', {
                            overdue: overdueCount(a),
                            returns: returnShare(a),
                            score: '',
                          })}
                          <AgentScore agent={a} />
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="table-wrap" role="region" aria-label={t('nav.agents')} tabIndex={0}>
                <table className="table">
                  <caption className="visually-hidden">{t('nav.agents')}</caption>
                  <TeamAgentsHead />
                  <tbody>
                    {agents.map((a) => {
                      const state = agentState(a)
                      return (
                        <tr key={a.id}>
                          <th scope="row">{a.full_name}</th>
                          <td className="muted">{cityName.get(a.city_id)}</td>
                          <td>{curatorName.get(a.curator_id)}</td>
                          <td className="num">{a.joined ? a.visits : '—'}</td>
                          <td className="num">{a.joined ? overdueCount(a) : '—'}</td>
                          <td className="num">{a.joined ? returnShare(a) : '—'}</td>
                          <td className="num">{a.joined ? <AgentScore agent={a} /> : '—'}</td>
                          <td>
                            <Badge tone={STATE_TONE[state]}>{t(`team.status.${state}`)}</Badge>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted">{t('team.note')}</p>
          </section>
        </div>
      )}

      {ready && dialog?.kind === 'invite' && (
        <InviteCuratorDialog
          cities={ready.cities}
          onClose={close}
          onCreated={() => void reload()}
        />
      )}
      {ready && current && (
        <CuratorDialog
          curator={current}
          curators={ready.curators}
          onClose={close}
          onChanged={() => void reload()}
        />
      )}
    </>
  )
}

function TeamAgentsHead() {
  const { t } = useTranslation()
  return (
    <thead>
      <tr>
        <th scope="col">{t('team.col.agent')}</th>
        <th scope="col">{t('team.col.city')}</th>
        <th scope="col">{t('team.col.curator')}</th>
        <th scope="col" className="num">
          {t('team.col.visits')}
        </th>
        <th scope="col" className="num">
          {t('team.col.overdue')}
        </th>
        <th scope="col" className="num">
          {t('team.col.returns')}
        </th>
        <th scope="col" className="num">
          {t('team.col.score')}
        </th>
        <th scope="col">{t('team.col.status')}</th>
      </tr>
    </thead>
  )
}

/** Команда без данных: кураторы, разделы админов городов и управляющих, агенты. */
function TeamSkeleton({ phone, cityAdmin }: { phone: boolean; cityAdmin: boolean }) {
  const { t } = useTranslation()
  const leads = [
    ...(cityAdmin ? [] : ['team.cityAdminsLead' as const]),
    'team.managersLead' as const,
  ]
  return (
    <SkeletonRegion className="stack-section">
      <section className="card">
        <h2>
          <Skeleton width={140} />
        </h2>
        <PersonListSkeleton count={2} />
      </section>
      {leads.map((lead) => (
        <section key={lead} className="card">
          <div className="section-head">
            <h2>
              <Skeleton width={200} />
            </h2>
            <Skeleton shape="box" className="btn btn-sm" width={190} />
          </div>
          <p className="muted">{t(lead)}</p>
          <PersonListSkeleton count={1} />
        </section>
      ))}
      <section className="card">
        <div className="section-head">
          <h2>
            <Skeleton width={110} />
          </h2>
          {!cityAdmin && (
            <div className="field section-filter">
              <label>{t('team.cityFilter')}</label>
              <Skeleton shape="box" className="input" />
            </div>
          )}
        </div>
        {phone ? (
          <ul className="catalog-cards">
            {[0, 1, 2].map((index) => (
              <li key={index} className="inset">
                <span className="catalog-card-head">
                  <strong>
                    <Skeleton width={110} />
                  </strong>
                  <Skeleton shape="box" className="badge" width={64} />
                </span>
                <span className="muted">
                  <Skeleton width="75%" />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <TeamAgentsHead />
              <tbody>
                {[0, 1, 2].map((index) => (
                  <tr key={index}>
                    <th scope="row">
                      <Skeleton width={90} />
                    </th>
                    <td className="muted">
                      <Skeleton width={60} />
                    </td>
                    <td>
                      <Skeleton width={90} />
                    </td>
                    {[0, 1, 2, 3].map((i) => (
                      <td key={i} className="num">
                        <Skeleton width={28} />
                      </td>
                    ))}
                    <td>
                      <Skeleton shape="box" className="badge" width={64} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">
          <Skeleton width="80%" />
        </p>
      </section>
    </SkeletonRegion>
  )
}

/** «Айгерим Касымова» → «АК». */
function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}

function InviteCuratorDialog({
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
    const result = await inviteCurator({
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
    <Dialog open onClose={onClose} title={t('team.newCurator')}>
      {link ? (
        <div className="stack">
          <LinkCard
            name={name.trim()}
            url={link}
            message={t('team.shareCurator')}
            note={t('team.curatorLinkNote')}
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
            hint={t('team.emailHint')}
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

function CuratorDialog({
  curator,
  curators,
  onClose,
  onChanged,
}: {
  curator: TeamCurator
  curators: TeamCurator[]
  onClose: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const off = curator.status === 'deactivated'
  // Есть что передавать — без преемника база откажет.
  const busy = curator.agents > 0 || curator.open_tasks > 0
  const others = curators.filter(
    (c) => c.id !== curator.id && c.status === 'active' && c.city_id === curator.city_id,
  )
  const [successor, setSuccessor] = useState(others.length === 1 ? others[0]!.id : '')
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState<'link' | 'status' | null>(null)
  const [problem, setProblem] = useState<TeamError | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const [successorError, setSuccessorError] = useState<string | undefined>()

  async function newLink() {
    setPending('link')
    setProblem(null)
    const result = await curatorLink(curator.id)
    setPending(null)
    if (result.error) return setProblem(result.error)
    setLink(result.data.link)
  }

  async function toggle() {
    setProblem(null)
    if (off) {
      setPending('status')
      const error = await setActive(curator.id, true)
      setPending(null)
      if (error) return setProblem(error)
      return onChanged()
    }
    if (!confirm) return setConfirm(true)
    // Агенты есть, а передать некому или не выбрано — база всё равно откажет.
    if (busy && !successor) {
      setSuccessorError(t('team.invalid.successor'))
      requestAnimationFrame(() =>
        document.querySelector<HTMLSelectElement>('.dialog select[aria-invalid="true"]')?.focus(),
      )
      return
    }
    setPending('status')
    const error = await deactivateCurator(curator.id, successor || null)
    setPending(null)
    if (error) return setProblem(error)
    onChanged()
    onClose()
  }

  return (
    <Dialog open onClose={onClose} title={curator.full_name} description={curator.email}>
      <div className="stack">
        {off ? (
          <p className="muted">{t('team.activateCuratorNote')}</p>
        ) : link ? (
          <LinkCard
            name={curator.full_name}
            url={link}
            message={t('team.shareCurator')}
            note={t('team.curatorLinkNote')}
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
        )}
        {confirm && !off && (
          <div className="stack-tight">
            <p className="auth-notice auth-notice-error" role="alert">
              {t('team.deactivateCuratorText')}
            </p>
            {others.length > 0 ? (
              <SelectField
                label={t('team.successor')}
                value={successor}
                onChange={(e) => {
                  setSuccessor(e.target.value)
                  setSuccessorError(undefined)
                }}
                error={successorError}
              >
                <option value="">{busy ? t('team.choose') : t('team.successorNone')}</option>
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </SelectField>
            ) : (
              busy && <p className="field-hint">{t('team.successorEmpty')}</p>
            )}
          </div>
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
            disabled={confirm && !off && busy && others.length === 0}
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
