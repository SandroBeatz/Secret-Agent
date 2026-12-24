import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useBlocker } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { TextAreaField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Segmented } from '../../components/Segmented'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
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
  const [which, setWhich] = useState<Which | null>(null)
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  // Правки на экране поверх сохранённого: ключ — локация.
  const [choices, setChoices] = useState<Map<string, PlanChoice>>(new Map())
  const [busy, setBusy] = useState<'save' | 'send' | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [dialog, setDialog] = useState<Open | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  const reload = useCallback(async (next: Which | null) => {
    const periods = await loadPeriods()
    if (periods.error) return setLoad({ state: 'error', error: periods.error })
    // По умолчанию — текущий период, пока его план не отправлен; потом следующий.
    const chosen = next ?? (periods.data[0]?.plan_sent_at && periods.data[1] ? 'next' : 'current')
    const period = periods.data[chosen === 'next' ? 1 : 0]
    if (!period) return setLoad({ state: 'error', error: 'not_found' })
    const plan = await loadPlan(period.id)
    if (plan.error) return setLoad({ state: 'error', error: plan.error })
    setWhich(chosen)
    setChoices(new Map())
    setLoad({ state: 'ready', periods: periods.data, ...plan.data })
  }, [])

  useEffect(() => {
    // Загрузка при открытии экрана: состояние меняется после ответа базы.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload(null)
  }, [reload])

  const ready = load.state === 'ready' ? load : null
  const period = ready && which ? ready.periods[which === 'next' ? 1 : 0] : undefined

  const current = useCallback(
    (row: PlanRow) => choices.get(row.location_id) ?? savedChoice(row),
    [choices],
  )
  const dirty = useMemo(
    () =>
      ready?.rows.some((row) => {
        const choice = choices.get(row.location_id)
        return choice !== undefined && !sameChoice(choice, savedChoice(row))
      }) ?? false,
    [ready, choices],
  )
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
      await reload(which)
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
      await reload(which)
      setNotice({ tone: 'error', text: t(`plan.errors.${result.error}`) })
    } else {
      await reload(which)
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
    await reload(next)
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
            {period
              ? t('plan.title', { period: formatPeriod(period.starts_on, period.ends_on) })
              : t('nav.plan')}
          </h1>
        </div>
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

      {load.state === 'loading' && <LoadingState />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(`plan.errors.${load.error === 'network' ? 'network' : 'load'}`)}
            onRetry={() => {
              setLoad({ state: 'loading' })
              void reload(which)
            }}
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
            setLoad((prev) =>
              prev.state === 'ready'
                ? {
                    ...prev,
                    periods: prev.periods.map((p) => (p.id === next.id ? next : p)),
                  }
                : prev,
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
