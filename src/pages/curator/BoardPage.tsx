import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { CheckField, TextAreaField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Segmented } from '../../components/Segmented'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { plain } from '../../i18n'
import { changeAssignment, type AssignmentAction } from '../../lib/assignments'
import {
  actionsOf,
  byColumn,
  COLUMNS,
  daysLeft,
  loadAgents,
  loadBoard,
  loadBoardPeriods,
  pickAgents,
  saveRequirements,
  scorePercent,
  type AgentFilter,
  type BoardAgent,
  type BoardColumn,
  type BoardError,
  type BoardPeriod,
  type BoardTask,
} from '../../lib/board'
import { parseRequirements } from '../../lib/catalog'
import {
  bishkekDay,
  formatDate,
  formatDateTime,
  formatDay,
  formatMoney,
  formatPeriod,
} from '../../lib/format'
import { usePhone } from '../../lib/media'
import { invalidateWork, queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: BoardError }
  | { state: 'ready'; periods: BoardPeriod[]; tasks: BoardTask[] }

/** Периоды, затем задания выбранного. Нет периодов — пустая доска. */
function boardView(
  periods: UseQueryResult<BoardPeriod[], LoadError<BoardError>>,
  tasks: UseQueryResult<BoardTask[], LoadError<BoardError>>,
): Load {
  const p = viewOf(periods)
  if (p.state !== 'ready') return p
  if (!tasks.isEnabled) return { state: 'ready', periods: [], tasks: [] }
  const r = viewOf(tasks)
  if (r.state !== 'ready') return r
  return { state: 'ready', periods: p.data, tasks: r.data }
}

type Open =
  | { kind: 'assign'; task: BoardTask }
  | { kind: 'requirements'; task: BoardTask }
  | { kind: 'cancel'; task: BoardTask }
  | { kind: 'unassign'; task: BoardTask }
  | { kind: 'reopen'; task: BoardTask }

type Notice = { tone: 'error' | 'info'; text: string } | null

/** Сколько карточек показывать в колонке «Проверено», пока не нажали «Показать все». */
const CHECKED_SHOWN = 3

