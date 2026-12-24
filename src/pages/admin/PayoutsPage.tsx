import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { Badge, type BadgeTone } from '../../components/Badge'
import { Button } from '../../components/Button'
import { CheckField, SelectField } from '../../components/Field'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { usePhone } from '../../lib/media'
import {
  bishkekDay,
  formatDayShort,
  formatMoney,
  formatNumber,
  formatPeriod,
} from '../../lib/format'
import {
  defaultPeriod,
  loadPayoutPeriods,
  loadRegister,
  markPayouts,
  overLimitOf,
  registerCsv,
  registerTotals,
  type PayoutPeriod,
  type PayoutRow,
  type PayoutsError,
  type PayoutStatus,
} from '../../lib/payouts'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: PayoutsError }
  | { state: 'ready'; periods: PayoutPeriod[]; rows: PayoutRow[] }

/** Периоды, затем реестр выбранного. Нет периодов — пустой реестр. */
function payoutsView(
  periods: UseQueryResult<PayoutPeriod[], LoadError<PayoutsError>>,
  register: UseQueryResult<PayoutRow[], LoadError<PayoutsError>>,
): Load {
  const p = viewOf(periods)
  if (p.state !== 'ready') return p
  if (!register.isEnabled) return { state: 'ready', periods: [], rows: [] }
  const r = viewOf(register)
  if (r.state !== 'ready') return r
  return { state: 'ready', periods: p.data, rows: r.data }
}

type Filter = 'all' | PayoutStatus

const FILTERS: Filter[] = ['all', 'pending', 'sent', 'received']

const TONES: Record<PayoutStatus, BadgeTone> = { pending: 'new', sent: 'sand', received: 'soft' }

