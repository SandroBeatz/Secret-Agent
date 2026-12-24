import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { CheckField, TextAreaField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { ErrorState, LoadingState } from '../../components/States'
import { loadVenueEmails, sendVenueEmail, type VenueEmail } from '../../lib/venueEmail'
import { generateVenueSummary } from '../../lib/venueSummary'
import { formatDate, formatDateTime, formatMonth, formatPeriod } from '../../lib/format'
import {
  loadVenueReport,
  markVenueReportSent,
  saveVenueReport,
  type VenueError,
  type VenuePatch,
  type VenueReport,
  venuePdfName,
} from '../../lib/venueReports'
import { ReportPhotos } from '../agent/QuestionPhotos'
import { VenuePreview } from './VenuePreview'
import { STATE_TONES } from './venueStates'

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: VenueError }
  | { state: 'ready'; report: VenueReport }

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
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [texts, setTexts] = useState<Texts>({ summary: '', recommendations: '', email: '' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  // Подтверждение отправки: письмом или только отметкой (без письма).
  const [confirm, setConfirm] = useState<'email' | 'manual' | null>(null)
  const [emails, setEmails] = useState<VenueEmail[]>([])
  const [emailing, setEmailing] = useState(false)
  const [ai, setAi] = useState(false)
  const [aiConfirm, setAiConfirm] = useState(false)
  const [pdf, setPdf] = useState<'open' | 'download' | null>(null)
  const pdfUrl = useRef<string | null>(null)
  useEffect(
    () => () => {
      if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current)
    },
    [],
  )
  const latest = useRef(0)
  // Кнопки статуса сменяют друг друга: фокус переносим на сообщение о результате.
  const noticeRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (notice) noticeRef.current?.focus()
  }, [notice])

  const reload = useCallback(
    async (keepTexts = false) => {
      const call = ++latest.current
      const r = await loadVenueReport(id)
      if (call !== latest.current) return
      if (r.error) return setLoad({ state: 'error', error: r.error })
      setLoad({ state: 'ready', report: r.data })
      if (!keepTexts) setTexts(textsOf(r.data))
      setEmails(await loadVenueEmails(id))
    },
    [id],
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  if (load.state === 'loading') return <LoadingState />
  if (load.state === 'error') {
    return (
      <section className="card">
        <ErrorState
          text={t(
            load.error === 'forbidden'
              ? 'venueReports.errors.forbidden'
              : 'venueReports.errors.load',
          )}
          onRetry={() => void reload()}
        />
        <ButtonLink to="/admin/venue-reports" variant="secondary">
          {t('venueReport.back')}
        </ButtonLink>
      </section>
    )
  }

  const report = load.report
  const lastEmail = emails[0] ?? null
  const sent = report.status === 'sent'
  const saved = textsOf(report)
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
    // Флажок переключается сразу, баллы досчитает перечитывание.
    setLoad({ state: 'ready', report: applyPatch(report, patch) })
    const error = await saveVenueReport(id, { ...(dirty ? textPatch : {}), ...patch })
    if (error) {
      setLoad({ state: 'ready', report })
      setBusy(false)
      return setNotice({ error: true, text: t(`venueReports.errors.${error}`) })
    }
    await reload(true)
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
      const r = await sendVenueEmail(t, shown)
      await reload(true)
      setBusy(false)
      if (r.error) return setNotice({ error: true, text: t(`venueEmail.errors.${r.error}`) })
      return setNotice({ error: false, text: t('venueEmail.sent') })
    }
    const r = await markVenueReportSent(id)
    setBusy(false)
    if (r.error) return setNotice({ error: true, text: t(`venueReports.errors.${r.error}`) })
    setLoad({ state: 'ready', report: r.data })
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
      setTexts((prev) => ({ ...prev, summary: r.summary, recommendations: r.recommendations }))
      await reload(true)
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
  /** Собрать PDF и открыть во вкладке или скачать. */
  async function runPdf(mode: 'open' | 'download') {
    if (pdf) return
    // Вкладку открываем сразу по нажатию: после ожидания браузер счёл бы её всплывающим окном.
    const tab = mode === 'open' ? window.open('', '_blank') : null
    setPdf(mode)
    setNotice(null)
    // pdf-lib и шрифты грузим только по нажатию: в основной сборке они не нужны.
    const r = await import('../../lib/venuePdfAssets')
      .then(({ makeVenuePdf }) => makeVenuePdf(t, shown))
      .catch(() => ({ error: 'network' as const }))
    setPdf(null)
    if ('error' in r) {
      tab?.close()
      return setNotice({ error: true, text: t(`venuePdf.errors.${r.error}`) })
    }
    // Прошлый файл больше не нужен; текущий живёт, пока открыт экран: вкладка может его перечитать.
    if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current)
    const url = URL.createObjectURL(r.blob)
    pdfUrl.current = url
    if (tab) tab.location.href = url
    else {
      const link = document.createElement('a')
      link.href = url
      link.download = venuePdfName(t, shown)
      link.click()
    }
    setNotice(
      r.missed > 0
        ? { error: true, text: t('venuePdf.missed', { count: r.missed }) }
        : // Вкладку могли заблокировать: тогда файл скачан, так и пишем.
          { error: false, text: t(tab ? 'venuePdf.opened' : 'venuePdf.downloaded') },
    )
  }
  const pdfButtons = (
    <div className="venue-actions">
      <Button
        variant="secondary"
        aria-disabled={pdf !== null || undefined}
        aria-busy={pdf === 'open' || undefined}
        onClick={() => void runPdf('open')}
      >
        <Icon name="file" size={18} />
        {t(pdf === 'open' ? 'venuePdf.working' : 'venuePdf.open')}
      </Button>
      <Button
        variant="secondary"
        aria-disabled={pdf !== null || undefined}
        aria-busy={pdf === 'download' || undefined}
        onClick={() => void runPdf('download')}
      >
        {t(pdf === 'download' ? 'venuePdf.working' : 'venuePdf.download')}
      </Button>
    </div>
  )

  return (
    <>
      <title>{`${report.location.brand_name} · ${report.location.address} · ${t('app.name')}`}</title>
      <Link className="review-back" to={`/admin/venue-reports?month=${report.month}`}>
        <Icon name="back" size={16} />
        {t('venueReport.back')}
      </Link>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">{t('venueReport.eyebrow', { month: monthName })}</p>
          <h1>
            {report.location.brand_name} · {report.location.address}
          </h1>
        </div>
        <Badge tone={STATE_TONES[report.status]}>{t(`venueReports.state.${report.status}`)}</Badge>
      </header>

      {notice && (
        <p
          ref={noticeRef}
          tabIndex={-1}
          className={`auth-notice${notice.error ? ' auth-notice-error' : ''}`}
          role={notice.error ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      )}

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
                            label={n.note ?? t('venueReport.photoOnly')}
                            hint={`${formatDate(n.visited_at)} · ${n.question ?? t('venuePreview.review')}`}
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
                                label={t('venueReport.photosOf', {
                                  question: n.question ?? t('venuePreview.review'),
                                })}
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