/** Доска периода куратора (#18): задания по колонкам, назначение агентов. */
export function BoardPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  const queryClient = useQueryClient()
  // Выбранный период; null — первый в списке.
  const [wanted, setWanted] = useState<string | null>(null)
  const periodsQuery = useQuery<BoardPeriod[], LoadError<BoardError>>({
    queryKey: queryKeys.board.periods(),
    queryFn: () => unwrap(loadBoardPeriods()),
  })
  const periods = periodsQuery.data
  const periodId = (periods?.find((p) => p.id === wanted) ?? periods?.[0])?.id ?? null
  const tasksQuery = useQuery<BoardTask[], LoadError<BoardError>>({
    queryKey: queryKeys.board.tasks(periodId ?? ''),
    queryFn: () => unwrap(loadBoard(periodId!)),
    enabled: periodId !== null,
  })
  const load = boardView(periodsQuery, tasksQuery)
  const [dialog, setDialog] = useState<Open | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [column, setColumn] = useState<BoardColumn>('planned')
  const opener = useRef<HTMLElement | null>(null)

  const ready = load.state === 'ready' ? load : null
  const period = ready?.periods.find((p) => p.id === periodId) ?? null
  const columns = byColumn(ready?.tasks ?? [])
  // Что требует действия куратора, — плашкой сверху: отказ и просрочка (колонка просрочки
  // на узком экране уходит за правый край доски).
  const alerts = (ready?.tasks ?? []).filter(
    (task) => task.status === 'declined' || task.status === 'overdue',
  )

  function open(next: Open, from?: HTMLElement | null) {
    opener.current = from ?? (document.activeElement as HTMLElement | null)
    setNotice(null)
    setDialog(next)
  }

  function close() {
    setDialog(null)
    const from = opener.current
    // Карточка могла уйти в другую колонку: тогда фокус — на заголовок.
    requestAnimationFrame(() => {
      if (from?.isConnected) from.focus()
      else document.getElementById('board-title')?.focus()
    })
  }

  async function finish(text: string) {
    setDialog(null)
    setNotice({ tone: 'info', text })
    // Доска и счётчики просрочки в периодах изменились, а с ними — агенты, очередь и остальное.
    await invalidateWork(queryClient)
    requestAnimationFrame(() => {
      const from = opener.current
      if (from?.isConnected) from.focus()
      else document.getElementById('board-title')?.focus()
    })
  }

  const place = (task: BoardTask) => `${task.brand_name}, ${task.address}`

  return (
    <>
      <title>{`${t('nav.board')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          {!period && load.state === 'loading' && (
            <p className="muted">
              <Skeleton width={260} />
            </p>
          )}
          {period && (
            <p className="muted">
              {t('board.period', { period: formatPeriod(period.starts_on, period.ends_on) })}
              {' · '}
              {deadlineText(plain(t), period.deadline)}
            </p>
          )}
          <h1 id="board-title" tabIndex={-1}>
            {t('board.title')}
          </h1>
        </div>
        <div className="row-wrap page-actions">
          {ready && ready.periods.length > 1 && (
            <label className="board-period">
              <span className="visually-hidden">{t('board.periodLabel')}</span>
              <select
                className="input select"
                value={periodId ?? ''}
                onChange={(event) => {
                  setNotice(null)
                  setWanted(event.target.value)
                }}
              >
                {ready.periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatPeriod(p.starts_on, p.ends_on)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!phone && (
            <ButtonLink variant="light" to="/curator/agents">
              <Icon name="plus" size={16} />
              {t('board.addAgent')}
            </ButtonLink>
          )}
        </div>
      </header>

      {load.state === 'loading' && <BoardSkeleton phone={phone} />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(`board.errors.${load.error === 'network' ? 'network' : 'load'}`)}
            onRetry={() =>
              void (periodsQuery.isError ? periodsQuery.refetch() : tasksQuery.refetch())
            }
          />
        </section>
      )}

      {ready && (
        <div className="stack-section">
          {notice && (
            <p
              className={`auth-notice auth-notice-${notice.tone}`}
              role={notice.tone === 'error' ? 'alert' : 'status'}
            >
              {notice.text}
            </p>
          )}

          {ready.periods
            .filter((p) => p.id !== periodId && p.overdue > 0)
            .map((p) => (
              <div key={p.id} className="auth-notice auth-notice-warn board-alert">
                <span>
                  {t('board.periodOverdue', {
                    period: formatPeriod(p.starts_on, p.ends_on),
                    count: p.overdue,
                  })}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t('board.openPeriod', {
                    period: formatPeriod(p.starts_on, p.ends_on),
                  })}
                  onClick={() => {
                    setNotice(null)
                    setWanted(p.id)
                    void queryClient
                      .prefetchQuery({
                        queryKey: queryKeys.board.tasks(p.id),
                        queryFn: () => unwrap(loadBoard(p.id)),
                      })
                      .then(() =>
                        requestAnimationFrame(() =>
                          document.getElementById('board-title')?.focus(),
                        ),
                      )
                  }}
                >
                  {t('board.open')}
                </Button>
              </div>
            ))}

          {alerts.map((task) => (
            <div key={task.id} className="auth-notice auth-notice-warn board-alert">
              <span>
                {task.status === 'overdue'
                  ? t('board.overdueAlert', {
                      agent: task.agent_name ?? t('board.agent'),
                      place: place(task),
                    })
                  : t('board.declinedAlert', {
                      agent: task.agent_name ?? t('board.agent'),
                      place: place(task),
                      reason: task.reason ?? '',
                    })}
              </span>
              <Button
                size="sm"
                variant="secondary"
                aria-label={`${t('board.actions.reassign')}: ${place(task)}`}
                onClick={(event) => open({ kind: 'assign', task }, event.currentTarget)}
              >
                {t('board.actions.reassign')}
              </Button>
            </div>
          ))}

          {ready.tasks.length === 0 ? (
            <section className="card">
              <EmptyState icon="board" title={t('board.empty')} text={t('board.emptyText')} />
            </section>
          ) : phone ? (
            <Tabs
              label={t('board.columnsLabel')}
              value={column}
              onChange={setColumn}
              items={COLUMNS.filter(
                (c) => c === column || columns.get(c)!.length > 0 || c !== 'overdue',
              ).map((c) => ({
                id: c,
                label: t('board.columnTab', {
                  name: t(`board.columns.${c}`),
                  count: columns.get(c)!.length,
                }),
              }))}
            >
              <ColumnCards column={column} tasks={columns.get(column)!} onOpen={open} headless />
            </Tabs>
          ) : (
            <div className="board" role="region" aria-label={t('board.columnsLabel')} tabIndex={0}>
              {COLUMNS.map((c) => (
                <ColumnCards key={c} column={c} tasks={columns.get(c)!} onOpen={open} />
              ))}
            </div>
          )}
        </div>
      )}

      {dialog?.kind === 'assign' && (
        <AssignDialog
          task={dialog.task}
          onClose={close}
          onDone={(name) =>
            void finish(t('board.done.assign', { name, place: place(dialog.task) }))
          }
        />
      )}
      {dialog?.kind === 'requirements' && (
        <RequirementsDialog
          task={dialog.task}
          onClose={close}
          onDone={() => void finish(t('board.done.requirements'))}
        />
      )}
      {(dialog?.kind === 'cancel' || dialog?.kind === 'unassign' || dialog?.kind === 'reopen') && (
        <ActionDialog
          kind={dialog.kind}
          task={dialog.task}
          onClose={close}
          onDone={() => void finish(t(`board.done.${dialog.kind}`))}
        />
      )}
    </>
  )
}

function deadlineText(t: ReturnType<typeof plain>, deadline: string) {
  // Дедлайн — начало следующего дня по Бишкеку: последний день сдачи — день до него.
  const days = daysLeft(deadline, Date.now())
  if (days < 0 || (days === 0 && new Date(deadline).getTime() <= Date.now()))
    return t('board.deadlinePassed', {
      date: formatDate(new Date(new Date(deadline).getTime() - 1)),
    })
  if (days <= 1) return t('board.deadlineToday')
  return t('board.daysLeft', { count: days - 1 })
}

/** Доска без данных: настоящие названия колонок, в колонках — заготовки карточек. */
function BoardSkeleton({ phone }: { phone: boolean }) {
  const { t } = useTranslation()
  if (phone)
    return (
      <SkeletonRegion className="stack-section">
        <div className="tabs">
          {COLUMNS.filter((c) => c !== 'overdue').map((c) => (
            <span key={c} className="tab">
              {t(`board.columns.${c}`)} · <Skeleton width={8} />
            </span>
          ))}
        </div>
        <div className="tab-panel">
          <section className="board-column">
            <ul className="board-cards">
              <li>
                <BoardCardSkeleton />
              </li>
              <li>
                <BoardCardSkeleton />
              </li>
            </ul>
          </section>
        </div>
      </SkeletonRegion>
    )
  return (
    <SkeletonRegion className="stack-section">
      <div className="board">
        {COLUMNS.map((c) => (
          <section key={c} className={`board-column board-column-${c}`}>
            <h2 className="board-column-head">
              <span>{t(`board.columns.${c}`)}</span>
              <span className="board-count">
                <Skeleton width={8} />
              </span>
            </h2>
            {c === 'overdue' ? (
              <p className="muted board-empty">
                <Skeleton width={50} />
              </p>
            ) : (
              <ul className="board-cards">
                <li>
                  <BoardCardSkeleton agent={c !== 'planned'} />
                </li>
              </ul>
            )}
          </section>
        ))}
      </div>
    </SkeletonRegion>
  )
}

function BoardCardSkeleton({ agent = true }: { agent?: boolean }) {
  return (
    <article className="card board-card">
      <div className="board-card-head">
        <p className="board-brand">
          <Skeleton width={80} />
        </p>
      </div>
      <p className="muted board-address">
        <Skeleton width={110} />
      </p>
      {agent && (
        <p className="board-agent">
          <Skeleton shape="circle" width={16} />
          <Skeleton width={90} />
        </p>
      )}
      <p className="muted">
        <Skeleton width="75%" />
      </p>
      <div className="board-actions">
        <Skeleton shape="box" className="btn btn-sm" width={110} />
      </div>
    </article>
  )
}

function ColumnCards({
  column,
  tasks,
  onOpen,
  headless,
}: {
  column: BoardColumn
  tasks: BoardTask[]
  onOpen: (next: Open, from?: HTMLElement | null) => void
  headless?: boolean
}) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const headingId = `board-column-${column}`
  const limit = column === 'checked' && !all ? CHECKED_SHOWN : tasks.length
  const shown = tasks.slice(0, limit)
  const hidden = tasks.length - shown.length
  return (
    <section
      className={`board-column board-column-${column}`}
      aria-label={t('board.columnTab', { name: t(`board.columns.${column}`), count: tasks.length })}
    >
      {!headless && (
        <h2 id={headingId} className="board-column-head">
          <span>{t(`board.columns.${column}`)}</span>
          <span className="visually-hidden">{' · '}</span>
          <span className="board-count">{tasks.length}</span>
        </h2>
      )}
      {tasks.length === 0 ? (
        <p className="muted board-empty">{t('board.columnEmpty')}</p>
      ) : (
        <ul className="board-cards">
          {shown.map((task) => (
            <li key={task.id}>
              <TaskCard task={task} onOpen={onOpen} heading={headless ? 'h2' : 'h3'} />
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" className="text-link board-more" onClick={() => setAll(true)}>
          {t('board.more', { count: hidden })}
        </button>
      )}
    </section>
  )
}

function TaskCard({
  task,
  onOpen,
  heading: Heading,
}: {
  task: BoardTask
  onOpen: (next: Open, from?: HTMLElement | null) => void
  /** На телефоне колонка без заголовка: карточка — h2, иначе h3. */
  heading: 'h2' | 'h3'
}) {
  const { t } = useTranslation()
  const can = actionsOf(task)
  const percent = scorePercent(task)
  const over =
    task.receipt_amount !== null && task.receipt_amount > task.check_limit
      ? task.receipt_amount - task.check_limit
      : 0
  const label = (action: string) =>
    t('board.actionLabel', { action, brand: task.brand_name, address: task.address })

  const primary: { kind: Open['kind']; text: string } | null =
    task.status === 'planned'
      ? { kind: 'assign', text: t('board.actions.assign') }
      : task.status === 'declined' || task.status === 'overdue'
        ? { kind: 'assign', text: t('board.actions.reassign') }
        : null

  return (
    <article className={`card board-card board-card-${task.status}`}>
      <div className="board-card-head">
        <Heading className="board-brand">{task.brand_name}</Heading>
        {percent !== null && (
          <Badge tone={percent >= 85 ? 'teal' : percent >= 70 ? 'sand' : 'danger'}>
            <span aria-hidden="true">{t('board.score', { percent })}</span>
            <span className="visually-hidden">{t('board.scoreLabel', { percent })}</span>
          </Badge>
        )}
      </div>
      <p className="muted board-address">{task.address}</p>

      {task.status !== 'planned' && (
        <p className="board-agent">
          <Icon name="user" size={16} />
          <span>{task.agent_name ?? t('board.noAgent')}</span>
        </p>
      )}

      <StateLine task={task} />

      {task.requirements.length > 0 && (
        <ul className="board-requirements" aria-label={t('board.assignDialog.requirements')}>
          {task.requirements.map((text, index) => (
            <li key={index}>{text}</li>
          ))}
        </ul>
      )}

      {task.status === 'planned' && (
        <p className="field-hint">
          {t('board.checkLimit', { sum: formatMoney(task.check_limit) })}
        </p>
      )}

      {task.receipt_amount !== null && (
        <p className={over > 0 ? 'board-over' : 'muted'}>
          {over > 0
            ? t('board.receiptOver', {
                sum: formatMoney(task.receipt_amount),
                over: formatMoney(over),
              })
            : t('board.receipt', { sum: formatMoney(task.receipt_amount) })}
          {task.photos !== null &&
            task.photos > 0 &&
            ` · ${t('board.photos', { count: task.photos })}`}
        </p>
      )}

      <div className="board-actions">
        {primary && (
          <Button
            size="sm"
            onClick={(event) => onOpen({ kind: primary.kind, task }, event.currentTarget)}
            aria-label={label(primary.text)}
          >
            {primary.text}
          </Button>
        )}
        {task.status === 'curator_review' && (
          <ButtonLink
            size="sm"
            variant="secondary"
            to="/curator/review"
            aria-label={label(t('board.actions.review'))}
          >
            {t('board.actions.review')}
          </ButtonLink>
        )}
        {can.reopen && (
          <Button
            size="sm"
            variant="secondary"
            onClick={(event) => onOpen({ kind: 'reopen', task }, event.currentTarget)}
            aria-label={label(t('board.actions.reopen'))}
          >
            {t('board.actions.reopen')}
          </Button>
        )}
        {can.assign && !primary && (
          <TextAction
            text={t('board.actions.reassign')}
            label={label(t('board.actions.reassign'))}
            onClick={(el) => onOpen({ kind: 'assign', task }, el)}
          />
        )}
        {can.requirements && task.status !== 'planned' && (
          <TextAction
            text={t('board.actions.requirements')}
            label={label(t('board.actions.requirements'))}
            onClick={(el) => onOpen({ kind: 'requirements', task }, el)}
          />
        )}
        {can.unassign && (
          <TextAction
            text={t('board.actions.unassign')}
            label={label(t('board.actions.unassign'))}
            onClick={(el) => onOpen({ kind: 'unassign', task }, el)}
          />
        )}
        {can.cancel && (
          <TextAction
            danger
            text={t('board.actions.cancel')}
            label={label(t('board.actions.cancel'))}
            onClick={(el) => onOpen({ kind: 'cancel', task }, el)}
          />
        )}
      </div>
    </article>
  )
}

function TextAction({
  text,
  label,
  onClick,
  danger,
}: {
  text: string
  label: string
  onClick: (el: HTMLElement) => void
  danger?: boolean
}) {
  return (
    <button
      type="button"
      className={danger ? 'text-link board-link board-link-danger' : 'text-link board-link'}
      aria-label={label}
      onClick={(event) => onClick(event.currentTarget)}
    >
      {text}
    </button>
  )
}

function StateLine({ task }: { task: BoardTask }) {
  const { t } = useTranslation()
  let text: string | null = null
  let tone: 'muted' | 'warn' | 'danger' = 'muted'
  switch (task.status) {
    case 'assigned':
      text = t('board.state.assigned')
      break
    case 'accepted':
      text = t('board.state.accepted')
      break
    case 'declined':
      text = t('board.state.declined', { reason: task.reason ?? '' })
      tone = 'danger'
      break
    case 'in_progress':
      text =
        task.answered > 0
          ? t('board.state.draft', { answered: task.answered, total: task.questions })
          : t('board.state.notStarted')
      break
    case 'returned':
      text = t('board.state.returned', { comment: task.return_comment ?? '' })
      tone = 'warn'
      break
    case 'admin_review':
      text = t('board.state.admin_review')
      break
    case 'approved':
      text = t('board.state.approved')
      break
    case 'overdue':
      text = t('board.state.overdue')
      tone = 'danger'
      break
  }
  const late =
    task.late_until && ['assigned', 'accepted', 'in_progress'].includes(task.status)
      ? t('board.state.lateUntil', { date: formatDateTime(task.late_until) })
      : null
  if (!text && !late) return null
  return (
    <>
      {text && <p className={`board-state board-state-${tone}`}>{text}</p>}
      {late && <p className="board-state board-state-warn">{late}</p>}
    </>
  )
}

function AssignDialog({
  task,
  onClose,
  onDone,
}: {
  task: BoardTask
  onClose: () => void
  onDone: (name: string) => void
}) {
  const { t } = useTranslation()
  // Список агентов грузится при открытии окна.
  const agentsQuery = useQuery<BoardAgent[], LoadError<BoardError>>({
    queryKey: queryKeys.board.agents(task.id),
    queryFn: () => unwrap(loadAgents(task.id)),
  })
  const agentsView = viewOf(agentsQuery)
  const agents = agentsView.state === 'ready' ? agentsView.data : null
  const loadError = agentsView.state === 'error' ? agentsView.error : null
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<AgentFilter>('all')
  const [chosen, setChosen] = useState<string | null>(null)
  const [requirements, setRequirements] = useState(task.requirements.join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Один id на все нажатия «Назначить» после ошибки сети: повтор не станет вторым действием.
  const request = useRef(crypto.randomUUID())
  const editable = actionsOf(task).requirements

  // Просроченное прежнему агенту не переназначают: для него есть «Разрешить сдать».
  const candidates =
    agents && task.status === 'overdue' ? agents.filter((a) => a.id !== task.agent_id) : agents
  const list = candidates ? pickAgents(candidates, query, filter) : []
  // Выбранный, но скрытый поиском или фильтром агент не назначается вслепую.
  const picked = list.find((a) => a.id === chosen) ?? null

  async function submit() {
    if (!picked) return
    setBusy(true)
    setError(null)
    const wanted = parseRequirements(requirements)
    if (editable && wanted.join('\n') !== task.requirements.join('\n')) {
      const saved = await saveRequirements(task.id, wanted)
      if (saved) {
        setBusy(false)
        return setError(t('board.errors.requirements'))
      }
    }
    const result = await changeAssignment(task.id, 'assign', {
      agent: picked.id,
      request: request.current,
    })
    setBusy(false)
    if (result.error) return setError(t(`assignment.errors.${result.error}`))
    onDone(picked.full_name)
  }

  return (
    <Dialog
      open
      wide
      onClose={() => {
        // Пока идёт запрос, окно не закрывается: иначе действие уйдёт без ведома человека.
        if (!busy) onClose()
      }}
      title={t('board.assignDialog.title')}
      description={`${task.brand_name}, ${task.address}`}
      actions={
        <>
          <Button variant="light" onClick={onClose} disabled={busy}>
            {t('board.close')}
          </Button>
          <Button loading={busy} disabled={!picked || busy} onClick={() => void submit()}>
            {picked
              ? t('board.assignDialog.submit', { name: picked.full_name })
              : t('board.assignDialog.submitEmpty')}
          </Button>
        </>
      }
    >
      <div className="stack-tight">
        {task.status === 'overdue' && (
          <p className="auth-notice auth-notice-info">{t('board.assignDialog.overdueHint')}</p>
        )}
        <TextField
          label={t('board.assignDialog.search')}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Segmented
          label={t('board.assignDialog.filterLabel')}
          value={filter}
          onChange={setFilter}
          options={[
            {
              value: 'all',
              label: t('board.assignDialog.all', { count: candidates?.length ?? 0 }),
            },
            { value: 'free', label: t('board.assignDialog.free') },
            { value: 'new', label: t('board.assignDialog.new') },
          ]}
        />

        {loadError && (
          <ErrorState
            text={t(
              loadError === 'network' ? 'board.errors.network' : 'board.assignDialog.loadError',
            )}
            onRetry={() => void agentsQuery.refetch()}
          />
        )}
        {!agents && !loadError && <LoadingState />}
        {candidates && candidates.length === 0 && (
          <p className="muted">{t('board.assignDialog.noAgents')}</p>
        )}
        {candidates && candidates.length > 0 && (
          <fieldset className="board-agents">
            <legend className="visually-hidden">{t('board.agent')}</legend>
            {list.length === 0 && <p className="muted">{t('board.assignDialog.none')}</p>}
            {list.map((agent) => (
              <CheckField
                key={agent.id}
                radio
                name="board-agent"
                checked={chosen === agent.id}
                onChange={() => {
                  // Другой агент — другое действие: новый id, иначе база сочтёт его повтором.
                  request.current = crypto.randomUUID()
                  setChosen(agent.id)
                }}
                label={agent.full_name}
                hint={agentLine(plain(t), agent, task)}
                className={agent.last_visit_at ? 'board-agent-repeat' : undefined}
              />
            ))}
            {list.length > 0 && (
              <p className="field-hint">
                {t('board.assignDialog.shown', { shown: list.length, total: candidates.length })}
              </p>
            )}
          </fieldset>
        )}

        {picked?.last_visit_at && (
          <p className="auth-notice auth-notice-warn" role="status">
            {t('board.assignDialog.repeat', { date: visitDate(picked.last_visit_at) })}
          </p>
        )}

        {editable ? (
          <TextAreaField
            label={t('board.assignDialog.requirements')}
            hint={t('board.assignDialog.requirementsHint')}
            value={requirements}
            onChange={(event) => setRequirements(event.target.value)}
          />
        ) : (
          task.requirements.length > 0 && (
            <div className="stack-tight">
              <h3 className="field-label">{t('board.assignDialog.requirements')}</h3>
              <ul className="board-requirements">
                {task.requirements.map((text, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
              <p className="field-hint">{t('board.assignDialog.requirementsLocked')}</p>
            </div>
          )
        )}

        {error && (
          <p className="auth-notice auth-notice-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}

/** Дата прошлого визита: без года, если он в этом году. */
function visitDate(value: string) {
  const day = bishkekDay(value)
  return day.slice(0, 4) === bishkekDay(new Date()).slice(0, 4) ? formatDay(day) : formatDate(value)
}

function agentLine(t: ReturnType<typeof plain>, agent: BoardAgent, task: BoardTask) {
  const where = agent.last_visit_at
    ? t('board.assignDialog.wasHere', { date: visitDate(agent.last_visit_at) })
    : t('board.assignDialog.neverHere')
  const load =
    agent.id === task.agent_id
      ? t('board.assignDialog.current')
      : agent.active_tasks === 0
        ? t('board.assignDialog.noTasks')
        : t('board.assignDialog.tasks', { count: agent.active_tasks })
  return `${where} · ${load}`
}

function RequirementsDialog({
  task,
  onClose,
  onDone,
}: {
  task: BoardTask
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(task.requirements.join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setError(null)
    const failed = await saveRequirements(task.id, parseRequirements(text))
    setBusy(false)
    if (failed)
      return setError(
        t(failed === 'network' ? 'board.errors.network' : 'board.errors.requirements'),
      )
    onDone()
  }

  return (
    <Dialog
      open
      onClose={() => {
        // Пока идёт запрос, окно не закрывается: иначе действие уйдёт без ведома человека.
        if (!busy) onClose()
      }}
      title={t('board.requirementsDialog.title')}
      description={`${task.brand_name}, ${task.address}`}
      actions={
        <>
          <Button variant="light" onClick={onClose} disabled={busy}>
            {t('board.close')}
          </Button>
          <Button loading={busy} disabled={busy} onClick={() => void save()}>
            {t('board.requirementsDialog.save')}
          </Button>
        </>
      }
    >
      <TextAreaField
        label={t('board.requirementsDialog.label')}
        hint={t('board.requirementsDialog.hint')}
        rows={5}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {error && (
        <p className="auth-notice auth-notice-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}

function ActionDialog({
  kind,
  task,
  onClose,
  onDone,
}: {
  kind: 'cancel' | 'unassign' | 'reopen'
  task: BoardTask
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef(crypto.randomUUID())
  const [reasonError, setReasonError] = useState(false)
  const reasonField = useRef<HTMLTextAreaElement>(null)
  const vars = {
    place: `${task.brand_name}, ${task.address}`,
    agent: task.agent_name ?? t('board.agent'),
  }

  async function confirm() {
    if (kind === 'cancel' && !reason.trim()) {
      setReasonError(true)
      reasonField.current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    const action: AssignmentAction = kind
    const result = await changeAssignment(task.id, action, {
      comment: kind === 'cancel' ? reason.trim() : undefined,
      request: request.current,
    })
    setBusy(false)
    if (result.error) return setError(t(`assignment.errors.${result.error}`))
    onDone()
  }

  return (
    <Dialog
      open
      onClose={() => {
        // Пока идёт запрос, окно не закрывается: иначе действие уйдёт без ведома человека.
        if (!busy) onClose()
      }}
      title={t(`board.${kind}Dialog.title`)}
      description={t(`board.${kind}Dialog.text`, vars)}
      actions={
        <>
          <Button variant="light" onClick={onClose} disabled={busy}>
            {kind === 'cancel' ? t('board.cancelDialog.keep') : t('board.close')}
          </Button>
          <Button
            variant={kind === 'reopen' ? 'primary' : 'danger'}
            loading={busy}
            disabled={busy}
            onClick={() => void confirm()}
          >
            {t(`board.${kind}Dialog.confirm`)}
          </Button>
        </>
      }
    >
      {kind === 'cancel' && (
        <TextAreaField
          label={t('board.cancelDialog.reason')}
          hint={t('board.cancelDialog.reasonHint')}
          error={reasonError ? t('assignment.errors.comment_required') : undefined}
          ref={reasonField}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value)
            setReasonError(false)
          }}
          required
        />
      )}
      {error && (
        <p className="auth-notice auth-notice-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
