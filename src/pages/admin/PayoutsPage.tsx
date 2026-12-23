import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, type BadgeTone } from '../../components/Badge'
import { Button } from '../../components/Button'
import { CheckField, SelectField } from '../../components/Field'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { loadBoardPeriods, type BoardPeriod } from '../../lib/board'
import {
  bishkekDay,
  formatDayShort,
  formatMoney,
  formatNumber,
  formatPeriod,
} from '../../lib/format'
import {
  loadRegister,
  markPayouts,
  overLimitOf,
  registerCsv,
  registerTotals,
  type PayoutRow,
  type PayoutsError,
  type PayoutStatus,
} from '../../lib/payouts'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: PayoutsError | 'server' }
  | { state: 'ready'; periods: BoardPeriod[]; rows: PayoutRow[] }

type Filter = 'all' | PayoutStatus

const FILTERS: Filter[] = ['all', 'pending', 'sent', 'received']

const TONES: Record<PayoutStatus, BadgeTone> = { pending: 'new', sent: 'sand', received: 'soft' }

/** Реестр выплат за период (#26): суммы, отметки «Отправлено», выгрузка в Excel. */
export function PayoutsPage() {
  const { t } = useTranslation()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [periodId, setPeriodId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)
  const latest = useRef(0)

  const reload = useCallback(async (wanted: string | null) => {
    const call = ++latest.current
    const periods = await loadBoardPeriods()
    if (call !== latest.current) return
    if (periods.error)
      return setLoad({
        state: 'error',
        error:
          periods.error === 'forbidden'
            ? 'forbidden'
            : periods.error === 'network'
              ? 'network'
              : 'server',
      })
    const period = periods.data.find((p) => p.id === wanted) ?? periods.data[0]
    if (!period) return setLoad({ state: 'ready', periods: [], rows: [] })
    const rows = await loadRegister(period.id)
    if (call !== latest.current) return
    if (rows.error) return setLoad({ state: 'error', error: rows.error })
    setPeriodId(period.id)
    setLoad({ state: 'ready', periods: periods.data, rows: rows.data })
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload(null)
  }, [reload])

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
    await reload(periodId)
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
    URL.revokeObjectURL(link.href)
  }

  return (
    <>
      <title>{`${t('nav.payouts')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">
            {period ? formatPeriod(period.starts_on, period.ends_on) : t('payouts.eyebrow')}
          </p>
          <h1>{t('nav.payouts')}</h1>
        </div>
        {load.state === 'ready' && load.periods.length > 0 && (
          <div className="payouts-tools">
            <SelectField
              label={t('payouts.period')}
              value={periodId ?? ''}
              onChange={(event) => {
                setSelected(new Set())
                setNotice(null)
                setLoad({ state: 'loading' })
                void reload(event.target.value)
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

      {load.state === 'loading' && <LoadingState />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(load.error === 'network' ? 'payouts.errors.network' : 'payouts.errors.load')}
            onRetry={() => void reload(periodId)}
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

          {notice && (
            <p
              className={`auth-notice ${notice.tone === 'error' ? 'auth-notice-error' : 'auth-notice-info'}`}
              role={notice.tone === 'error' ? 'alert' : 'status'}
            >
              {notice.text}
            </p>
          )}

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
              {picked.length > 0 && (
                <div className="payouts-selection" role="status">
                  <span>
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
              {shown.length === 0 ? (
                <EmptyState
                  icon="card"
                  title={t(rows.length === 0 ? 'payouts.empty' : 'payouts.emptyFilter')}
                  text={t(rows.length === 0 ? 'payouts.emptyText' : 'payouts.emptyFilterText')}
                />
              ) : (
                <div
                  className="table-wrap"
                  role="region"
                  aria-label={t('payouts.title')}
                  tabIndex={0}
                >
                  <table className="table payouts-table">
                    <caption className="visually-hidden">{t('payouts.title')}</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="payouts-check">
                          {pendingShown.length > 0 && (
                            <CheckField
                              className="payouts-check-all"
                              label={t('payouts.selectAll')}
                              checked={pendingShown.every((r) => selected.has(r.id))}
                              onChange={(event) =>
                                setSelected(
                                  event.target.checked
                                    ? new Set(pendingShown.map((r) => r.id))
                                    : new Set(),
                                )
                              }
                            />
                          )}
                        </th>
                        <th scope="col">{t('payouts.col.agent')}</th>
                        <th scope="col" className="wide-only">
                          {t('payouts.col.location')}
                        </th>
                        <th scope="col" className="wide-only">
                          {t('payouts.col.visit')}
                        </th>
                        <th scope="col" className="num wide-only">
                          {t('payouts.col.receipt')}
                        </th>
                        <th scope="col" className="num">
                          {t('payouts.col.amount')}
                        </th>
                        <th scope="col">{t('payouts.col.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => (
                        <tr key={r.id}>
                          <td className="payouts-check">
                            {r.status === 'pending' && (
                              <CheckField
                                label={t('payouts.select', { name: r.agent_name ?? '—' })}
                                className="payouts-check-one"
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
                            )}
                          </td>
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
                              {r.status === 'pending' && (
                                <Button
                                  size="sm"
                                  variant="light"
                                  disabled={busy}
                                  onClick={() => void mark([r.id], 'send')}
                                >
                                  {t('payouts.markOne')}
                                </Button>
                              )}
                              {r.status === 'sent' && (
                                <Button
                                  size="sm"
                                  variant="light"
                                  disabled={busy}
                                  onClick={() => void mark([r.id], 'unsend')}
                                >
                                  {t('payouts.unmark')}
                                </Button>
                              )}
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
            </Tabs>
            <p className="muted">{t('payouts.note')}</p>
          </section>
        </>
      )}
    </>
  )
}
