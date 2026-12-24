import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useBlocker } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { TextAreaField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Segmented } from '../../components/Segmented'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { parseRequirements } from '../../lib/catalog'
import {
  formatDate,
  formatDateTime,
  formatDayShort,
  formatNumber,
  formatPeriod,
} from '../../lib/format'
import { useCityAdmin } from '../../lib/auth'
import { usePhone } from '../../lib/media'
import { invalidateWork, queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  byCity,
  deadlineDay,
  effective,
  lastScore,
  loadPeriods,
  loadPlan,
  locks,
  problemsOf,
  sameChoice,
  savedChoice,
  sentChoice,
  savePlan,
  sendPlan,
  setDeadline,
  summarize,
  type PlanChoice,
  type PlanCurator,
  type PlanError,
  type PlanPeriod,
  type PlanProblem,
  type PlanRow,
} from '../../lib/plan'

type Which = 'current' | 'next'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: PlanError }
  | {
      state: 'ready'
      periods: PlanPeriod[]
      rows: PlanRow[]
      curators: PlanCurator[]
    }

interface PlanData {
  rows: PlanRow[]
  curators: PlanCurator[]
}

/** По умолчанию — текущий период, пока его план не отправлен; потом следующий. */
const defaultWhich = (periods: PlanPeriod[]): Which =>
  periods[0]?.plan_sent_at && periods[1] ? 'next' : 'current'

const periodOf = (periods: PlanPeriod[], which: Which) => periods[which === 'next' ? 1 : 0]

function planView(
  periods: UseQueryResult<PlanPeriod[], LoadError<PlanError>>,
  plan: UseQueryResult<PlanData, LoadError<PlanError>>,
  period: PlanPeriod | undefined,
): Load {
  const p = viewOf(periods)
  if (p.state !== 'ready') return p
  if (!period) return { state: 'error', error: 'not_found' }
  const r = viewOf(plan)
  if (r.state !== 'ready') return r
  return { state: 'ready', periods: p.data, ...r.data }
}

type Notice = { tone: 'error' | 'info'; text: string } | null

type Open =
  | { kind: 'requirements'; row: PlanRow }
  | { kind: 'deadline' }
  | { kind: 'send' }
  | { kind: 'problems'; list: { row: PlanRow; problem: PlanProblem }[] }

