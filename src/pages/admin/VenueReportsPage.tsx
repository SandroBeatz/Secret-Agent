import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { BackLink } from '../../components/BackLink'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { SelectField } from '../../components/Field'
import { Skeleton, SkeletonLines, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { percentTone } from '../../lib/analytics'
import { formatMonth, formatMonthName, formatPercent } from '../../lib/format'
import { usePhone } from '../../lib/media'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import { sendVenueEmail } from '../../lib/venueEmail'
import {
  generateVenueReports,
  loadVenueMonth,
  loadVenueReport,
  loadVenueMonths,
  type VenueError,
  type VenueMonth,
  type VenueRow,
  type VenueState,
} from '../../lib/venueReports'
import { STATE_TONES } from './venueStates'

type Filter = 'all' | VenueState
const FILTERS: Filter[] = ['all', 'waiting', 'draft', 'ready', 'sent']

/** Отчёты заведениям за месяц (#37, макеты VenueReports и MAdminVenue). */
export function VenueReportsPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const monthsQuery = useQuery<VenueMonth[], LoadError<VenueError>>({
    queryKey: queryKeys.venueReports.months(),
    queryFn: () => unwrap(loadVenueMonths()),
  })
  const monthsView = viewOf(monthsQuery)
  const months = monthsView.state === 'ready' ? monthsView.data : null
  const monthsError = monthsView.state === 'error' ? monthsView.error : null
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const [confirmSend, setConfirmSend] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)

  const wanted = params.get('month')
  const month = months ? (months.find((m) => m.month === wanted) ?? months[0])?.month : null

  const monthQuery = useQuery<VenueRow[], LoadError<VenueError>>({
    queryKey: queryKeys.venueReports.month(month ?? ''),
    queryFn: () => unwrap(loadVenueMonth(month!)),
    enabled: !!month,
  })
  const load = viewOf(monthQuery)
  const reload = () => queryClient.invalidateQueries({ queryKey: queryKeys.venueReports.all })

  const failed = monthsError ?? (load.state === 'error' ? load.error : null)
  const rows = load.state === 'ready' ? load.data : []
  const count = (f: Filter) =>
    f === 'all' ? rows.length : rows.filter((r) => r.state === f).length
  const shown = filter === 'all' ? rows : rows.filter((r) => r.state === filter)
  const toGenerate = rows.filter((r) => r.state === 'draft' && !r.report_id).length

  async function generateAll() {
    if (!month || busy) return
    setBusy('all')
    setNotice(null)
    const r = await generateVenueReports(month)
    setBusy(null)
    if (r.error) return setNotice({ error: true, text: t(`venueReports.errors.${r.error}`) })
    setNotice({ error: false, text: t('venueReports.generated', { count: r.data }) })
    void reload()
  }

  const toSend = rows.filter((r) => r.state === 'ready' && r.report_id && r.manager_email)
  // Готовые без email молча не отправятся: показываем их в диалоге.
  const noEmail = rows.filter((r) => r.state === 'ready' && r.report_id && !r.manager_email)

  /** Все готовые по очереди: каждое письмо со своим PDF. Сбой одного не останавливает другие. */
  async function sendAll() {
    setConfirmSend(false)
    if (!month || busy) return
    const list = toSend
    setBusy('send')
    setNotice(null)
    const failed: string[] = []
    for (const [index, row] of list.entries()) {
      setProgress(t('venueEmail.progress', { done: index, total: list.length }))
      const report = await loadVenueReport(row.report_id!)
      const r = report.error ? { error: report.error } : await sendVenueEmail(report.data)
      if (r.error) failed.push(name(row))
    }
    setProgress(null)
    setBusy(null)
    setNotice(
      failed.length === 0
        ? { error: false, text: t('venueEmail.allSent', { count: list.length }) }
        : {
            error: true,
            text: t('venueEmail.someFailed', {
              count: failed.length,
              total: list.length,
              places: failed.join('; '),
            }),
          },
    )
    void reload()
  }

  async function open(row: VenueRow) {
    if (row.report_id) return navigate(`/admin/venue-reports/${row.report_id}`)
    if (!month || busy) return
    setBusy(row.location_id)
    setNotice(null)
    const r = await generateVenueReports(month, row.location_id)
    if (r.error) {
      setBusy(null)
      return setNotice({ error: true, text: t(`venueReports.errors.${r.error}`) })
    }
    // Свежий список месяца — и в кэш: в нём теперь есть отчёт этой локации.
    const next = await queryClient
      .fetchQuery({
        queryKey: queryKeys.venueReports.month(month),
        queryFn: () => unwrap(loadVenueMonth(month)),
        staleTime: 0,
      })
      .catch(() => null)
    setBusy(null)
    const id = next?.find((x) => x.location_id === row.location_id)?.report_id
    if (id) navigate(`/admin/venue-reports/${id}`)
    else setNotice({ error: true, text: t('venueReports.errors.server') })
  }

  function name(row: VenueRow) {
    return `${row.brand_name} · ${row.address}`
  }

  /** Локация: ссылка на отчёт; без отчёта — кнопка «сформировать и открыть». */
  function title(row: VenueRow) {
    if (row.report_id)
      return (
        <Link className="venue-row-link" to={`/admin/venue-reports/${row.report_id}`}>
          {name(row)}
        </Link>
      )
    if (row.visits === 0) return <span>{name(row)}</span>
    return (
      <button
        type="button"
        className="link-button"
        aria-disabled={busy !== null || undefined}
        aria-busy={busy === row.location_id || undefined}
        onClick={() => void open(row)}
      >
        {name(row)}
      </button>
    )
  }

  const score = (row: VenueRow) =>
    row.percent === null ? (
      '—'
    ) : (
      <Badge tone={percentTone(row.percent, false)}>{formatPercent(row.percent)}</Badge>
    )
  const summary = (row: VenueRow) =>
    row.report_id && row.state !== 'waiting'
      ? t(row.reviewed ? 'venueReports.reviewed' : 'venueReports.needsReview')
      : '—'
  const status = (row: VenueRow) => (
    <Badge tone={STATE_TONES[row.state]}>{t(`venueReports.state.${row.state}`)}</Badge>
  )

  return (
    <>
      <title>{`${t('nav.venueReports')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <BackLink to="/admin/more" label={t('nav.toMore')} mobileOnly />
        <div className="page-title">
          <p className="muted">{t('venueReports.eyebrow')}</p>
          <h1>
            {month ? (
              t('venueReports.titleMonth', { month: formatMonthName(month) })
            ) : !months && !failed ? (
              <>
                <span className="visually-hidden">{t('nav.venueReports')}</span>
                {phone ? <SkeletonLines widths={['80%', '45%']} /> : <Skeleton width={380} />}
              </>
            ) : (
              t('nav.venueReports')
            )}
          </h1>
        </div>
        {!months && !failed && (
          <div className="venue-tools" aria-hidden="true">
            <div className="field">
              <label>{t('venueReports.month')}</label>
              <Skeleton shape="box" className="input" width={170} />
            </div>
            <Skeleton shape="box" className="btn btn-md" width={200} />
            <Skeleton shape="box" className="btn btn-md" width={170} />
          </div>
        )}
        {months && months.length > 0 && month && (
          <div className="venue-tools">
            <SelectField
              label={t('venueReports.month')}
              value={month}
              disabled={busy !== null}
              onChange={(event) => {
                setNotice(null)
                setParams({ month: event.target.value }, { replace: true })
              }}
            >
              {months.map((m) => (
                <option key={m.month} value={m.month}>
                  {formatMonth(m.month)}
                </option>
              ))}
            </SelectField>
            <Button
              variant="secondary"
              disabled={toGenerate === 0}
              aria-disabled={busy !== null || undefined}
              aria-busy={busy === 'all' || undefined}
              onClick={() => void generateAll()}
            >
              {t('venueReports.generateAll')}
              {toGenerate > 0 && ` · ${toGenerate}`}
            </Button>
            <Button
              variant="primary"
              disabled={toSend.length === 0}
              aria-disabled={busy !== null || undefined}
              aria-busy={busy === 'send' || undefined}
              onClick={() => busy === null && setConfirmSend(true)}
            >
              {t('venueEmail.sendAll')}
              {toSend.length > 0 && ` · ${toSend.length}`}
            </Button>
          </div>
        )}
      </header>

      {progress && (
        <p className="auth-notice" role="status">
          {progress}
        </p>
      )}
      {notice && (
        <p
          className={`auth-notice${notice.error ? ' auth-notice-error' : ''}`}
          role={notice.error ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      )}

      {failed ? (
        <section className="card">
          <ErrorState
            text={t(
              failed === 'forbidden'
                ? 'venueReports.errors.forbidden'
                : failed === 'network'
                  ? 'ui.errorText'
                  : 'venueReports.errors.server',
            )}
            onRetry={() =>
              monthsError || !month ? void monthsQuery.refetch() : void monthQuery.refetch()
            }
          />
        </section>
      ) : months && months.length === 0 ? (
        <section className="card">
          <EmptyState
            icon="file"
            title={t('venueReports.noMonths')}
            text={t('venueReports.noMonthsText')}
          />
        </section>
      ) : load.state === 'loading' || !months ? (
        <VenueReportsSkeleton phone={phone} />
      ) : (
        <section className="card stack-tight">
          <Tabs
            label={t('venueReports.filter')}
            items={FILTERS.map((f) => ({
              id: f,
              label: `${t(`venueReports.filters.${f}`)} · ${count(f)}`,
            }))}
            value={filter}
            onChange={setFilter}
          >
            {shown.length === 0 ? (
              <EmptyState
                icon="file"
                title={t(rows.length === 0 ? 'venueReports.empty' : 'venueReports.emptyFilter')}
              />
            ) : phone ? (
              <ul className="venue-list" aria-label={t('venueReports.list')}>
                {shown.map((row) => (
                  <li key={row.location_id} className="venue-item">
                    <span className="venue-item-main">
                      <strong>{title(row)}</strong>
                      <span className="muted">
                        {t('venueReports.visitsLine', {
                          visits: row.visits,
                          planned: row.planned,
                          score: formatPercent(row.percent),
                        })}
                      </span>
                    </span>
                    {status(row)}
                  </li>
                ))}
              </ul>
            ) : (
              <div
                className="table-wrap"
                role="region"
                aria-label={t('venueReports.list')}
                tabIndex={0}
              >
                <table className="table table-fixed venue-table">
                  <caption className="visually-hidden">{t('venueReports.list')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('venueReports.col.location')}</th>
                      <th scope="col" className="num col-num">
                        {t('venueReports.col.visits')}
                      </th>
                      <th scope="col" className="col-md">
                        {t('venueReports.col.score')}
                      </th>
                      <th scope="col" className="wide-only">
                        {t('venueReports.col.summary')}
                      </th>
                      <th scope="col" className="wide-only col-wide">
                        {t('venueReports.col.manager')}
                      </th>
                      <th scope="col" className="col-wide">
                        {t('venueReports.col.status')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((row) => (
                      <tr key={row.location_id}>
                        <th scope="row">
                          {title(row)}
                          <span className="muted venue-city">{row.city_name}</span>
                        </th>
                        <td className="num">
                          {t('venueReports.visitsOf', { visits: row.visits, planned: row.planned })}
                        </td>
                        <td>{score(row)}</td>
                        <td className="wide-only">{summary(row)}</td>
                        <td className="wide-only muted venue-email">{row.manager_email ?? '—'}</td>
                        <td>{status(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Tabs>
        </section>
      )}
      {/* Готовые без email не уйдут, даже если кнопка «Отправить» выключена. */}
      {noEmail.length > 0 && (
        <p className="muted venue-note">
          {t('venueEmail.noEmail', {
            count: noEmail.length,
            places: noEmail.map(name).join(', '),
          })}
        </p>
      )}
      <p className="muted venue-note">{t('venueReports.note')}</p>
      <Dialog
        open={confirmSend}
        onClose={() => setConfirmSend(false)}
        title={t('venueEmail.sendAllTitle', { count: toSend.length })}
        description={t('venueEmail.sendAllText')}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmSend(false)}>
              {t('venueReport.cancel')}
            </Button>
            <Button variant="primary" onClick={() => void sendAll()}>
              {t('venueEmail.sendAllConfirm')}
            </Button>
          </>
        }
      >
        {confirmSend && (
          <ul className="venue-recipients">
            {toSend.map((row) => (
              <li key={row.location_id}>
                <strong>{name(row)}</strong> → {row.manager_email}
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  )
}

/** Список отчётов месяца без данных: вкладки и таблица (на телефоне — список). */
function VenueReportsSkeleton({ phone }: { phone: boolean }) {
  const { t } = useTranslation()
  const rows = ['55%', '45%', '60%', '50%']
  return (
    <SkeletonRegion as="section" className="card stack-tight">
      <div className="tabs">
        {FILTERS.map((f) => (
          <Skeleton key={f} shape="box" className="tab" width={90} />
        ))}
      </div>
      <div className="tab-panel">
        {phone ? (
          <ul className="venue-list">
            {rows.map((width, index) => (
              <li key={index} className="venue-item">
                <span className="venue-item-main">
                  <strong>
                    <span className="venue-row-link">
                      <Skeleton width={width} />
                    </span>
                  </strong>
                  <span className="muted">
                    <Skeleton width="70%" />
                  </span>
                </span>
                <Skeleton shape="box" className="badge" width={80} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="table table-fixed venue-table">
              <thead>
                <tr>
                  <th scope="col">{t('venueReports.col.location')}</th>
                  <th scope="col" className="num col-num">
                    {t('venueReports.col.visits')}
                  </th>
                  <th scope="col" className="col-md">
                    {t('venueReports.col.score')}
                  </th>
                  <th scope="col" className="wide-only">
                    {t('venueReports.col.summary')}
                  </th>
                  <th scope="col" className="wide-only col-wide">
                    {t('venueReports.col.manager')}
                  </th>
                  <th scope="col" className="col-wide">
                    {t('venueReports.col.status')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((width, index) => (
                  <tr key={index}>
                    <th scope="row">
                      <Skeleton width={150} />
                      <span className="muted venue-city">
                        <Skeleton width={60} />
                      </span>
                    </th>
                    <td className="num">
                      <Skeleton width={40} />
                    </td>
                    <td>
                      <Skeleton shape="box" className="badge" width={44} />
                    </td>
                    <td className="wide-only">
                      <Skeleton width={width} />
                    </td>
                    <td className="wide-only muted venue-email">
                      <Skeleton width={120} />
                    </td>
                    <td>
                      <Skeleton shape="box" className="badge" width={80} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </SkeletonRegion>
  )
}
