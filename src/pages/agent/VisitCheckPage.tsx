import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { Button, ButtonLink } from '../../components/Button'
import { CheckField, TextAreaField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { LoadingState } from '../../components/States'
import { formatMoney, formatNumber, formatPoints } from '../../lib/format'
import {
  localPhotosOf,
  rememberSubmitted,
  RECEIPT,
  sync,
  syncState,
  visitPhotoCount,
  type SyncState,
} from '../../lib/offline'
import { MAX_PHOTOS } from '../../lib/photos'
import { invalidateWork } from '../../lib/query'
import {
  compensation,
  isComplete,
  MAX_RECEIPT,
  parseAmount,
  type Missing,
} from '../../lib/reportCheck'
import { submitReport, visitMissing, type SubmitError } from '../../lib/submit'
import { photoReminders, score, type Visit } from '../../lib/visit'
import { PhotoPicker } from './Photos'
import { useDelayedSave } from './useDelayedSave'
import { useVisit } from './useVisit'
import { SaveStatus, VisitGate, VisitHeader } from './VisitPages'

// Последний шаг визита (#23): чек, требования, отзыв, сводка и отправка куратору.

export function VisitCheckPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const visitState = useVisit(id)
  const { load, reload, save, online } = visitState
  const visit = load.state === 'ready' ? load.visit : null
  return (
    <>
      <title>{`${t('submit.title')} · ${t('app.name')}`}</title>
      <VisitHeader
        back={`/agent/tasks/${id}/form`}
        visit={visit}
        title={t('submit.title')}
        aside={visit && <SaveStatus taskId={id} save={save} online={online} />}
      />
      <VisitGate load={load} reload={reload}>
        {(visit) => (
          <CheckForm
            visit={visit}
            online={online}
            save={save}
            setDetails={visitState.setDetails}
            setRequirement={visitState.setRequirement}
          />
        )}
      </VisitGate>
    </>
  )
}

