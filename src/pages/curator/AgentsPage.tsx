import { plain, type Translate } from '../../i18n'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { TextField } from '../../components/Field'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { formatDate } from '../../lib/format'
import { focusFirstInvalid } from '../../lib/forms'
import { createAgent, inviteUrl, issueInvite, type InviteError } from '../../lib/invites'
import { usePhone } from '../../lib/media'
import { formatPhone, normalizePhone } from '../../lib/phone'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import { loadAgents, setActive, type TeamAgent, type TeamError } from '../../lib/team'
import { AgentScore } from '../team/AgentStats'
import { LinkCard } from '../team/LinkCard'
import {
  agentNow,
  agentState,
  isFree,
  overdueCount,
  returnShare,
  STATE_TONE,
} from '../team/agentView'

type Filter = 'all' | 'free' | 'invited' | 'off'

const MATCH: Record<Filter, (a: TeamAgent) => boolean> = {
  all: (a) => agentState(a) !== 'off',
  free: isFree,
  invited: (a) => agentState(a) === 'invited',
  off: (a) => agentState(a) === 'off',
}

/** Агенты куратора (#11): список, поиск, фильтры, приглашение, новая ссылка, отключение. */
export function AgentsPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  const queryClient = useQueryClient()
  const query = useQuery<TeamAgent[], LoadError<TeamError>>({
    queryKey: queryKeys.team.curatorAgents(),
    queryFn: async () => (await unwrap(loadAgents())).agents,
  })
  const load = viewOf(query)
  // Агенты видны и в назначении заданий на доске.
  const reload = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.team.curatorAgents() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.board.all }),
    ])
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'agent'; id: string } | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  function open(next: NonNullable<typeof dialog>) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setDialog(next)
  }

  function close() {
    setDialog(null)
    const target = opener.current
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus()
      // Строка агента ушла из списка (отключили): фокус на выбранную вкладку, а не в начало страницы.
      else document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    })
  }

  const agents = load.state === 'ready' ? load.data : []
  const counts = Object.fromEntries(
    (Object.keys(MATCH) as Filter[]).map((f) => [f, agents.filter(MATCH[f]).length]),
  ) as Record<Filter, number>
  const needle = search.trim().toLowerCase()
  // «0555 12…» и «+996 555…» ищут одинаково: в базе номер хранится как +996555….
  const typed = needle.replace(/\D/g, '')
  const digits = typed.replace(/^(996|0)/, '') || typed
  // Последнего отключённого включили — вкладка «Отключены» пропала, возвращаемся ко всем.
  const tab: Filter = filter === 'off' && counts.off === 0 ? 'all' : filter
  const shown = agents
    .filter(MATCH[tab])
    .filter(
      (a) =>
        !needle ||
        a.full_name.toLowerCase().includes(needle) ||
        (digits.length > 0 && a.phone.includes(digits)),
    )
  const current = dialog?.kind === 'agent' ? agents.find((a) => a.id === dialog.id) : undefined

  return (
    <>
      <title>{`${t('nav.agents')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">{t('team.eyebrow')}</p>
          <h1>{t('nav.agents')}</h1>
        </div>
        <Button onClick={() => open({ kind: 'new' })}>
          {phone ? t('team.newAgent') : t('team.inviteAgent')}
        </Button>
      </header>

      {load.state === 'loading' && <AgentsSkeleton phone={phone} />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(load.error === 'network' ? 'team.errors.network' : 'team.errors.load')}
            onRetry={() => void query.refetch()}
          />
        </section>
      )}
      {load.state === 'ready' && agents.length === 0 && (
        <section className="card">
          <EmptyState icon="team" title={t('team.emptyAgents')} text={t('team.emptyAgentsText')} />
        </section>
      )}
      {load.state === 'ready' && agents.length > 0 && (
        <>
          <TextField
            label={t('team.search')}
            type="search"
            placeholder={t('team.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="catalog-search"
          />
          <Tabs
            label={t('team.filterLabel')}
            items={(['all', 'free', 'invited', 'off'] as Filter[])
              .filter((f) => f !== 'off' || counts.off > 0)
              .map((id) => ({ id, label: t(`team.filter.${id}`, { count: counts[id] }) }))}
            value={tab}
            onChange={setFilter}
          >
            {shown.length === 0 ? (
              <section className="card">
                <EmptyState
                  icon="team"
                  title={t('team.noResults')}
                  text={t('team.noResultsText')}
                />
              </section>
            ) : phone ? (
              <AgentCards agents={shown} onOpen={(id) => open({ kind: 'agent', id })} />
            ) : (
              <AgentTable agents={shown} onOpen={(id) => open({ kind: 'agent', id })} />
            )}
          </Tabs>
        </>
      )}

      {dialog?.kind === 'new' && <NewAgentDialog onClose={close} onCreated={() => void reload()} />}
      {current && <AgentDialog agent={current} onClose={close} onChanged={() => void reload()} />}
    </>
  )
}

function StatusBadge({ agent }: { agent: TeamAgent }) {
  const { t } = useTranslation()
  const state = agentState(agent)
  return <Badge tone={STATE_TONE[state]}>{t(`team.status.${state}`)}</Badge>
}

function AgentTable({ agents, onOpen }: { agents: TeamAgent[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <section className="card">
      <div className="table-wrap" role="region" aria-label={t('nav.agents')} tabIndex={0}>
        <table className="table table-fixed table-fixed-xl">
          <caption className="visually-hidden">{t('nav.agents')}</caption>
          <AgentsHead />
          <tbody>
            {agents.map((a) => (
              <tr key={a.id}>
                <th scope="row">{a.full_name}</th>
                <td className="nowrap muted wide-only">{formatPhone(a.phone)}</td>
                <td>{agentNow(a, t)}</td>
                <td className="num">{a.joined ? a.visits : '—'}</td>
                <td className="num">{a.joined ? overdueCount(a) : '—'}</td>
                <td className="num">{a.joined ? returnShare(a) : '—'}</td>
                <td className="num">{a.joined ? <AgentScore agent={a} /> : '—'}</td>
                <td>
                  <StatusBadge agent={a} />
                </td>
                <td className="num">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpen(a.id)}
                    aria-label={t('team.manageLabel', { name: a.full_name })}
                  >
                    {t('team.manage')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function AgentCards({ agents, onOpen }: { agents: TeamAgent[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <ul className="catalog-cards" aria-label={t('nav.agents')}>
      {agents.map((a) => (
        <li key={a.id}>
          <button type="button" className="person-card" onClick={() => onOpen(a.id)}>
            <span className="catalog-card-head">
              <strong>{a.full_name}</strong>
              <StatusBadge agent={a} />
            </span>
            <span className="muted">
              {a.joined
                ? `${agentNow(a, t)} · ${t('team.visits', { count: a.visits })}`
                : agentNow(a, t)}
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
          </button>
        </li>
      ))}
    </ul>
  )
}

function inviteError(error: InviteError, t: Translate): string {
  return t(`invite.errors.${error}`, { min: 8 })
}

function NewAgentDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [phoneText, setPhoneText] = useState('')
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [link, setLink] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const phone = normalizePhone(phoneText)
    const next = {
      name: name.trim() ? undefined : t('team.invalid.name'),
      phone: phone ? undefined : t('team.invalid.phone'),
    }
    setErrors(next)
    if (next.name || next.phone || !phone) {
      focusFirstInvalid(form)
      return
    }
    setPending(true)
    setProblem(null)
    const result = await createAgent({ full_name: name.trim(), phone })
    setPending(false)
    if (result.error) {
      setProblem(inviteError(result.error, plain(t)))
      return
    }
    setLink(inviteUrl(result.data.code))
    onCreated()
  }

  return (
    <Dialog open onClose={onClose} title={t('team.newAgent')}>
      {link ? (
        <div className="stack">
          <LinkCard
            name={name.trim()}
            url={link}
            message={t('team.shareAgent')}
            note={t('team.agentLinkNote')}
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
            label={t('team.phone')}
            hint={t('team.phoneHint')}
            type="tel"
            inputMode="tel"
            value={phoneText}
            onChange={(e) => setPhoneText(e.target.value)}
            error={errors.phone}
            autoComplete="off"
          />
          {problem && (
            <p className="auth-notice auth-notice-error" role="alert">
              {problem}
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

function AgentDialog({
  agent,
  onClose,
  onChanged,
}: {
  agent: TeamAgent
  onClose: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [link, setLink] = useState<string | null>(null)
  const [pending, setPending] = useState<'link' | 'status' | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const off = agent.status === 'deactivated'

  async function newLink() {
    setPending('link')
    setProblem(null)
    const result = await issueInvite(agent.id)
    setPending(null)
    if (result.error) return setProblem(inviteError(result.error, plain(t)))
    setLink(inviteUrl(result.data.code))
    onChanged()
  }

  async function toggle() {
    if (!off && !confirm) return setConfirm(true)
    setPending('status')
    setProblem(null)
    const error = await setActive(agent.id, off)
    setPending(null)
    setConfirm(false)
    if (error) return setProblem(t(`team.errors.${error}`))
    onChanged()
    onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={agent.full_name}
      description={`${formatPhone(agent.phone)} · ${agentNow(agent, t)}`}
    >
      <div className="stack">
        {!off &&
          (link ? (
            <LinkCard
              name={agent.full_name}
              url={link}
              message={t('team.shareAgent')}
              note={t('team.agentLinkNote')}
            />
          ) : (
            <div className="inset stack-tight">
              <p className="muted">
                {agent.invite_expires_at
                  ? t('team.inviteExpires', { date: formatDate(agent.invite_expires_at) })
                  : t('team.noInvite')}
              </p>
              <p className="field-hint">{t('team.newLinkHint')}</p>
              <div className="row">
                <Button size="sm" loading={pending === 'link'} onClick={() => void newLink()}>
                  {t('team.newLink')}
                </Button>
              </div>
            </div>
          ))}
        {confirm && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t('team.deactivateAgentText')}
          </p>
        )}
        {problem && (
          <p className="auth-notice auth-notice-error" role="alert">
            {problem}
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

function AgentsHead() {
  const { t } = useTranslation()
  return (
    <thead>
      <tr>
        <th scope="col">{t('team.col.agent')}</th>
        <th scope="col" className="wide-only col-md">
          {t('team.col.phone')}
        </th>
        <th scope="col">{t('team.col.now')}</th>
        <th scope="col" className="num col-sm">
          {t('team.col.visits')}
        </th>
        <th scope="col" className="num col-sm">
          {t('team.col.overdue')}
        </th>
        <th scope="col" className="num col-sm">
          {t('team.col.returns')}
        </th>
        <th scope="col" className="num col-wide">
          {t('team.col.score')}
        </th>
        <th scope="col" className="col-md">
          {t('team.col.status')}
        </th>
        <th scope="col" className="col-md">
          <span className="visually-hidden">{t('team.col.actions')}</span>
        </th>
      </tr>
    </thead>
  )
}

/** Агенты без данных: поиск, вкладки и таблица (на телефоне — карточки). */
function AgentsSkeleton({ phone }: { phone: boolean }) {
  const rows = ['60%', '45%', '55%', '50%']
  return (
    <SkeletonRegion>
      <div className="field catalog-search">
        <label>
          <Skeleton width={60} />
        </label>
        <Skeleton shape="box" className="input" />
      </div>
      <div className="tabs">
        {[70, 110, 120].map((width) => (
          <Skeleton key={width} shape="box" className="tab" width={width} />
        ))}
      </div>
      <div className="tab-panel">
        {phone ? (
          <ul className="catalog-cards">
            {rows.map((width, index) => (
              <li key={index}>
                <div className="person-card">
                  <span className="catalog-card-head">
                    <strong>
                      <Skeleton width={120} />
                    </strong>
                    <Skeleton shape="box" className="badge" width={80} />
                  </span>
                  <span className="muted">
                    <Skeleton width={width} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <section className="card">
            <div className="table-wrap">
              <table className="table table-fixed table-fixed-xl">
                <AgentsHead />
                <tbody>
                  {rows.map((width, index) => (
                    <tr key={index}>
                      <th scope="row">
                        <Skeleton width={110} />
                      </th>
                      <td className="nowrap muted wide-only">
                        <Skeleton width={120} />
                      </td>
                      <td>
                        <Skeleton width={width} />
                      </td>
                      {[0, 1, 2, 3].map((i) => (
                        <td key={i} className="num">
                          <Skeleton width={24} />
                        </td>
                      ))}
                      <td>
                        <Skeleton shape="box" className="badge" width={80} />
                      </td>
                      <td className="num">
                        <Skeleton shape="box" className="btn btn-sm" width={100} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </SkeletonRegion>
  )
}