/** Реестр выплат за период (#26): суммы, отметки «Отправлено», выгрузка в Excel. */
export function PayoutsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  // Выбранный период; null — период по умолчанию.
  const [wanted, setWanted] = useState<string | null>(null)
  const periodsQuery = useQuery<PayoutPeriod[], LoadError<PayoutsError>>({
    queryKey: queryKeys.payouts.periods(),
    queryFn: () => unwrap(loadPayoutPeriods()),
  })
  const periods = periodsQuery.data
  const current = periods
    ? (periods.find((p) => p.id === wanted) ?? defaultPeriod(periods))
    : undefined
  const periodId = current?.id ?? null
  const registerQuery = useQuery<PayoutRow[], LoadError<PayoutsError>>({
    queryKey: queryKeys.payouts.register(periodId ?? ''),
    queryFn: () => unwrap(loadRegister(periodId!)),
    enabled: periodId !== null,
  })
  const load = payoutsView(periodsQuery, registerQuery)
  // Вкладка статуса в адресе: обновление страницы её не сбрасывает.
  const [searchParams, setSearchParams] = useSearchParams()
  const status = searchParams.get('status') as Filter | null
  const filter: Filter = status && FILTERS.includes(status) ? status : 'all'
  const setFilter = (f: Filter) =>
    setSearchParams(f === 'all' ? {} : { status: f }, { replace: true })
  const phone = usePhone()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)

  async function mark(ids: string[], action: 'send' | 'unsend') {
    setBusy(true)
    setNotice(null)
    const result = await markPayouts(ids, action)
    setBusy(false)
    if (result.error)
      return setNotice({
        tone: 'error',
        text: t(result.error === 'network' ? 'payouts.errors.network' : 'payouts.errors.save'),
      })
    setSelected(new Set())
    // Обновляется период, выбранный на момент ответа: выбор могли сменить, пока шла отметка.
    await queryClient.invalidateQueries({ queryKey: queryKeys.payouts.all })
    setNotice({
      tone: 'info',
      text: t(action === 'send' ? 'payouts.sentDone' : 'payouts.unsentDone', {
        count: result.data,
      }),
    })
  }

  const rows = load.state === 'ready' ? load.rows : []
  const period = load.state === 'ready' ? load.periods.find((p) => p.id === periodId) : undefined
  const totals = registerTotals(rows)
  const shown = filter === 'all' ? rows : rows.filter((r) => r.status === filter)
  const pendingShown = shown.filter((r) => r.status === 'pending')
  const picked = rows.filter((r) => selected.has(r.id))
  const count = (f: Filter) =>
    f === 'all' ? rows.length : rows.filter((r) => r.status === f).length

  const selectAll = (
    <CheckField
      label={t('payouts.selectAll')}
      checked={pendingShown.length > 0 && pendingShown.every((r) => selected.has(r.id))}
      onChange={(event) =>
        setSelected(event.target.checked ? new Set(pendingShown.map((r) => r.id)) : new Set())
      }
    />
  )

  /** Флажок выплаты к отправке (только «К выплате»). */
  const pick = (r: PayoutRow) =>
    r.status === 'pending' ? (
      <CheckField
        label={t('payouts.select', { name: r.agent_name ?? '—' })}
        checked={selected.has(r.id)}
        onChange={(event) =>
          setSelected((prev) => {
            const next = new Set(prev)
            if (event.target.checked) next.add(r.id)
            else next.delete(r.id)
            return next
          })
        }
      />
    ) : null

  /** Действие в строке: отметить отправленной или снять ошибочную отметку. */
  const action = (r: PayoutRow) =>
    r.status === 'pending' || r.status === 'sent' ? (
      <Button
        size={phone ? 'md' : 'sm'}
        variant="secondary"
        disabled={busy}
        onClick={() => void mark([r.id], r.status === 'pending' ? 'send' : 'unsend')}
      >
        {t(r.status === 'pending' ? 'payouts.markOne' : 'payouts.unmark')}
      </Button>
    ) : null

  function exportCsv() {
    const csv = registerCsv(
      shown,
      [
        t('payouts.col.agent'),
        t('payouts.col.location'),
        t('payouts.col.visit'),
        t('payouts.col.receipt'),
        t('payouts.col.amount'),
        t('payouts.col.over'),
        t('payouts.col.status'),
      ],
      (r) => [
        r.agent_name ?? '',
        `${r.brand_name} · ${r.address}`,
        r.visit_at ? bishkekDay(r.visit_at) : '',
        r.receipt_amount ?? '',
        r.amount,
        overLimitOf(r),
        t(`payouts.status.${r.status}`),
      ],
    )
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    link.download = `payouts-${period?.starts_on ?? 'period'}.csv`
    link.click()
    // Сразу освобождать ссылку нельзя: часть браузеров начинает скачивание позже.
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  return (
    <>
      <title>{`${t('nav.payouts')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">
            {period ? (
              formatPeriod(period.starts_on, period.ends_on)
            ) : load.state === 'loading' ? (
              <Skeleton width={120} />
            ) : (
              t('payouts.eyebrow')
            )}
          </p>
          <h1>{t('nav.payouts')}</h1>
        </div>
        {load.state === 'loading' && (
          <div className="payouts-tools" aria-hidden="true">
            <div className="field">
              <label>{t('payouts.period')}</label>
              <Skeleton shape="box" className="input" width={150} />
            </div>
            <Skeleton shape="box" className="btn btn-md" width={150} />
          </div>
        )}
        {load.state === 'ready' && load.periods.length > 0 && (
          <div className="payouts-tools">
            <SelectField
              label={t('payouts.period')}
              value={periodId ?? ''}
              disabled={busy}
              onChange={(event) => {
                setSelected(new Set())
                setNotice(null)
                setWanted(event.target.value)
              }}
            >
              {load.periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {formatPeriod(p.starts_on, p.ends_on)}
                </option>
              ))}
            </SelectField>
            <Button variant="secondary" disabled={shown.length === 0} onClick={exportCsv}>
              {t('payouts.export')}
            </Button>
          </div>
        )}
      </header>

      {load.state === 'loading' && <PayoutsSkeleton phone={phone} />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(load.error === 'network' ? 'payouts.errors.network' : 'payouts.errors.load')}
            onRetry={() =>
              void (periodsQuery.isError ? periodsQuery.refetch() : registerQuery.refetch())
            }
          />
        </section>
      )}

      {load.state === 'ready' && (
        <>
          <section className="payouts-cards" aria-label={t('payouts.summary')}>
            <div className="card payouts-card">
              <p className="muted">{t('payouts.cards.pending')}</p>
              <p className="payouts-card-sum">{formatMoney(totals.pending.amount)}</p>
              <p className="muted">
                {t('payouts.cards.pendingCount', { count: totals.pending.count })}
              </p>
            </div>
            <div className="card payouts-card">
              <p className="muted">{t('payouts.cards.sent')}</p>
              <p className="payouts-card-sum">{formatMoney(totals.sent.amount)}</p>
              <p className="muted">
                {t('payouts.cards.unconfirmed', { count: totals.sent.unconfirmed })}
              </p>
            </div>
            <div className="card payouts-card">
              <p className="muted">{t('payouts.cards.over')}</p>
              <p className="payouts-card-sum">{formatMoney(totals.over.amount)}</p>
              <p className="muted">{t('payouts.cards.overCount', { count: totals.over.count })}</p>
            </div>
          </section>

          <section className="card stack-tight">
            <Tabs
              label={t('payouts.filterLabel')}
              items={FILTERS.map((f) => ({
                id: f,
                label: t(`payouts.filter.${f}`, { count: count(f) }),
              }))}
              value={filter}
              onChange={(f) => {
                setFilter(f)
                setSelected(new Set())
              }}
            >
              {shown.length === 0 ? (
                <EmptyState
                  icon="card"
                  title={t(rows.length === 0 ? 'payouts.empty' : 'payouts.emptyFilter')}
                  text={t(rows.length === 0 ? 'payouts.emptyText' : 'payouts.emptyFilterText')}
                />
              ) : phone ? (
                <>
                  {pendingShown.length > 0 && selectAll}
                  <ul className="payouts-list" aria-label={t('payouts.title')}>
                    {shown.map((r) => (
                      <li key={r.id} className="payouts-item">
                        <span className="payouts-check">{pick(r)}</span>
                        <span className="payouts-item-main">
                          <strong>{r.agent_name ?? '—'}</strong>
                          <span className="muted">
                            {r.brand_name} · {r.address}
                          </span>
                        </span>
                        <span className="payouts-item-side">
                          <strong>{formatNumber(r.amount)}</strong>
                          <Badge tone={TONES[r.status]}>{t(`payouts.status.${r.status}`)}</Badge>
                          {action(r)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div
                  className="table-wrap"
                  role="region"
                  aria-label={t('payouts.title')}
                  tabIndex={0}
                >
                  <table className="table table-fixed payouts-table">
                    <caption className="visually-hidden">{t('payouts.title')}</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="payouts-check col-check">
                          {pendingShown.length > 0 && selectAll}
                        </th>
                        <th scope="col">{t('payouts.col.agent')}</th>
                        <th scope="col" className="wide-only">
                          {t('payouts.col.location')}
                        </th>
                        <th scope="col" className="wide-only col-md">
                          {t('payouts.col.visit')}
                        </th>
                        <th scope="col" className="num wide-only col-md">
                          {t('payouts.col.receipt')}
                        </th>
                        <th scope="col" className="num col-num">
                          {t('payouts.col.amount')}
                        </th>
                        <th scope="col" className="col-xwide">
                          {t('payouts.col.status')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => (
                        <tr key={r.id}>
                          <td className="payouts-check">{pick(r)}</td>
                          <th scope="row">
                            {r.agent_name ?? '—'}
                            <span className="muted payouts-row-sub">
                              {r.brand_name} · {r.address}
                            </span>
                          </th>
                          <td className="wide-only">
                            {r.brand_name} · {r.address}
                          </td>
                          <td className="wide-only">
                            {r.visit_at ? formatDayShort(bishkekDay(r.visit_at)) : '—'}
                          </td>
                          <td className="num wide-only">
                            {r.receipt_amount === null ? '—' : formatNumber(r.receipt_amount)}
                            {overLimitOf(r) > 0 && (
                              <span className="muted payouts-over">
                                {t('payouts.overShort', { sum: formatNumber(overLimitOf(r)) })}
                              </span>
                            )}
                          </td>
                          <td className="num">{formatNumber(r.amount)}</td>
                          <td>
                            <span className="payouts-status">
                              <Badge tone={TONES[r.status]}>
                                {t(`payouts.status.${r.status}`)}
                              </Badge>
                              {action(r)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td />
                        <th scope="row">{t('payouts.total')}</th>
                        <td className="wide-only" />
                        <td className="wide-only" />
                        <td className="num wide-only">
                          {formatNumber(shown.reduce((s, r) => s + (r.receipt_amount ?? 0), 0))}
                        </td>
                        <td className="num">
                          {formatNumber(shown.reduce((s, r) => s + r.amount, 0))}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
              {/* Полоса выбора и итог отметки прилипают к низу экрана: не надо листать наверх. */}
              {(picked.length > 0 || notice) && (
                <div className="payouts-dock">
                  {notice && (
                    <p
                      className={`auth-notice ${notice.tone === 'error' ? 'auth-notice-error' : 'auth-notice-info'}`}
                      role={notice.tone === 'error' ? 'alert' : 'status'}
                    >
                      {notice.text}
                    </p>
                  )}
                  {picked.length > 0 && (
                    <div className="payouts-selection">
                      <span role="status">
                        {t('payouts.selected', {
                          count: picked.length,
                          sum: formatMoney(picked.reduce((s, r) => s + r.amount, 0)),
                        })}
                      </span>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void mark(
                            picked.map((r) => r.id),
                            'send',
                          )
                        }
                      >
                        {t('payouts.markSent')}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </Tabs>
          </section>
          <p className="muted">{t('payouts.note')}</p>
        </>
      )}
    </>
  )
}

/** Выплаты без данных: три итога, вкладки и реестр (на телефоне — список). */
function PayoutsSkeleton({ phone }: { phone: boolean }) {
  const { t } = useTranslation()
  const rows = ['60%', '45%', '55%']
  return (
    <SkeletonRegion>
      <section className="payouts-cards">
        {(['pending', 'sent', 'over'] as const).map((key) => (
          <div key={key} className="card payouts-card">
            <p className="muted">{t(`payouts.cards.${key}`)}</p>
            <p className="payouts-card-sum">
              <Skeleton width={120} />
            </p>
            <p className="muted">
              <Skeleton width={150} />
            </p>
          </div>
        ))}
      </section>
      <section className="card stack-tight">
        <div className="tabs">
          {FILTERS.map((f) => (
            <Skeleton key={f} shape="box" className="tab" width={110} />
          ))}
        </div>
        <div className="tab-panel">
          {phone ? (
            <>
              <span className="check">
                <Skeleton shape="block" width={22} height={22} style={{ borderRadius: 4 }} />
                <Skeleton width={150} />
              </span>
              <ul className="payouts-list">
                {rows.map((width, index) => (
                  <li key={index} className="payouts-item">
                    <span className="payouts-check">
                      <span className="check">
                        <Skeleton
                          shape="block"
                          width={22}
                          height={22}
                          style={{ borderRadius: 4 }}
                        />
                      </span>
                    </span>
                    <span className="payouts-item-main">
                      <strong>
                        <Skeleton width={100} />
                      </strong>
                      <span className="muted">
                        <Skeleton width={width} />
                      </span>
                    </span>
                    <span className="payouts-item-side">
                      <strong>
                        <Skeleton width={50} />
                      </strong>
                      <Skeleton shape="box" className="badge" width={80} />
                      <Skeleton shape="box" className="btn btn-sm" width={100} />
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="table-wrap">
              <table className="table table-fixed payouts-table">
                <thead>
                  <tr>
                    <th scope="col" className="payouts-check col-check">
                      <span className="check">
                        <Skeleton
                          shape="block"
                          width={22}
                          height={22}
                          style={{ borderRadius: 4 }}
                        />
                      </span>
                    </th>
                    <th scope="col">{t('payouts.col.agent')}</th>
                    <th scope="col" className="wide-only">
                      {t('payouts.col.location')}
                    </th>
                    <th scope="col" className="wide-only col-md">
                      {t('payouts.col.visit')}
                    </th>
                    <th scope="col" className="num wide-only col-md">
                      {t('payouts.col.receipt')}
                    </th>
                    <th scope="col" className="num col-num">
                      {t('payouts.col.amount')}
                    </th>
                    <th scope="col" className="col-xwide">
                      {t('payouts.col.status')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((width, index) => (
                    <tr key={index}>
                      <td className="payouts-check">
                        <span className="check">
                          <Skeleton
                            shape="block"
                            width={22}
                            height={22}
                            style={{ borderRadius: 4 }}
                          />
                        </span>
                      </td>
                      <th scope="row">
                        <Skeleton width={100} />
                        <span className="muted payouts-row-sub">
                          <Skeleton width={width} />
                        </span>
                      </th>
                      <td className="wide-only">
                        <Skeleton width={width} />
                      </td>
                      <td className="wide-only">
                        <Skeleton width={50} />
                      </td>
                      <td className="num wide-only">
                        <Skeleton width={50} />
                      </td>
                      <td className="num">
                        <Skeleton width={50} />
                      </td>
                      <td>
                        <span className="payouts-status">
                          <Skeleton shape="box" className="badge" width={70} />
                          <Skeleton shape="box" className="btn btn-sm" width={80} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td />
                    <th scope="row">{t('payouts.total')}</th>
                    <td className="wide-only" />
                    <td className="wide-only" />
                    <td className="num wide-only">
                      <Skeleton width={50} />
                    </td>
                    <td className="num">
                      <Skeleton width={50} />
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </section>
      <p className="muted">{t('payouts.note')}</p>
    </SkeletonRegion>
  )
}