/** План периода (#17): какие локации посетить, кто из кураторов их получит. */
export function PlanPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  // Период общий для всей сети: его дедлайн меняет только админ сети (#42).
  const cityAdmin = useCityAdmin()
  const queryClient = useQueryClient()
  // Период, выбранный на экране; null — по умолчанию (defaultWhich).
  const [picked, setPicked] = useState<Which | null>(null)
  const periodsQuery = useQuery<PlanPeriod[], LoadError<PlanError>>({
    queryKey: queryKeys.plan.periods(),
    queryFn: () => unwrap(loadPeriods()),
  })
  const periods = periodsQuery.data
  const which = picked ?? (periods ? defaultWhich(periods) : null)
  // Период по умолчанию выбирается один раз — по свежему списку после открытия экрана (из кэша
  // он может быть старым). Дальше его меняет только админ: фоновое обновление с новым
  // plan_sent_at не переключает экран на следующий период под несохранёнными правками.
  if (picked === null && which !== null && periodsQuery.isFetchedAfterMount) setPicked(which)
  const shownPeriod = periods && which ? periodOf(periods, which) : undefined
  const planQuery = useQuery<PlanData, LoadError<PlanError>>({
    queryKey: queryKeys.plan.rows(shownPeriod?.id ?? ''),
    queryFn: () => unwrap(loadPlan(shownPeriod!.id)),
    enabled: !!shownPeriod,
  })
  const load = planView(periodsQuery, planQuery, shownPeriod)
  // Правки на экране поверх сохранённого: ключ — локация.
  const [choices, setChoices] = useState<Map<string, PlanChoice>>(new Map())
  const [busy, setBusy] = useState<'save' | 'send' | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [dialog, setDialog] = useState<Open | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  /**
   * Сохранённое изменилось: свежие строки из базы, правки на экране — заново. План задаёт
   * задания: доска, очередь и остальное, где они видны, тоже устарели.
   */
  async function reload() {
    await invalidateWork(queryClient)
    setChoices(new Map())
  }

  const ready = load.state === 'ready' ? load : null
  const period = ready && which ? ready.periods[which === 'next' ? 1 : 0] : undefined

  const current = useCallback(
    (row: PlanRow) => choices.get(row.location_id) ?? savedChoice(row),
    [choices],
  )
  const dirty =
    ready?.rows.some((row) => {
      const choice = choices.get(row.location_id)
      return choice !== undefined && !sameChoice(choice, savedChoice(row))
    }) ?? false
  const pending = ready?.rows.some((row) => row.item_changed) ?? false

  // Переход внутри приложения с несохранёнными правками — спрашиваем сами.
  const blocker = useBlocker(dirty)

  // Уйти со страницы с несохранёнными правками — браузер переспросит.
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function choose(row: PlanRow, patch: Partial<PlanChoice>) {
    // Правки начаты на этом периоде: он больше не меняется сам.
    setPicked(which)
    setNotice(null)
    setChoices((prev) => new Map(prev).set(row.location_id, { ...current(row), ...patch }))
  }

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

  async function save(): Promise<boolean> {
    if (!ready || !period) return false
    // Отправленный план сдвигает период по умолчанию на следующий: остаёмся на этом.
    setPicked(which)
    const error = await savePlan(period.id, ready.rows, choices)
    if (error) {
      setNotice({ tone: 'error', text: t(`plan.errors.${error}`) })
      return false
    }
    return true
  }

  async function onSave() {
    setBusy('save')
    const ok = await save()
    if (ok) {
      await reload()
      setNotice({ tone: 'info', text: t('plan.saved') })
    }
    setBusy(null)
    // Кнопка сохранения становится неактивной: фокус — на заголовок, а не в никуда.
    if (ok) focusTitle()
  }

  function onSend() {
    if (!ready) return
    const list = ready.rows.flatMap((row) =>
      problemsOf(row, current(row), ready.curators).map((problem) => ({ row, problem })),
    )
    open(list.length ? { kind: 'problems', list } : { kind: 'send' })
  }

  async function confirmSend() {
    if (!period) return
    setBusy('send')
    setDialog(null)
    const ok = await save()
    if (!ok) return setBusy(null)
    const result = await sendPlan(period.id)
    if (result.error) {
      // Черновик уже сохранён: показываем его, а ошибку — сверху.
      await reload()
      setNotice({ tone: 'error', text: t(`plan.errors.${result.error}`) })
    } else {
      await reload()
      setNotice({
        tone: 'info',
        text: result.data ? t('plan.sentDone', { count: result.data }) : t('plan.sentNothing'),
      })
    }
    setBusy(null)
    focusTitle()
  }

  async function switchPeriod(next: Which) {
    // Правки текущего периода не теряются: сохраняем черновик перед переходом.
    if (dirty && !(await save())) return
    setNotice(null)
    // Как раньше: экран переключается, когда новый период уже загружен.
    const nextPeriod = periods && periodOf(periods, next)
    await queryClient.invalidateQueries({ queryKey: queryKeys.plan.periods() })
    if (nextPeriod)
      await queryClient.prefetchQuery({
        queryKey: queryKeys.plan.rows(nextPeriod.id),
        queryFn: () => unwrap(loadPlan(nextPeriod.id)),
        staleTime: 0,
      })
    setPicked(next)
    setChoices(new Map())
    focusTitle()
  }

  function focusTitle() {
    requestAnimationFrame(() => document.getElementById('plan-title')?.focus())
  }

  const summary = ready ? summarize(ready.rows, choices, ready.curators) : null
  const canEdit = !phone

  return (
    <>
      <title>{`${t('nav.plan')} · ${t('app.name')}`}</title>
      <header className="page-header">
        {phone && (
          <Link className="round-link" to="/admin/more" aria-label={t('nav.back')}>
            <Icon name="back" />
          </Link>
        )}
        <div className="page-title">
          <p className="muted">{t(which === 'next' ? 'plan.next' : 'plan.current')}</p>
          <h1 id="plan-title" tabIndex={-1}>
            {period ? (
              t('plan.title', { period: formatPeriod(period.starts_on, period.ends_on) })
            ) : load.state === 'loading' ? (
              <>
                <span className="visually-hidden">{t('nav.plan')}</span>
                <Skeleton width={phone ? '70%' : 340} />
              </>
            ) : (
              t('nav.plan')
            )}
          </h1>
        </div>
        {canEdit && load.state === 'loading' && (
          <div className="row-wrap page-actions" aria-hidden="true">
            <Skeleton shape="box" className="btn btn-md" width={160} />
            <Skeleton shape="box" className="btn btn-md" width={200} />
          </div>
        )}
        {canEdit && ready && (
          <div className="row-wrap page-actions">
            <Button
              variant="light"
              loading={busy === 'save'}
              disabled={busy !== null || !dirty}
              onClick={() => void onSave()}
            >
              {t('plan.save')}
            </Button>
            <Button
              loading={busy === 'send'}
              disabled={
                busy !== null ||
                ready.rows.length === 0 ||
                (period?.plan_sent_at !== null && !dirty && !pending)
              }
              onClick={onSend}
            >
              {t(period?.plan_sent_at ? 'plan.sendChanges' : 'plan.send')}
              <Icon name="send" size={16} />
            </Button>
          </div>
        )}
      </header>

      {load.state === 'loading' && (
        <PlanSkeleton phone={phone} deadlineEdit={canEdit && !cityAdmin} />
      )}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(`plan.errors.${load.error === 'network' ? 'network' : 'load'}`)}
            onRetry={() =>
              void (periodsQuery.isError ? periodsQuery.refetch() : planQuery.refetch())
            }
          />
        </section>
      )}

      {ready && period && summary && (
        <div className="stack-section">
          <div className="plan-bar">
            <Segmented
              label={t('plan.periodLabel')}
              value={which ?? 'current'}
              options={[
                {
                  value: 'current',
                  // На телефоне — только даты: «текущий» и «следующий» уже в заголовке.
                  label: phone
                    ? formatPeriod(ready.periods[0]!.starts_on, ready.periods[0]!.ends_on)
                    : `${t('plan.current')} · ${formatPeriod(ready.periods[0]!.starts_on, ready.periods[0]!.ends_on)}`,
                },
                ...(ready.periods[1]
                  ? [
                      {
                        value: 'next' as const,
                        label: phone
                          ? formatPeriod(ready.periods[1].starts_on, ready.periods[1].ends_on)
                          : `${t('plan.next')} · ${formatPeriod(ready.periods[1].starts_on, ready.periods[1].ends_on)}`,
                      },
                    ]
                  : []),
              ]}
              onChange={(next) => void switchPeriod(next)}
            />
            <p className="muted" role="status">
              {dirty
                ? t('plan.unsaved')
                : period.plan_sent_at
                  ? `${t('plan.sentAt', { date: formatDateTime(period.plan_sent_at) })}${pending ? ` ${t('plan.pendingChanges')}` : ''}`
                  : t('plan.notSent')}
            </p>
          </div>

          {phone && <p className="inset muted">{t('plan.readOnly')}</p>}
          {notice && (
            <p
              className={`auth-notice auth-notice-${notice.tone}`}
              role={notice.tone === 'error' ? 'alert' : 'status'}
            >
              {notice.text}
            </p>
          )}

          <div className="plan-stats">
            <section className="card stack-tight">
              <h2 className="muted plan-stat-label">{t('plan.stats.included')}</h2>
              <p className="metric">
                {summary.included}{' '}
                <span className="metric-sub">{t('plan.stats.of', { total: summary.total })}</span>
              </p>
            </section>
            <section className="card stack-tight">
              <h2 className="muted plan-stat-label">{t('plan.stats.deadline')}</h2>
              <p className="metric">{formatDayShort(deadlineDay(period.deadline))}</p>
              {canEdit && !cityAdmin && (
                <button
                  type="button"
                  className="text-link plan-stat-action"
                  onClick={() => open({ kind: 'deadline' })}
                >
                  {t('plan.stats.deadlineEdit')}
                </button>
              )}
            </section>
            <section className="card stack-tight">
              <h2 className="muted plan-stat-label">{t('plan.stats.compensation')}</h2>
              <p className="metric">
                {formatNumber(summary.compensation)}{' '}
                <span className="metric-sub">{t('plan.stats.som')}</span>
              </p>
            </section>
            <section className="card stack-tight">
              <h2 className="muted plan-stat-label">{t('plan.stats.curators')}</h2>
              {summary.curators.length ? (
                <ul className="plan-curators">
                  {summary.curators.map((c) => (
                    <li key={c.id}>{t('plan.stats.curatorLine', c)}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted">{t('plan.stats.noCurators')}</p>
              )}
            </section>
          </div>

          {ready.rows.length === 0 ? (
            <section className="card">
              <EmptyState icon="pin" title={t('plan.empty')} text={t('plan.emptyText')} />
            </section>
          ) : (
            byCity(ready.rows).map((city) => (
              <CitySection
                key={city.id}
                name={city.name}
                rows={city.rows}
                curators={ready.curators.filter((c) => c.city_id === city.id)}
                current={current}
                editable={canEdit && busy === null}
                phone={phone}
                onChoose={choose}
                onRequirements={(row) => open({ kind: 'requirements', row })}
                onRevert={(row) => {
                  setNotice(null)
                  setChoices((prev) => new Map(prev).set(row.location_id, sentChoice(row)))
                  // Кнопка исчезает, флажок заблокирован: фокус — на ячейку с адресом.
                  requestAnimationFrame(() =>
                    document.getElementById(`plan-row-${row.location_id}`)?.focus(),
                  )
                }}
              />
            ))
          )}
        </div>
      )}

      {dialog?.kind === 'requirements' && (
        <RequirementsDialog
          row={dialog.row}
          choice={current(dialog.row)}
          onClose={close}
          onApply={(requirements) => {
            choose(dialog.row, { requirements })
            close()
          }}
        />
      )}
      {dialog?.kind === 'deadline' && period && (
        <DeadlineDialog
          period={period}
          onClose={close}
          onSaved={(next) => {
            queryClient.setQueryData<PlanPeriod[]>(queryKeys.plan.periods(), (prev) =>
              prev?.map((p) => (p.id === next.id ? next : p)),
            )
            close()
          }}
        />
      )}
      <Dialog
        open={dialog?.kind === 'send'}
        onClose={close}
        title={t('plan.sendTitle')}
        description={t('plan.sendText')}
        actions={
          <>
            <Button variant="light" onClick={close}>
              {t('plan.cancel')}
            </Button>
            <Button onClick={() => void confirmSend()}>{t('plan.sendConfirm')}</Button>
          </>
        }
      />
      <Dialog
        open={dialog?.kind === 'problems'}
        onClose={close}
        title={t('plan.problemsTitle')}
        description={t('plan.problemsText')}
        actions={<Button onClick={close}>{t('plan.problemsClose')}</Button>}
      >
        {dialog?.kind === 'problems' && (
          <ul className="plan-problems">
            {dialog.list.map(({ row, problem }) => (
              <li key={`${row.location_id}-${problem}`}>
                {t('plan.problemLine', {
                  name: `${row.brand_name}, ${row.address}`,
                  problem: t(`plan.problem.${problem}`),
                })}
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      <Dialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title={t('plan.leaveTitle')}
        description={t('plan.leave')}
        actions={
          <>
            <Button variant="light" onClick={() => blocker.reset?.()}>
              {t('plan.stay')}
            </Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>
              {t('plan.leaveConfirm')}
            </Button>
          </>
        }
      />
    </>
  )
}

/** План без данных: выбор периода, четыре показателя и таблица города. */
function PlanSkeleton({ phone, deadlineEdit }: { phone: boolean; deadlineEdit: boolean }) {
  const { t } = useTranslation()
  const rows = ['45%', '35%', '40%']
  return (
    <SkeletonRegion className="stack-section">
      <div className="plan-bar">
        <fieldset className="segmented">
          <legend>{t('plan.periodLabel')}</legend>
          <div className="segmented-options">
            <Skeleton
              shape="block"
              width={phone ? 220 : 440}
              height={36}
              style={{ borderRadius: 16 }}
            />
          </div>
        </fieldset>
        <p className="muted">
          <Skeleton width={220} />
        </p>
      </div>
      {phone && <p className="inset muted">{t('plan.readOnly')}</p>}
      <div className="plan-stats">
        {(['included', 'deadline', 'compensation', 'curators'] as const).map((key) => (
          <section key={key} className="card stack-tight">
            <h2 className="muted plan-stat-label">{t(`plan.stats.${key}`)}</h2>
            {key === 'curators' ? (
              <p className="plan-curators">
                <Skeleton width="70%" />
              </p>
            ) : (
              <p className="metric">
                <Skeleton width={key === 'compensation' ? 140 : 80} />
              </p>
            )}
            {key === 'deadline' && deadlineEdit && (
              <p className="plan-stat-action">
                <Skeleton width={110} />
              </p>
            )}
          </section>
        ))}
      </div>
      <section className="card stack-tight">
        <div className="catalog-card-head">
          <h2>
            <Skeleton width={110} />
          </h2>
          <Skeleton shape="box" className="badge" width={90} />
        </div>
        {phone ? (
          <ul className="catalog-cards">
            {rows.map((width, index) => (
              <li key={index}>
                <div className="catalog-card-head">
                  <strong>
                    <Skeleton width={150} />
                  </strong>
                  <Skeleton shape="box" className="badge" width={70} />
                </div>
                <p className="muted">
                  <Skeleton width="60%" />
                </p>
                <p className="muted">
                  <Skeleton width="85%" />
                </p>
                <p className="muted">
                  <Skeleton width={width} />
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="table plan-table">
              <thead>
                <tr>
                  <th scope="col">{t('plan.col.included')}</th>
                  <th scope="col">{t('plan.col.location')}</th>
                  <th scope="col">{t('plan.col.brand')}</th>
                  <th scope="col">{t('plan.col.curator')}</th>
                  <th scope="col">{t('plan.col.lastVisit')}</th>
                  <th scope="col" className="num">
                    {t('plan.col.score')}
                  </th>
                  <th scope="col">{t('plan.col.requirements')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((width, index) => (
                  <tr key={index}>
                    <td>
                      <Skeleton shape="block" width={20} height={20} style={{ borderRadius: 4 }} />
                    </td>
                    <th scope="row">
                      <Skeleton width={110} />
                    </th>
                    <td>
                      <Skeleton width={60} />
                    </td>
                    <td>
                      <Skeleton shape="box" className="input plan-select" />
                    </td>
                    <td className="nowrap">
                      <Skeleton width={120} />
                    </td>
                    <td className="num">
                      <Skeleton width={30} />
                    </td>
                    <td>
                      <Skeleton width={width} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </SkeletonRegion>
  )
}

function CitySection({
  name,
  rows,
  curators,
  current,
  editable,
  phone,
  onChoose,
  onRequirements,
  onRevert,
}: {
  name: string
  rows: PlanRow[]
  curators: PlanCurator[]
  current: (row: PlanRow) => PlanChoice
  editable: boolean
  phone: boolean
  onChoose: (row: PlanRow, patch: Partial<PlanChoice>) => void
  onRequirements: (row: PlanRow) => void
  onRevert: (row: PlanRow) => void
}) {
  const { t } = useTranslation()
  const included = rows.filter((row) => current(row).included).length
  const headingId = `plan-city-${rows[0]?.city_id}`
  const names = new Map(curators.map((c) => [c.id, c.full_name]))
  const requirementsText = (row: PlanRow, choice: PlanChoice) => {
    const value = effective(row, choice)
    if (!value.included) return t(row.location_active ? 'plan.excluded' : 'plan.paused')
    if (value.fromTemplate) return t('plan.fromTemplate')
    return value.requirements.length
      ? value.requirements.join(t('plan.requirementsJoin'))
      : t('plan.noRequirements')
  }
  const visit = (row: PlanRow) =>
    row.last_visit_at ? formatDate(row.last_visit_at) : t('plan.noVisit')
  const score = (row: PlanRow) => {
    const value = lastScore(row)
    return value === null ? t('plan.noScore') : `${value}%`
  }

  return (
    <section className="card stack-tight" aria-labelledby={headingId}>
      <div className="catalog-card-head">
        <h2 id={headingId}>{name}</h2>
        <Badge tone="soft">{t('plan.cityCount', { included, total: rows.length })}</Badge>
      </div>
      {phone ? (
        <ul className="catalog-cards" aria-label={name}>
          {rows.map((row) => {
            const choice = current(row)
            const value = effective(row, choice)
            return (
              <li key={row.location_id}>
                <div className="catalog-card-head">
                  <strong>{`${row.brand_name}, ${row.address}`}</strong>
                  <Badge tone={value.included ? 'soft' : 'sand'}>
                    {t(value.included ? 'plan.col.included' : 'plan.excluded')}
                  </Badge>
                </div>
                <p className="muted">
                  {`${t('plan.col.curator')}: ${(value.curatorId && names.get(value.curatorId)) || t('plan.noCurator')}`}
                </p>
                <p className="muted">
                  {`${t('plan.col.lastVisit')}: ${visit(row)} · ${t('plan.col.score')}: ${score(row)}`}
                </p>
                <p className="muted">{requirementsText(row, choice)}</p>
                <Problems
                  row={row}
                  choice={choice}
                  curators={curators}
                  onRevert={editable ? () => onRevert(row) : undefined}
                />
              </li>
            )
          })}
        </ul>
      ) : (
        <TableWrap label={t('plan.tableLabel', { city: name })}>
          <table className="table plan-table">
            <caption className="visually-hidden">{name}</caption>
            <thead>
              <tr>
                <th scope="col">{t('plan.col.included')}</th>
                <th scope="col">{t('plan.col.location')}</th>
                <th scope="col">{t('plan.col.brand')}</th>
                <th scope="col">{t('plan.col.curator')}</th>
                <th scope="col">{t('plan.col.lastVisit')}</th>
                <th scope="col" className="num">
                  {t('plan.col.score')}
                </th>
                <th scope="col">{t('plan.col.requirements')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const choice = current(row)
                const value = effective(row, choice)
                const locked = locks(row)
                const label = `${row.brand_name}, ${row.address}`
                const lockNote = locked.requirements
                  ? t('plan.locked.started')
                  : locked.curator
                    ? t('plan.locked.assigned')
                    : row.cancelled && !value.included
                      ? t('plan.locked.cancelled')
                      : undefined
                return (
                  <tr key={row.location_id} className={value.included ? undefined : 'plan-off'}>
                    <td>
                      <input
                        id={`plan-include-${row.location_id}`}
                        type="checkbox"
                        className="plan-check"
                        checked={choice.included}
                        disabled={!editable || locked.inclusion}
                        aria-label={t('plan.includeLabel', { name: label })}
                        title={locked.inclusion ? lockNote : undefined}
                        onChange={(e) => onChoose(row, { included: e.target.checked })}
                      />
                    </td>
                    <th scope="row" id={`plan-row-${row.location_id}`} tabIndex={-1}>
                      <span className="plan-address">{row.address}</span>
                      {!row.location_active && (
                        <span className="field-hint">{t('plan.paused')}</span>
                      )}
                      {lockNote && <span className="field-hint">{lockNote}</span>}
                      <Problems
                        row={row}
                        choice={choice}
                        curators={curators}
                        onRevert={editable ? () => onRevert(row) : undefined}
                      />
                    </th>
                    <td>{row.brand_name}</td>
                    <td>
                      <select
                        className="input select plan-select"
                        value={value.curatorId ?? ''}
                        disabled={!editable || locked.curator || !value.included}
                        aria-label={t('plan.curatorLabel', { name: label })}
                        onChange={(e) =>
                          onChoose(row, {
                            curatorId:
                              e.target.value === row.location_curator_id
                                ? null
                                : e.target.value || null,
                          })
                        }
                      >
                        {!value.curatorId && <option value="">{t('plan.chooseCurator')}</option>}
                        {curators.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.id === row.location_curator_id
                              ? t('plan.defaultCurator', { name: c.full_name })
                              : c.full_name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="nowrap">{visit(row)}</td>
                    <td className="num">{score(row)}</td>
                    <td>
                      {editable && value.included && !locked.requirements ? (
                        <button
                          type="button"
                          className="text-link plan-requirements"
                          onClick={() => onRequirements(row)}
                        >
                          {requirementsText(row, choice)}
                          <span className="visually-hidden">
                            {t('plan.requirementsLabel', { name: label })}
                          </span>
                        </button>
                      ) : (
                        <span className="muted">{requirementsText(row, choice)}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  )
}

function Problems({
  row,
  choice,
  curators,
  onRevert,
}: {
  row: PlanRow
  choice: PlanChoice
  curators: PlanCurator[]
  onRevert?: () => void
}) {
  const { t } = useTranslation()
  const problems = problemsOf(row, choice, curators)
  if (!problems.length) return null
  return (
    <span className="plan-problem">
      {problems.map((p) => (
        <Badge key={p} tone="danger">
          {t(`plan.problem.${p}`)}
        </Badge>
      ))}
      {onRevert && problems.includes('assignment_started') && (
        <button type="button" className="text-link" onClick={onRevert}>
          {t('plan.revert')}
          <span className="visually-hidden">{`: ${row.brand_name}, ${row.address}`}</span>
        </button>
      )}
    </span>
  )
}

/** Таблица шире экрана прокручивается вбок: область доступна с клавиатуры и подписана. */
function TableWrap({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  )
}

function RequirementsDialog({
  row,
  choice,
  onClose,
  onApply,
}: {
  row: PlanRow
  choice: PlanChoice
  onClose: () => void
  onApply: (requirements: string[] | null) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(effective(row, choice).requirements.join('\n'))
  const apply = () => {
    const list = parseRequirements(text)
    const same = (a: string[], b: string[]) =>
      a.length === b.length && a.every((x, i) => x === b[i])
    // Не меняли — оставляем как было (у отправленного задания так сохраняются добавки
    // куратора). Новая локация с шаблоном — «по умолчанию». Иначе — явный список: у
    // отправленного задания и шаблон записывается явно, иначе он не дойдёт до куратора.
    if (same(list, effective(row, choice).requirements)) return onApply(choice.requirements)
    onApply(!row.assignment_id && same(list, row.template) ? null : list)
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('plan.requirementsTitle')}
      description={`${row.brand_name}, ${row.address}`}
      actions={
        <>
          <Button variant="light" onClick={onClose}>
            {t('plan.cancel')}
          </Button>
          <Button onClick={apply}>{t('plan.apply')}</Button>
        </>
      }
    >
      <TextAreaField
        label={t('plan.requirementsField')}
        hint={
          row.template.length
            ? t('plan.requirementsHint', { list: row.template.join(t('plan.requirementsJoin')) })
            : t('plan.requirementsHintEmpty')
        }
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoFocus
      />
      <div>
        <Button size="sm" variant="secondary" onClick={() => setText(row.template.join('\n'))}>
          {t('plan.useTemplate')}
        </Button>
      </div>
    </Dialog>
  )
}

function DeadlineDialog({
  period,
  onClose,
  onSaved,
}: {
  period: PlanPeriod
  onClose: () => void
  onSaved: (period: PlanPeriod) => void
}) {
  const { t } = useTranslation()
  const [day, setDay] = useState(deadlineDay(period.deadline))
  const [error, setError] = useState<PlanError | null>(null)
  const [saving, setSaving] = useState(false)
  async function submit() {
    if (!day || day < period.starts_on) return setError('deadline_early')
    setSaving(true)
    const result = await setDeadline(period.id, day)
    setSaving(false)
    if (result.error) return setError(result.error)
    onSaved(result.data)
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('plan.deadlineTitle')}
      actions={
        <>
          <Button variant="light" onClick={onClose}>
            {t('plan.cancel')}
          </Button>
          <Button loading={saving} onClick={() => void submit()}>
            {t('plan.deadlineSave')}
          </Button>
        </>
      }
    >
      <TextField
        type="date"
        label={t('plan.deadlineField')}
        hint={t('plan.deadlineHint')}
        error={error ? t(`plan.errors.${error}`) : undefined}
        min={period.starts_on}
        value={day}
        onChange={(e) => {
          setDay(e.target.value)
          setError(null)
        }}
        autoFocus
      />
    </Dialog>
  )
}