function CheckForm({
  visit,
  online,
  save,
  setDetails,
  setRequirement,
}: {
  visit: Visit
  online: boolean
  save: SyncState
  setDetails: ReturnType<typeof useVisit>['setDetails']
  setRequirement: ReturnType<typeof useVisit>['setRequirement']
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const taskId = visit.task.id
  const base = `/agent/tasks/${taskId}`
  const report = visit.report
  const [amountText, setAmountText] = useState(
    report?.receipt_amount != null ? formatNumber(report.receipt_amount) : '',
  )
  const [review, setReview] = useState(report?.review ?? '')
  const amountSaver = useDelayedSave((value: number | null) =>
    setDetails({ receipt_amount: value }),
  )
  const reviewSaver = useDelayedSave((value: string) =>
    setDetails({ review: value.trim() ? value : null }),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<SubmitError | 'unsent' | null>(null)
  const [serverMissing, setServerMissing] = useState<Missing | null>(null)
  const queryClient = useQueryClient()
  // Один запрос на попытку: потерянный ответ и повтор не отправят отчёт дважды.
  const request = useRef(crypto.randomUUID())

  useEffect(() => {
    if (!report) void navigate(`${base}/visit`, { replace: true })
  }, [report, navigate, base])
  if (!report) return null

  const amount = parseAmount(amountText)
  const amountDigits = amountText.replace(/\s/g, '')
  const amountProblem =
    amountDigits === '' || amount !== null
      ? null
      : /^\d+$/.test(amountDigits) && Number(amountDigits) > MAX_RECEIPT
        ? 'amountTooBig'
        : 'amountInvalid'
  const money = compensation(amount, visit.task.check_limit)
  const receiptPending = localPhotosOf(taskId).some((p) => p.questionId === RECEIPT)
  const missing = visitMissing(
    {
      ...visit,
      report: { ...report, receipt_amount: amount, review: review.trim() ? review : null },
    },
    receiptPending,
  )
  const complete = isComplete(missing)
  const result = score(visit.sections, visit.answers)
  const shown = visit.sections
    .flatMap((s) => s.questions)
    .filter((q) => !result.hidden.includes(q.id)).length
  const answered = shown - result.unanswered.length
  const photoCount = visitPhotoCount(taskId, visit.photos)
  const remind = photoReminders(visit.sections, visit.answers)
  const requirements = visit.requirements ?? []
  const done = requirements.filter((r) => r.is_done).length
  const receipt = report.receipt_path
    ? [{ id: RECEIPT, question_id: RECEIPT, storage_path: report.receipt_path }]
    : []
  // Без сети и при отказе сервера объясняет строка статуса вверху экрана.
  const blocked = complete && online && (save === 'local' || save === 'sending') ? 'waitSync' : null
  const disabled = !complete || !online || save === 'rejected' || !!blocked

  async function send() {
    amountSaver.flush()
    reviewSaver.flush()
    setBusy(true)
    setError(null)
    setServerMissing(null)
    await sync(taskId)
    // Правка (сумма, отзыв, ответ) не дошла до сервера: иначе отчёт уйдёт со старыми данными.
    const state = syncState(taskId)
    if (state !== 'idle' && state !== 'saved') {
      setBusy(false)
      setError('unsent')
      return
    }
    const answer = await submitReport(taskId, request.current)
    if (answer.error) {
      setBusy(false)
      setError(answer.error)
      if (answer.missing) setServerMissing(answer.missing)
      // Сеть: тот же запрос ещё мог дойти. Остальное — новая попытка с новым запросом.
      if (answer.error !== 'network') request.current = crypto.randomUUID()
      return
    }
    rememberSubmitted(taskId, answer.status)
    // Задание ушло на проверку: список заданий и история не должны показать его прежним.
    void invalidateWork(queryClient)
    void navigate(`${base}/submitted`, { replace: true })
  }

  const list = serverMissing ?? missing
  const showMissing = !isComplete(list)

  return (
    <div className="stack visit-check">
      <section className="card stack-tight" aria-labelledby="check-receipt">
        <h2 id="check-receipt" className="agent-label">
          {t('submit.receipt')}
        </h2>
        <div className="check-receipt">
          <PhotoPicker
            taskId={taskId}
            questionId={RECEIPT}
            uploaded={receipt}
            label={t('receipt.title')}
            single
          />
          <TextField
            label={t('submit.amount')}
            inputMode="numeric"
            autoComplete="off"
            value={amountText}
            hint={t('submit.amountHint')}
            error={amountProblem ? t(`submit.${amountProblem}`) : undefined}
            onChange={(event) => {
              setAmountText(event.target.value)
              const value = parseAmount(event.target.value)
              if (value !== null || event.target.value.trim() === '') amountSaver.schedule(value)
            }}
            onBlur={amountSaver.flush}
          />
        </div>
        {!amountProblem && (
          <dl className="check-money">
            <div>
              <dt>{t('submit.paid')}</dt>
              <dd>{formatMoney(money.paid)}</dd>
            </div>
            {money.over > 0 && (
              <div className="check-over">
                <dt>{t('submit.over')}</dt>
                <dd>{formatMoney(money.over)}</dd>
              </div>
            )}
          </dl>
        )}
        <p className="muted">{t('submit.limit', { limit: formatMoney(visit.task.check_limit) })}</p>
      </section>

      <section className="card stack-tight" aria-labelledby="check-photos">
        <h2 id="check-photos" className="agent-label">
          {t('submit.photos')}
        </h2>
        <p className="muted">{t('submit.photosHint')}</p>
        {remind.length > 0 && (
          <div className="check-remind">
            <p className="strong">{t('submit.photosRemind')}</p>
            <ul>
              {remind.map((q) => (
                <li key={q.id}>{q.text}</li>
              ))}
            </ul>
            <p className="field-hint">{t('submit.photosRemindHint')}</p>
          </div>
        )}
        <PhotoPicker
          taskId={taskId}
          questionId={null}
          uploaded={visit.photos ?? []}
          label={t('submit.photos')}
          max={MAX_PHOTOS}
        />
      </section>

      {requirements.length > 0 && (
        <section className="card stack-tight" aria-labelledby="check-requirements">
          <h2 id="check-requirements" className="agent-label">
            {t('submit.requirements')}
          </h2>
          <p className="muted">{t('submit.requirementsHint')}</p>
          {requirements.map((r) => (
            <CheckField
              key={r.id}
              label={r.text}
              checked={r.is_done}
              onChange={(event) => setRequirement(r.id, event.target.checked)}
            />
          ))}
        </section>
      )}

      <section className="card">
        <TextAreaField
          label={t('submit.review')}
          hint={t('submit.reviewHint')}
          rows={5}
          value={review}
          onChange={(event) => {
            setReview(event.target.value)
            reviewSaver.schedule(event.target.value)
          }}
          onBlur={reviewSaver.flush}
        />
      </section>

      <section className="card stack-tight" aria-labelledby="check-summary">
        <div className="check-total">
          <h2 id="check-summary" className="agent-label">
            {t('submit.summary')}
          </h2>
          <strong>
            {formatPoints(result.total.points)} / {result.total.max}
          </strong>
        </div>
        <ul className="check-facts">
          <li>{t('submit.answers', { answered, count: shown })}</li>
          <li>{t('submit.photos', { count: photoCount })}</li>
          {requirements.length > 0 && (
            <li>
              {done === requirements.length
                ? t('submit.requirementsDone')
                : t('submit.requirementsPart', { done, count: requirements.length })}
            </li>
          )}
        </ul>
      </section>

      {showMissing && (
        <section className="card stack-tight" aria-labelledby="check-missing">
          <h2 id="check-missing" className="agent-label">
            {t('submit.missingTitle')}
          </h2>
          <ul className="visit-missing">
            {list.visit && (
              <li>
                <Link to={`${base}/visit`}>{t('submit.missing.visit')}</Link>
              </li>
            )}
            {list.answers.length > 0 && (
              <li>
                <Link to={`${base}/form`}>
                  {t('submit.missing.answers', { count: list.answers.length })}
                </Link>
              </li>
            )}
            {list.notes.length > 0 && (
              <li>
                <Link to={`${base}/form`}>
                  {t('submit.missing.notes', { count: list.notes.length })}
                </Link>
              </li>
            )}
            {list.receiptPhoto && <li>{t('submit.missing.receiptPhoto')}</li>}
            {list.receiptAmount && <li>{t('submit.missing.receiptAmount')}</li>}
            {list.review && <li>{t('submit.missing.review')}</li>}
          </ul>
        </section>
      )}

      {blocked && (
        <p className="auth-notice auth-notice-warn" role="status">
          {t(`submit.${blocked}`)}
        </p>
      )}
      {error && (
        <p className="auth-notice auth-notice-error" role="alert">
          {t(`submit.errors.${error}`)}
        </p>
      )}

      <div className="visit-actions">
        <Button
          size="lg"
          className="visit-main-action"
          disabled={disabled || busy}
          onClick={() => void send()}
        >
          {busy ? t('submit.sending') : t('submit.send')}
          <Icon name="send" size={16} />
        </Button>
      </div>
    </div>
  )
}

export function VisitSubmittedPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const { load } = useVisit(id)
  const heading = useRef<HTMLHeadingElement>(null)
  const ready = load.state !== 'loading'
  // Экран сменился без перехода фокуса: читалка должна услышать, что отчёт ушёл.
  useEffect(() => {
    if (ready) heading.current?.focus()
  }, [ready])
  if (load.state === 'loading') return <LoadingState />
  const visit = load.state === 'ready' ? load.visit : null
  const paid = visit
    ? compensation(visit.report?.receipt_amount ?? null, visit.task.check_limit).paid
    : null
  const curator = visit?.task.curator_name
  return (
    <>
      <title>{`${t('submitted.title')} · ${t('app.name')}`}</title>
      <section className="card stack submitted" aria-labelledby="submitted-title">
        <span className="submitted-mark" aria-hidden="true">
          <Icon name="check" size={28} />
        </span>
        <h1 id="submitted-title" ref={heading} tabIndex={-1}>
          {t('submitted.title')}
        </h1>
        <p className="muted">
          {curator ? t('submitted.text', { curator }) : t('submitted.textNoCurator')}
        </p>
        {paid !== null && (
          <div className="submitted-money">
            <span>{t('submitted.compensation')}</span>
            <strong>{formatMoney(paid)}</strong>
          </div>
        )}
      </section>
      <div className="visit-actions">
        <ButtonLink size="lg" className="visit-main-action" to="/agent">
          {t('submitted.toTasks')}
        </ButtonLink>
      </div>
    </>
  )
}
