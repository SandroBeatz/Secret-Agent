import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { BackLink } from '../../components/BackLink'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { CheckField, TextAreaField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Skeleton, SkeletonLines, SkeletonRegion } from '../../components/Skeleton'
import { ErrorState } from '../../components/States'
import { loadVenueEmails, sendVenueEmail, type VenueEmail } from '../../lib/venueEmail'
import { generateVenueSummary } from '../../lib/venueSummary'
import { formatDate, formatDateTime, formatMonth, formatPeriod } from '../../lib/format'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  isVisitPhotos,
  loadVenueReport,
  markVenueReportSent,
  saveVenueReport,
  type VenueError,
  type VenuePatch,
  type VenueReport,
} from '../../lib/venueReports'
import { ReportPhotos } from '../agent/Photos'
import { useVenuePdf } from './useVenuePdf'
import { VenuePreview, VenuePreviewSkeleton } from './VenuePreview'
import { STATE_TONES } from './venueStates'

interface Texts {
  summary: string
  recommendations: string
  email: string
}

const textsOf = (r: VenueReport): Texts => ({
  summary: r.summary ?? '',
  recommendations: r.recommendations ?? '',
  email: r.manager_email ?? '',
})

/** Изменение, видное сразу: флажки и статус. */
function applyPatch(r: VenueReport, p: VenuePatch): VenueReport {
  return {
    ...r,
    status: p.status ?? r.status,
    reviewed: p.reviewed ?? r.reviewed,
    show_time: p.show_time ?? r.show_time,
    hidden_notes: p.hidden_notes ?? r.hidden_notes,
    hidden_photos: p.hidden_photos ?? r.hidden_photos,
    periods: p.period_ids
      ? r.periods.map((x) => ({
          ...x,
          selected: p.period_ids!.length === 0 || p.period_ids!.includes(x.id),
        }))
      : r.periods,
    notes: r.notes.map((n) => ({
      ...n,
      hidden: p.hidden_notes ? p.hidden_notes.includes(n.key) : n.hidden,
      photos: n.photos.map((ph) => ({
        ...ph,
        hidden: p.hidden_photos ? p.hidden_photos.includes(ph.id) : ph.hidden,
      })),
    })),
  }
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

const blank = (value: string) => (value.trim() === '' ? null : value.trim())

/** Отчёт заведению за месяц (#37, макеты VenueReportPdf и MAdminVenue): что войдёт, текст, предпросмотр. */
export function VenueReportPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const queryClient = useQueryClient()
  const reportKey = queryKeys.venueReports.report(id)
  const query = useQuery<VenueReport, LoadError<VenueError>>({
    queryKey: reportKey,
    queryFn: () => unwrap(loadVenueReport(id)),
  })
  const load = viewOf(query)
  const emailsQuery = useQuery<VenueEmail[]>({
    queryKey: queryKeys.venueReports.emails(id),
    queryFn: () => loadVenueEmails(id),
    enabled: query.data !== undefined,
  })
  const emails = emailsQuery.data ?? []
  // Текст, который админ правит. null — не правил: на экране сохранённый.
  const [edited, setEdited] = useState<Texts | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  // Подтверждение отправки: письмом или только отметкой (без письма).
  const [confirm, setConfirm] = useState<'email' | 'manual' | null>(null)
  const [emailing, setEmailing] = useState(false)
  const [ai, setAi] = useState(false)
  const [aiConfirm, setAiConfirm] = useState(false)
  const pdf = useVenuePdf(setNotice)
  // Кнопки статуса сменяют друг друга: фокус переносим на сообщение о результате. Плашка
  // прилипла к низу экрана: прокручивать к ней не нужно.
  const noticeRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (notice) noticeRef.current?.focus({ preventScroll: true })
  }, [notice])

  /** Отчёт изменился: перечитать его (от периодов зависят баллы), список месяца и управляющих. */
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.venueReports.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.manager.all }),
    ])

  if (load.state === 'loading') return <VenueReportSkeleton />
  if (load.state === 'error') {
    return (
      <>
        <title>{`${t('venueReport.title')} · ${t('app.name')}`}</title>
        <header className="page-header">
          <BackLink to="/admin/venue-reports" label={t('venueReport.back')} />
          <div className="page-title">
            <h1>{t('venueReport.title')}</h1>
          </div>
        </header>
        <section className="card">
          <ErrorState
            text={t(
              load.error === 'forbidden'
                ? 'venueReports.errors.forbidden'
                : 'venueReports.errors.load',
            )}
            onRetry={() => void query.refetch()}
          />
        </section>
      </>
    )
  }

  const report = load.data
  const lastEmail = emails[0] ?? null
  const sent = report.status === 'sent'
  const saved = textsOf(report)
  const texts = edited ?? saved
  const setTexts = (next: Texts) => setEdited(next)
  const dirty =
    texts.summary !== saved.summary ||
    texts.recommendations !== saved.recommendations ||
    texts.email !== saved.email
  const textPatch: VenuePatch = {
    summary: blank(texts.summary),
    recommendations: blank(texts.recommendations),
    manager_email: blank(texts.email),
  }

  /** Сохранить изменения и перечитать отчёт: от периодов зависят баллы. */
  async function save(patch: VenuePatch, done?: string) {
    // Элементы не отключаем, чтобы не терять фокус: повторное нажатие просто ждёт.
    if (busy) return
    setBusy(true)
    setNotice(null)
    // Флажок переключается сразу (в том же нажатии), баллы досчитает перечитывание.
    queryClient.setQueryData(reportKey, applyPatch(report, patch))
    const error = await saveVenueReport(id, { ...(dirty ? textPatch : {}), ...patch })
    if (error) {
      queryClient.setQueryData(reportKey, report)
      setBusy(false)
      return setNotice({ error: true, text: t(`venueReports.errors.${error}`) })
    }
    await refresh()
    setBusy(false)
    if (done) setNotice({ error: false, text: done })
  }

  function toggle(list: string[], value: string, on: boolean) {
    return on ? list.filter((x) => x !== value) : [...list, value]
  }

  // Списки скрытого целиком, и из невыбранных периодов: иначе переключение их бы стёрло.
  const hiddenNotes = report.hidden_notes
  const hiddenPhotos = report.hidden_photos
  const emailOk = EMAIL.test(texts.email.trim())
  const selected = report.periods.filter((p) => p.selected).map((p) => p.id)

  // Что видно в предпросмотре, то и в PDF: с несохранённым текстом.
  const shown: VenueReport = sent
    ? report
    : { ...report, summary: blank(texts.summary), recommendations: blank(texts.recommendations) }

  async function send(mode: 'email' | 'manual') {
    setConfirm(null)
    if (busy) return
    setBusy(true)
    setNotice(null)
    // Несохранённый текст и адрес сначала сохраняем: иначе в снимок ушли бы старые.
    if (dirty) {
      const error = await saveVenueReport(id, textPatch)
      if (error) {
        setBusy(false)
        return setNotice({ error: true, text: t(`venueReports.errors.${error}`) })
      }
    }
    if (mode === 'email') {
      // PDF собирается из сохранённого отчёта с несохранённым текстом — как в предпросмотре.
      const r = await sendVenueEmail(shown)
      await refresh()
      setBusy(false)
      if (r.error) return setNotice({ error: true, text: t(`venueEmail.errors.${r.error}`) })
      return setNotice({ error: false, text: t('venueEmail.sent') })
    }
    const r = await markVenueReportSent(id)
    setBusy(false)
    if (r.error) return setNotice({ error: true, text: t(`venueReports.errors.${r.error}`) })
    queryClient.setQueryData(reportKey, r.data)
    void refresh()
    setNotice({ error: false, text: t('venueReport.sentDone') })
  }

  /** Черновик от ИИ заменяет текст и снимает «Текст проверен»: его надо перечитать. */
  async function generate() {
    setAiConfirm(false)
    if (busy) return
    // Пока ИИ пишет, экран занят: иначе ответ затёр бы то, что админ ввёл за это время.
    setBusy(true)
    setAi(true)
    setNotice(null)
    const r = await generateVenueSummary(id)
    if (r.error) {
      setAi(false)
      setBusy(false)
      return setNotice({ error: true, text: t(`venueReport.ai.errors.${r.error}`) })
    }
    const patch: VenuePatch = {
      summary: r.summary,
      recommendations: r.recommendations,
      reviewed: false,
      status: 'draft',
    }
    const error = await saveVenueReport(id, patch)
    // Не сохранился — в поля не ставим: иначе непроверенный текст ушёл бы при отправке.
    if (!error) {
      // Адрес, набранный за это время, остаётся.
      setEdited((prev) => ({
        ...(prev ?? saved),
        summary: r.summary,
        recommendations: r.recommendations,
      }))
      await refresh()
    }
    setAi(false)
    setBusy(false)
    setNotice(
      error
        ? { error: true, text: t('venueReport.ai.unsaved') }
        : { error: false, text: t('venueReport.ai.done') },
    )
  }
  const hasText = texts.summary.trim() !== '' || texts.recommendations.trim() !== ''

  const monthName = formatMonth(report.month)
  const pdfButtons = pdf.buttons(shown)

  return (
    <>
      <title>{`${report.location.brand_name} · ${report.location.address} · ${t('app.name')}`}</title>
      <header className="page-header">
        <BackLink to={`/admin/venue-reports?month=${report.month}`} label={t('venueReport.back')} />
        <div className="page-title">
          <p className="muted">{t('venueReport.eyebrow', { month: monthName })}</p>
          <h1>
            {report.location.brand_name} · {report.location.address}
          </h1>
        </div>
        <p className="page-header-meta">
          <Badge tone={STATE_TONES[report.status]}>
            {t(`venueReports.state.${report.status}`)}
          </Badge>
        </p>
      </header>

      <div className="venue-layout">
        <div className="venue-editor">
          {sent ? (
            <section className="card stack-tight">
              <h2>{t('venueReport.sentTitle')}</h2>
              <p className="muted">
                {t('venueReport.sentText', {
                  date: report.sent_at ? formatDateTime(report.sent_at) : '—',
                  email: report.manager_email ?? '—',
                })}
              </p>
              {/* На отправленном отчёте — только итог письма: повторять тут нечего. */}
              {lastEmail && ['sent', 'delivered', 'bounced'].includes(lastEmail.status) && (
                <EmailStatusLine email={lastEmail} />
              )}
              {pdfButtons}
            </section>
          ) : (
            <>
              <section className="card stack-tight">
                <h2>{t('venueReport.textTitle')}</h2>
                <div className="venue-actions">
                  <Button
                    variant="secondary"
                    aria-disabled={busy || undefined}
                    aria-describedby="venue-ai-hint"
                    onClick={() => {
                      if (busy) return
                      if (hasText) setAiConfirm(true)
                      else void generate()
                    }}
                  >
                    <Icon name="sparkle" />
                    {ai
                      ? t('venueReport.ai.working')
                      : t(hasText ? 'venueReport.ai.regenerate' : 'venueReport.ai.generate')}
                  </Button>
                </div>
                <p id="venue-ai-hint" className="muted small">
                  {t('venueReport.ai.hint')}
                </p>
                <TextAreaField
                  label={t('venueReport.summary')}
                  rows={4}
                  value={texts.summary}
                  aria-disabled={busy || undefined}
                  onChange={(e) => setTexts({ ...texts, summary: e.target.value })}
                />
                <TextAreaField
                  label={t('venueReport.recommendations')}
                  hint={t('venueReport.recommendationsHint')}
                  rows={4}
                  value={texts.recommendations}
                  aria-disabled={busy || undefined}
                  onChange={(e) => setTexts({ ...texts, recommendations: e.target.value })}
                />
                <CheckField
                  label={t('venueReport.reviewed')}
                  hint={t('venueReport.reviewedHint')}
                  checked={report.reviewed}
                  aria-disabled={busy || undefined}
                  onChange={(e) =>
                    void save(
                      // Без проверки текста отчёт не может оставаться готовым.
                      e.target.checked ? { reviewed: true } : { reviewed: false, status: 'draft' },
                    )
                  }
                />
                {dirty && (
                  <div className="venue-actions">
                    <Button
                      variant="secondary"
                      aria-disabled={busy || undefined}
                      onClick={() => void save({}, t('venueReport.saved'))}
                    >
                      {t('venueReport.save')}
                    </Button>
                  </div>
                )}
              </section>

              <section className="card stack-tight">
                <h2>{t('venueReport.contentTitle')}</h2>
                {report.periods.length > 1 && (
                  <fieldset className="venue-fieldset">
                    <legend>{t('venueReport.periods')}</legend>
                    {report.periods.map((p) => (
                      <CheckField
                        key={p.id}
                        label={formatPeriod(p.starts_on, p.ends_on)}
                        checked={p.selected}
                        // Хотя бы один период должен остаться.
                        disabled={p.selected && selected.length === 1}
                        aria-disabled={busy || undefined}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...selected, p.id]
                            : selected.filter((x) => x !== p.id)
                          void save({
                            period_ids: next.length === report.periods.length ? [] : next,
                          })
                        }}
                      />
                    ))}
                  </fieldset>
                )}
                <CheckField
                  toggle
                  label={t('venueReport.showTime')}
                  hint={t('venueReport.showTimeHint')}
                  checked={report.show_time}
                  aria-disabled={busy || undefined}
                  onChange={(e) => void save({ show_time: e.target.checked })}
                />
                {report.notes.length === 0 ? (
                  <p className="muted">{t('venueReport.noNotes')}</p>
                ) : (
                  <fieldset className="venue-fieldset">
                    <legend>{t('venueReport.notes')}</legend>
                    <ul className="venue-notes">
                      {report.notes.map((n) => (
                        <li key={n.key} className="venue-note-item">
                          <CheckField
                            label={
                              n.note ??
                              t(
                                isVisitPhotos(n)
                                  ? 'venueReport.visitPhotos'
                                  : 'venueReport.photoOnly',
                              )
                            }
                            hint={
                              isVisitPhotos(n)
                                ? formatDate(n.visited_at)
                                : `${formatDate(n.visited_at)} · ${n.question ?? t('venuePreview.review')}`
                            }
                            checked={!n.hidden}
                            aria-disabled={busy || undefined}
                            onChange={(e) =>
                              void save({
                                hidden_notes: toggle(hiddenNotes, n.key, e.target.checked),
                              })
                            }
                          />
                          {n.photos.length > 0 && !n.hidden && (
                            <div className="venue-note-photos">
                              <ReportPhotos
                                photos={n.photos.flatMap((p) =>
                                  p.storage_path
                                    ? [
                                        {
                                          id: p.id,
                                          question_id: null,
                                          storage_path: p.storage_path,
                                        },
                                      ]
                                    : [],
                                )}
                                label={
                                  isVisitPhotos(n)
                                    ? t('venueReport.visitPhotos')
                                    : t('venueReport.photosOf', {
                                        question: n.question ?? t('venuePreview.review'),
                                      })
                                }
                              />
                              {n.photos.map((p, index) => (
                                <CheckField
                                  key={p.id}
                                  label={t('venueReport.photoInclude', { number: index + 1 })}
                                  checked={!p.hidden}
                                  aria-disabled={busy || undefined}
                                  onChange={(e) =>
                                    void save({
                                      hidden_photos: toggle(hiddenPhotos, p.id, e.target.checked),
                                    })
                                  }
                                />
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                )}
              </section>

              <section className="card stack-tight">
                <h2>{t('venueReport.sendTitle')}</h2>
                <TextField
                  label={t('venueReport.email')}
                  type="email"
                  autoComplete="off"
                  value={texts.email}
                  aria-disabled={busy || undefined}
                  onChange={(e) => setTexts({ ...texts, email: e.target.value })}
                />
                <p className="muted">{t('venueReport.privacy')}</p>
                {pdfButtons}
                <div className="venue-actions">
                  {report.status === 'draft' ? (
                    <Button
                      variant="primary"
                      disabled={!report.reviewed || !emailOk}
                      aria-disabled={busy || undefined}
                      aria-describedby={report.reviewed && emailOk ? undefined : 'venue-ready-hint'}
                      onClick={() => void save({ status: 'ready' }, t('venueReport.readyDone'))}
                    >
                      {t('venueReport.markReady')}
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="primary"
                        aria-disabled={busy || undefined}
                        onClick={() => !busy && setConfirm('email')}
                      >
                        {busy && confirm === null && emailing
                          ? t('venueEmail.working')
                          : t('venueEmail.send')}
                      </Button>
                      <Button
                        variant="secondary"
                        aria-disabled={busy || undefined}
                        onClick={() => !busy && setConfirm('manual')}
                      >
                        {t('venueReport.markSent')}
                      </Button>
                      <Button
                        variant="secondary"
                        aria-disabled={busy || undefined}
                        onClick={() => void save({ status: 'draft' })}
                      >
                        {t('venueReport.toDraft')}
                      </Button>
                    </>
                  )}
                </div>
                {lastEmail && <EmailStatusLine email={lastEmail} />}
                {report.status === 'draft' && (!report.reviewed || !emailOk) && (
                  <p id="venue-ready-hint" className="muted">
                    {t(report.reviewed ? 'venueReport.emailHint' : 'venueReport.readyHint')}
                  </p>
                )}
              </section>
            </>
          )}
        </div>

        <div className="venue-preview" role="region" aria-label={t('venueReport.preview')}>
          <VenuePreview report={shown} />
        </div>
      </div>

      {/* Плашка о результате — у нижнего края экрана: появляясь, она не сдвигает страницу. */}
      {notice && (
        <div className="notice-dock">
          <p
            ref={noticeRef}
            tabIndex={-1}
            className={`auth-notice ${notice.error ? 'auth-notice-error' : 'auth-notice-info'}`}
            role={notice.error ? 'alert' : 'status'}
          >
            {notice.text}
          </p>
        </div>
      )}

      <Dialog
        open={aiConfirm}
        onClose={() => setAiConfirm(false)}
        title={t('venueReport.ai.confirmTitle')}
        description={t('venueReport.ai.confirmText')}
        actions={
          <>
            <Button variant="secondary" onClick={() => setAiConfirm(false)}>
              {t('venueReport.cancel')}
            </Button>
            <Button variant="primary" onClick={() => void generate()}>
              {t('venueReport.ai.confirm')}
            </Button>
          </>
        }
      />
      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={t(confirm === 'email' ? 'venueEmail.confirmTitle' : 'venueReport.confirmTitle')}
        description={t(confirm === 'email' ? 'venueEmail.confirmText' : 'venueReport.confirmText', {
          email: texts.email.trim() || '—',
        })}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              {t('venueReport.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const mode = confirm ?? 'manual'
                setEmailing(mode === 'email')
                void send(mode)
              }}
            >
              {t(confirm === 'email' ? 'venueEmail.send' : 'venueReport.markSent')}
            </Button>
          </>
        }
      />
    </>
  )
}

/** Первая загрузка: шапка, карточки слева и лист отчёта справа — на своих местах. */
function VenueReportSkeleton() {
  const { t } = useTranslation()
  return (
    <>
      <title>{`${t('venueReport.title')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <BackLink to="/admin/venue-reports" label={t('venueReport.back')} />
        <div className="page-title">
          <p className="muted">
            <Skeleton width={220} />
          </p>
          <h1>
            <span className="visually-hidden">{t('venueReport.title')}</span>
            <Skeleton width="55%" />
          </h1>
        </div>
        <p className="page-header-meta">
          <Skeleton shape="box" className="badge" width={90} />
        </p>
      </header>
      <SkeletonRegion className="venue-layout">
        <div className="venue-editor">
          <section className="card stack-tight">
            <h2>
              <Skeleton width={220} />
            </h2>
            <div className="venue-actions">
              <Skeleton shape="box" className="btn btn-md" width={250} />
            </div>
            <p className="muted small">
              <SkeletonLines widths={['90%', '50%']} />
            </p>
            <Skeleton shape="block" height={128} />
            <Skeleton shape="block" height={128} />
          </section>
          <section className="card stack-tight">
            <h2>
              <Skeleton width={180} />
            </h2>
            <p className="muted">
              <SkeletonLines widths={['80%', '60%', '70%']} />
            </p>
          </section>
        </div>
        <div className="venue-preview">
          <VenuePreviewSkeleton />
        </div>
      </SkeletonRegion>
    </>
  )
}

/** Статус последнего письма: отправляется, отправлено, доставлено, не дошло. */
function EmailStatusLine({ email }: { email: VenueEmail }) {
  const { t } = useTranslation()
  const bad = email.status === 'bounced' || email.status === 'failed'
  return (
    <p className={bad ? 'venue-email-status venue-email-failed' : 'venue-email-status muted'}>
      {t(`venueEmail.status.${email.status}`, {
        email: email.to_email,
        date: formatDateTime(email.created_at),
      })}
    </p>
  )
}
