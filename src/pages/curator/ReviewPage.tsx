import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useSearchParams } from 'react-router'
import { BackLink } from '../../components/BackLink'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { CheckField, TextAreaField } from '../../components/Field'
import { Segmented } from '../../components/Segmented'
import { Skeleton, SkeletonLines, SkeletonRegion } from '../../components/Skeleton'
import { ErrorState } from '../../components/States'
import { plain } from '../../i18n'
import type { AssignmentError } from '../../lib/assignments'
import { useBackNavigate } from '../../lib/historyTrail'
import { invalidateWork, queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import { compensation } from '../../lib/reportCheck'
import { formatDateTime, formatMoney, formatPoints, formatTime } from '../../lib/format'
import type { FullQuestion } from '../../lib/questionnaires'
import {
  answerPoints,
  approveReport,
  changedSince,
  isLow,
  loadReview,
  percentOf,
  returnReport,
  returnToCurator,
  type ReviewRole,
  type Review,
  type ReviewError,
} from '../../lib/review'
import { timeOf } from '../../lib/visit'
import { MARKS, minutesBetween, type TimeMarks } from '../../lib/timeMarks'
import type { PhotoRef } from '../../lib/photos'
import { ReportPhotos } from '../agent/Photos'

type Filter = 'all' | 'low'

const ACTION_ERRORS = ['invalid_transition', 'forbidden', 'comment_required', 'network'] as const
type ActionError = (typeof ACTION_ERRORS)[number] | 'server'

/**
 * Экран проверки отчёта: куратор (#24) одобряет или возвращает агенту, админ (#25)
 * принимает (создаётся выплата) или возвращает куратору.
 */
export function ReviewPage({ role = 'curator' }: { role?: ReviewRole }) {
  const admin = role === 'admin'
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const queryClient = useQueryClient()
  const query = useQuery<Review, LoadError<ReviewError>>({
    queryKey: queryKeys.review.detail(id),
    queryFn: () => unwrap(loadReview(id)),
  })
  const load = viewOf(query)
  const [filter, setFilter] = useState<Filter>('all')
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const [returning, setReturning] = useState(false)
  // Черновик комментария живёт дольше окна: сбой сети или «Отмена» его не стирают.
  const [draft, setDraft] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)
  const returnButton = useRef<HTMLButtonElement>(null)
  const [searchParams] = useSearchParams()
  // Из карточки локации отчёт открывают с ?from=: «Назад» ведёт туда же.
  const from = searchParams.get('from')
  const fromCard = from?.startsWith(`/${role}/locations/`) ? from : null
  const back =
    fromCard ?? `/${role}/review${searchParams.get('tab') ? `?tab=${searchParams.get('tab')}` : ''}`
  const backLabel = t(fromCard ? 'reviewReport.backToLocation' : 'reviewReport.back')
  // Нижняя кнопка возврата ведёт себя как круглая «Назад» сверху.
  const onBack = useBackNavigate(back)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)
  const request = useRef(crypto.randomUUID())
  const heading = useRef<HTMLHeadingElement>(null)

  /** Статус отчёта изменился: этот экран, очередь, доска, выплаты и аналитика — свежие. */
  const reload = () => invalidateWork(queryClient)

  function failure(error: AssignmentError) {
    // Ответ мог потеряться после записи: следующее действие идёт с новым номером запроса.
    if (error !== 'network') request.current = crypto.randomUUID()
    const key: ActionError = (ACTION_ERRORS as readonly string[]).includes(error)
      ? (error as ActionError)
      : 'server'
    setNotice({ tone: 'error', text: t(`reviewReport.errors.${key}`) })
  }

  /** Действие не прошло: отчёт уже в другом статусе. Показываем, что есть на самом деле. */
  async function stale() {
    request.current = crypto.randomUUID()
    await reload()
    setNotice({ tone: 'error', text: t('reviewReport.errors.invalid_transition') })
  }

  async function finish(text: string) {
    request.current = crypto.randomUUID()
    setMarked(new Set())
    await reload()
    setNotice({ tone: 'info', text })
    requestAnimationFrame(() => heading.current?.focus())
  }

  async function approve() {
    setBusy(true)
    setNotice(null)
    const result = await approveReport(id, request.current, role)
    // Кнопки выключены, пока экраны не перечитаны: иначе второе нажатие уйдёт по старому статусу.
    try {
      if (result.error) return failure(result.error)
      // Повтор номера запроса после потерянного ответа вернёт статус прежнего действия.
      if (result.status !== (admin ? 'approved' : 'admin_review')) return await stale()
      await finish(t(admin ? 'adminReview.accepted' : 'reviewReport.approved'))
    } finally {
      setBusy(false)
    }
  }

  async function sendReturn(comment: string, picked: string[]) {
    setBusy(true)
    setNotice(null)
    setDialogError(null)
    const result = admin
      ? await returnToCurator(id, comment, request.current)
      : await returnReport(id, comment, picked, request.current)
    if (result.error) {
      setBusy(false)
      // Окно остаётся открытым с текстом: куратор повторит, не набирая заново.
      if (result.error !== 'network') request.current = crypto.randomUUID()
      const key: ActionError = (ACTION_ERRORS as readonly string[]).includes(result.error)
        ? (result.error as ActionError)
        : 'server'
      return setDialogError(t(`reviewReport.errors.${key}`))
    }
    setReturning(false)
    setDraft('')
    try {
      if (result.status !== (admin ? 'curator_review' : 'returned')) return await stale()
      await finish(t(admin ? 'adminReview.returned' : 'reviewReport.returned'))
    } finally {
      setBusy(false)
    }
  }

  if (load.state === 'loading')
    return (
      <>
        <header className="page-header review-header">
          <BackLink to={back} label={backLabel} />
          <div className="page-title">
            <p className="muted">
              <Skeleton width={260} />
            </p>
            <h1>
              <span className="visually-hidden">{t('nav.review')}</span>
              <Skeleton width="45%" />
            </h1>
          </div>
          {/* Отчёт в очереди почти всегда ждёт решения: место под кнопки занято сразу. */}
          <div className="review-actions" aria-hidden="true">
            <Skeleton shape="box" className="btn btn-md" width={150} />
            <Skeleton shape="box" className="btn btn-md" width={120} />
          </div>
        </header>
        <ReviewSkeleton />
        <div className="review-end" aria-hidden="true" />
      </>
    )
  if (load.state === 'error')
    return (
      <>
        <header className="page-header">
          <BackLink to={back} label={backLabel} />
          <div className="page-title">
            <h1>{t('nav.review')}</h1>
          </div>
        </header>
        <section className="card stack-tight">
          <ErrorState
            text={t(
              load.error === 'network'
                ? 'reviewReport.errors.network'
                : load.error === 'not_found' || load.error === 'forbidden'
                  ? 'reviewReport.errors.notFound'
                  : 'reviewReport.errors.load',
            )}
            // Отчёта нет или он чужой: повтор ничего не изменит.
            onRetry={
              load.error === 'not_found' || load.error === 'forbidden'
                ? undefined
                : () => void query.refetch()
            }
          />
        </section>
      </>
    )

  const review = load.data
  const { task, report } = review
  const canAct = task.status === (admin ? 'admin_review' : 'curator_review')
  const questions = review.sections.flatMap((s) => s.questions)
  const questionById = new Map(questions.map((q) => [q.id, q]))

  return (
    <>
      <title>{`${task.brand_name} · ${task.address} · ${t('app.name')}`}</title>
      <header className="page-header review-header">
        <BackLink to={back} label={backLabel} />
        <div className="page-title">
          <p className="muted">
            {admin && task.curator_approved_at
              ? t('adminReview.eyebrow', {
                  date: formatDateTime(task.curator_approved_at),
                  name: task.curator_name ?? '—',
                })
              : admin
                ? t('adminReview.eyebrowPlain')
                : report.submitted_at
                  ? t('reviewReport.eyebrow', { date: formatDateTime(report.submitted_at) })
                  : t('nav.review')}
          </p>
          <h1 ref={heading} tabIndex={-1}>
            {task.brand_name} · {task.address}
          </h1>
        </div>
        {canAct && (
          <div className="review-actions">
            <Button
              ref={returnButton}
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setDialogError(null)
                setReturning(true)
              }}
            >
              {t(admin ? 'adminReview.return' : 'reviewReport.return')}
            </Button>
            <Button disabled={busy} onClick={() => void approve()}>
              {t(admin ? 'adminReview.accept' : 'reviewReport.approve')}
            </Button>
          </div>
        )}
      </header>

      {notice && (
        <p
          className={`auth-notice ${notice.tone === 'error' ? 'auth-notice-error' : 'auth-notice-info'}`}
          role={notice.tone === 'error' ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      )}
      {notice?.tone !== 'info' && <StatusNotice review={review} role={role} />}

      <div className="review-layout">
        <div className="stack">
          <Summary review={review} />
          <VisitPhotos review={review} />
          <Answers
            review={review}
            filter={filter}
            onFilter={setFilter}
            marked={canAct && !admin ? marked : null}
            onMark={(qid, on) =>
              setMarked((prev) => {
                const next = new Set(prev)
                if (on) next.add(qid)
                else next.delete(qid)
                return next
              })
            }
          />
        </div>
        <div className="stack">
          <VisitFacts review={review} />
          <History review={review} />
        </div>
      </div>

      <ButtonLink variant="light" to={back} replace onClick={onBack}>
        {backLabel}
      </ButtonLink>
      {/* Место под закреплённые кнопки решения на телефоне. */}
      {canAct && <div className="review-end" aria-hidden="true" />}

      {returning && (
        <ReturnDialog
          role={role}
          questions={
            admin ? [] : [...marked].map((qid) => questionById.get(qid)).filter((q) => !!q)
          }
          categories={review.categories}
          busy={busy}
          comment={draft}
          onComment={setDraft}
          error={dialogError}
          onClose={() => {
            setReturning(false)
            requestAnimationFrame(() => returnButton.current?.focus())
          }}
          onSend={(comment, picked) => void sendReturn(comment, picked)}
        />
      )}
    </>
  )
}

/** Отчёт без данных: итог, фото, ответы слева; визит, чек, отзыв, история справа. */
function ReviewSkeleton() {
  const { t } = useTranslation()
  const rows = (widths: number[], className = 'check-money') => (
    <dl className={className}>
      {widths.map((width, index) => (
        <div key={index}>
          <dt>
            <Skeleton width={width} />
          </dt>
          <dd>
            <Skeleton width={60} />
          </dd>
        </div>
      ))}
    </dl>
  )
  return (
    <SkeletonRegion className="review-layout">
      <div className="stack">
        <section className="card stack-tight">
          <h2 className="agent-label">{t('reviewReport.total')}</h2>
          <p className="review-total">
            <strong>
              <Skeleton width={70} />
            </strong>
            <span className="muted">
              <Skeleton width={90} />
            </span>
          </p>
          <dl className="review-categories">
            {[0, 1].map((i) => (
              <div key={i}>
                <dt>
                  <Skeleton width={110} />
                </dt>
                <dd>
                  <Skeleton width={40} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="card stack-tight">
          <h2 className="agent-label">{t('reviewReport.photos')}</h2>
          <ul className="photo-strip">
            {[0, 1].map((i) => (
              <li key={i}>
                <Skeleton
                  shape="block"
                  width={64}
                  height={64}
                  style={{ borderRadius: 'var(--radius-control)' }}
                />
              </li>
            ))}
          </ul>
        </section>
        <section className="card stack">
          <h2 className="agent-label">{t('reviewReport.answers')}</h2>
          <fieldset className="segmented">
            <legend>{t('reviewReport.filterLabel')}</legend>
            <div className="segmented-options">
              <Skeleton shape="block" width={200} height={36} style={{ borderRadius: 16 }} />
            </div>
          </fieldset>
          <section className="stack-tight">
            <h3>
              <Skeleton width={160} />
            </h3>
            <ul className="review-answers">
              {['55%', '40%', '50%'].map((width, index) => (
                <li key={index} className="review-answer">
                  <div className="review-answer-head">
                    <span className="review-code">
                      <Skeleton width={20} />
                    </span>
                    <span className="review-question">
                      <Skeleton width={width} />
                    </span>
                    <span className="review-points">
                      <Skeleton width={36} />
                    </span>
                  </div>
                  <p className="review-option">
                    <Skeleton width={110} />
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </section>
      </div>
      <div className="stack">
        <section className="card stack-tight">
          <h2 className="agent-label">{t('reviewReport.visit')}</h2>
          {rows([60, 80, 50, 60])}
          <h3 className="agent-label">{t('timeMarks.title')}</h3>
          {rows([110, 90, 120], 'check-money review-marks')}
          <h3 className="agent-label">{t('reviewReport.requirements')}</h3>
          <ul className="review-requirements">
            <li>
              <Skeleton width="55%" /> <Skeleton shape="box" className="badge" width={70} />
            </li>
          </ul>
        </section>
        <section className="card stack-tight">
          <h2 className="agent-label">{t('reviewReport.receipt')}</h2>
          {rows([90, 60, 110])}
        </section>
        <section className="card stack-tight">
          <h2 className="agent-label">{t('reviewReport.review')}</h2>
          <p className="review-text">
            <SkeletonLines widths={['90%', '50%']} />
          </p>
        </section>
      </div>
    </SkeletonRegion>
  )
}

function StatusNotice({ review, role }: { review: Review; role: ReviewRole }) {
  const { t } = useTranslation()
  const { task, lastReturn } = review
  const changed = useMemo(
    () => changedSince(review.lastReturn, review.answers, review.photos),
    [review],
  )
  if (task.status === 'approved')
    return <p className="auth-notice">{t('adminReview.atApproved')}</p>
  if (role === 'admin') {
    if (task.status === 'curator_review' && task.admin_returned && task.return_comment)
      return (
        <p className="auth-notice auth-notice-warn">
          {t('adminReview.atCurator', { comment: task.return_comment })}
        </p>
      )
    if (task.status === 'curator_review')
      return <p className="auth-notice">{t('adminReview.notYours')}</p>
    if (task.status === 'returned') return <p className="auth-notice">{t('adminReview.atAgent')}</p>
    return null
  }
  // Админ вернул куратору: решить, принять снова или отправить агенту на доработку.
  if (task.status === 'curator_review' && task.admin_returned && task.return_comment)
    return (
      <p className="auth-notice auth-notice-warn">
        {t('reviewReport.fromAdmin', { comment: task.return_comment })}
      </p>
    )
  if (task.status === 'admin_review')
    return <p className="auth-notice">{t('reviewReport.atAdmin')}</p>
  const comment = task.return_comment ?? lastReturn?.comment
  if (task.status === 'returned' && comment)
    return <p className="auth-notice auth-notice-warn">{t('reviewReport.atAgent', { comment })}</p>
  if (task.status === 'curator_review' && lastReturn)
    return (
      <p className="auth-notice auth-notice-warn">
        {t('reviewReport.fixedNotice', { count: changed.size, comment: lastReturn.comment })}
      </p>
    )
  return null
}

function Summary({ review }: { review: Review }) {
  const { t } = useTranslation()
  const { report } = review
  const percent = percentOf(report)
  const byCategory = report.score_details?.byCategory ?? {}
  const categories = review.categories.filter((c) => byCategory[c.id]?.max)
  return (
    <section className="card stack-tight" aria-labelledby="review-total">
      <h2 id="review-total" className="agent-label">
        {t('reviewReport.total')}
      </h2>
      <p className="review-total">
        <strong>{percent === null ? '—' : `${percent}%`}</strong>
        {report.score_max ? (
          <span className="muted">
            {t('reviewReport.points', {
              points: formatPoints(report.score_points ?? 0),
              max: report.score_max,
            })}
          </span>
        ) : null}
      </p>
      {categories.length > 0 && (
        <dl className="review-categories" aria-label={t('reviewReport.categories')}>
          {categories.map((c) => (
            <div key={c.id}>
              <dt>
                {c.code} · {c.name}
              </dt>
              <dd>
                {formatPoints(byCategory[c.id]?.points ?? 0)} / {byCategory[c.id]?.max ?? 0}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

function VisitFacts({ review }: { review: Review }) {
  const { t } = useTranslation()
  const { task, report, requirements } = review
  const money = compensation(report.receipt_amount, task.check_limit)
  const time =
    report.visit_started_at && report.visit_ended_at
      ? `${timeOf(report.visit_started_at)}–${timeOf(report.visit_ended_at)}`
      : '—'
  return (
    <>
      <section className="card stack-tight" aria-labelledby="review-visit">
        <h2 id="review-visit" className="agent-label">
          {t('reviewReport.visit')}
        </h2>
        <dl className="check-money">
          <div>
            <dt>{t('reviewReport.agent')}</dt>
            <dd>{task.agent_name ?? '—'}</dd>
          </div>
          <div>
            <dt>{t('reviewReport.waiter')}</dt>
            <dd>{report.waiter_name ?? '—'}</dd>
          </div>
          <div>
            <dt>{t('reviewReport.time')}</dt>
            <dd>{time}</dd>
          </div>
          <div>
            <dt>{t('reviewReport.guests')}</dt>
            <dd>{report.guests ?? '—'}</dd>
          </div>
        </dl>
        <ReviewMarks marks={report.time_marks ?? {}} />
        {requirements.length > 0 && (
          <>
            <h3 className="agent-label">{t('reviewReport.requirements')}</h3>
            <ul className="review-requirements">
              {requirements.map((r) => (
                <li key={r.id}>
                  {r.text}{' '}
                  <Badge tone={r.is_done ? 'soft' : 'danger'}>
                    {t(r.is_done ? 'reviewReport.done' : 'reviewReport.notDone')}
                  </Badge>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card stack-tight" aria-labelledby="review-receipt">
        <h2 id="review-receipt" className="agent-label">
          {t('reviewReport.receipt')}
        </h2>
        {report.receipt_path && (
          <ReportPhotos
            label={t('receipt.title')}
            photos={[{ id: 'receipt', question_id: null, storage_path: report.receipt_path }]}
          />
        )}
        <dl className="check-money">
          <div>
            <dt>{t('reviewReport.amount')}</dt>
            <dd>{report.receipt_amount === null ? '—' : formatMoney(report.receipt_amount)}</dd>
          </div>
          <div>
            <dt>{t('reviewReport.limit')}</dt>
            <dd>{formatMoney(task.check_limit)}</dd>
          </div>
          <div>
            <dt>{t('reviewReport.paid')}</dt>
            <dd>{formatMoney(money.paid)}</dd>
          </div>
          {money.over > 0 && (
            <div className="check-over">
              <dt>{t('reviewReport.over')}</dt>
              <dd>{formatMoney(money.over)}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className="card stack-tight" aria-labelledby="review-text">
        <h2 id="review-text" className="agent-label">
          {t('reviewReport.review')}
        </h2>
        <p className="review-text">{report.review?.trim() || t('reviewReport.noReview')}</p>
      </section>
    </>
  )
}

/** Все отметки времени визита (#43), по порядку визита. */
function ReviewMarks({ marks }: { marks: TimeMarks }) {
  const { t } = useTranslation()
  const set = MARKS.filter((mark) => marks[mark])
  if (set.length === 0) return null
  return (
    <>
      <h3 className="agent-label">{t('timeMarks.title')}</h3>
      <dl className="check-money review-marks">
        {set.map((mark) => (
          <div key={mark}>
            <dt>{t(`timeMarks.marks.${mark}`)}</dt>
            <dd>{formatTime(marks[mark]!)}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

/** Вопрос на время: сколько минут посчитало приложение по отметкам агента. */
function TimerCounted({ question, marks }: { question: FullQuestion; marks: TimeMarks }) {
  const { t } = useTranslation()
  const timer = question.timer
  if (!timer) return null
  const minutes = minutesBetween(marks, timer.from, timer.to)
  const names = {
    from: t(`timeMarks.marks.${timer.from}`),
    to: t(`timeMarks.marks.${timer.to}`),
  }
  return (
    <p className="review-time">
      {minutes === null
        ? marks[timer.from] && marks[timer.to]
          ? t('timeMarks.reviewNegative', { from: names.from, to: names.to })
          : marks[timer.from] || marks[timer.to]
            ? t('timeMarks.missingOne', { mark: marks[timer.from] ? names.to : names.from })
            : t('timeMarks.notCounted', { from: names.from, to: names.to })
        : t('timeMarks.counted', {
            minutes,
            from: formatTime(marks[timer.from]!),
            to: formatTime(marks[timer.to]!),
          })}
    </p>
  )
}

/** Фото визита одной галереей. У старых фото с вопросом подпись — этот вопрос. */
function VisitPhotos({ review }: { review: Review }) {
  const { t } = useTranslation()
  const questions = new Map(
    review.sections.flatMap((s) => s.questions).map((q) => [q.id, q.text] as const),
  )
  const caption = (p: PhotoRef) => {
    const question = p.question_id ? questions.get(p.question_id) : undefined
    return question ? t('reviewReport.photoOf', { question }) : undefined
  }
  return (
    <section className="card stack-tight" aria-labelledby="review-photos">
      <h2 id="review-photos" className="agent-label">
        {t('reviewReport.photos')}
        {review.photos.length > 0 && ` · ${review.photos.length}`}
      </h2>
      {review.photos.length === 0 ? (
        <p className="muted">{t('reviewReport.noPhotos')}</p>
      ) : (
        <ReportPhotos label={t('reviewReport.photos')} photos={review.photos} caption={caption} />
      )}
    </section>
  )
}

function Answers({
  review,
  filter,
  onFilter,
  marked,
  onMark,
}: {
  review: Review
  filter: Filter
  onFilter: (f: Filter) => void
  marked: Set<string> | null
  onMark: (questionId: string, on: boolean) => void
}) {
  const { t } = useTranslation()
  const { answers, photos } = review
  const changed = useMemo(
    () =>
      review.task.status === 'curator_review'
        ? changedSince(review.lastReturn, answers, photos)
        : new Set<string>(),
    [review, answers, photos],
  )
  const flagged = new Set(review.lastReturn?.question_ids ?? [])
  const categories = new Map(review.categories.map((c) => [c.id, c]))
  // Вопросы без ответа, скрытые условием, не показываем: агент их не видел.
  const answered = (q: FullQuestion) => !!answers[q.id]
  const all = review.sections.flatMap((s) => s.questions).filter(answered)
  const lowCount = all.filter((q) => isLow(q, answers[q.id])).length
  const pass = (q: FullQuestion) =>
    answered(q) && (filter === 'all' || (filter === 'low' && isLow(q, answers[q.id])))

  return (
    <section className="card stack" aria-labelledby="review-answers">
      <h2 id="review-answers" className="agent-label">
        {t('reviewReport.answers')}
      </h2>
      <Segmented
        label={t('reviewReport.filterLabel')}
        value={filter}
        onChange={onFilter}
        options={[
          { value: 'all', label: t('reviewReport.filter.all') },
          { value: 'low', label: t('reviewReport.filter.low', { count: lowCount }) },
        ]}
      />
      {review.sections.map((section, index) => {
        const shown = section.questions.filter(pass)
        if (shown.length === 0) return null
        return (
          <section
            key={section.id}
            className="stack-tight"
            aria-labelledby={`review-s-${section.id}`}
          >
            <h3 id={`review-s-${section.id}`}>
              {index + 1}. {section.title}
            </h3>
            <ul className="review-answers">
              {shown.map((q) => {
                const answer = answers[q.id]
                const result = answerPoints(q, answer)
                const category = categories.get(q.category_id)
                return (
                  <li
                    key={q.id}
                    className={`review-answer${isLow(q, answer) ? ' review-answer-low' : ''}`}
                  >
                    <div className="review-answer-head">
                      {category && <span className="review-code">{category.code}</span>}
                      <span className="review-question">{q.text}</span>
                      <span className="review-points">
                        {result
                          ? `${formatPoints(result.points)} / ${result.max}`
                          : answer?.not_applicable
                            ? t('reviewReport.notApplicable')
                            : t('reviewReport.noAnswer')}
                      </span>
                    </div>
                    {result && <p className="review-option">{result.option.label}</p>}
                    <TimerCounted question={q} marks={review.report.time_marks ?? {}} />
                    {answer?.note?.trim() && <p className="review-note">{answer.note}</p>}
                    {(changed.has(q.id) || flagged.has(q.id)) && (
                      <p className="review-flags">
                        {changed.has(q.id) && (
                          <Badge tone="soft">{t('reviewReport.changed')}</Badge>
                        )}
                        {flagged.has(q.id) && (
                          <Badge tone="sand">{t('reviewReport.flagged')}</Badge>
                        )}
                      </p>
                    )}
                    {marked && (
                      <CheckField
                        label={t('reviewReport.mark')}
                        checked={marked.has(q.id)}
                        onChange={(event) => onMark(q.id, event.target.checked)}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
      {!all.some(pass) && <p className="muted">{t('reviewReport.emptyFilter')}</p>}
    </section>
  )
}

function History({ review }: { review: Review }) {
  const { t } = useTranslation()
  const entries = review.history.filter((e) => e.to_value)
  if (entries.length === 0) return null
  return (
    <section className="card stack-tight" aria-labelledby="review-history">
      <h2 id="review-history" className="agent-label">
        {t('reviewReport.history')}
      </h2>
      <ol className="review-history">
        {entries.map((e, index) => (
          <li key={index}>
            <strong>
              {e.from_value === 'admin_review' && e.to_value === 'curator_review'
                ? t('reviewReport.historyAdminReturn')
                : plain(t)(`reviewReport.historyStatus.${e.to_value}`, {
                    defaultValue: e.to_value,
                  })}
            </strong>
            <span className="muted">
              {[e.actor_name, formatDateTime(e.created_at)].filter(Boolean).join(' · ')}
            </span>
            {e.comment && <span>{e.comment}</span>}
          </li>
        ))}
      </ol>
    </section>
  )
}

function ReturnDialog({
  role,
  questions,
  categories,
  busy,
  comment,
  onComment,
  error: sendError,
  onClose,
  onSend,
}: {
  role: ReviewRole
  questions: FullQuestion[]
  categories: Review['categories']
  busy: boolean
  comment: string
  onComment: (value: string) => void
  error: string | null
  onClose: () => void
  onSend: (comment: string, picked: string[]) => void
}) {
  const { t } = useTranslation()
  const admin = role === 'admin'
  const field = useRef<HTMLTextAreaElement>(null)
  const [picked, setPicked] = useState(() => new Set(questions.map((q) => q.id)))
  const [error, setError] = useState(false)
  const codes = new Map(categories.map((c) => [c.id, c.code]))
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(admin ? 'adminReview.returnTitle' : 'reviewReport.returnTitle')}
      description={t(admin ? 'adminReview.returnText' : 'reviewReport.returnText')}
      actions={
        <>
          <Button variant="light" onClick={onClose}>
            {t('reviewReport.cancel')}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              if (!comment.trim()) {
                setError(true)
                return field.current?.focus()
              }
              onSend(
                comment.trim(),
                questions.filter((q) => picked.has(q.id)).map((q) => q.id),
              )
            }}
          >
            {t('reviewReport.returnSend')}
          </Button>
        </>
      }
    >
      <div className="stack-tight">
        {admin ? null : questions.length === 0 ? (
          <p className="muted">{t('reviewReport.returnNone')}</p>
        ) : (
          questions.map((q) => (
            <CheckField
              key={q.id}
              checked={picked.has(q.id)}
              label={`${codes.get(q.category_id) ?? ''} · ${q.text}`}
              onChange={(event) =>
                setPicked((prev) => {
                  const next = new Set(prev)
                  if (event.target.checked) next.add(q.id)
                  else next.delete(q.id)
                  return next
                })
              }
            />
          ))
        )}
        <TextAreaField
          label={t(admin ? 'adminReview.returnComment' : 'reviewReport.returnComment')}
          hint={t('reviewReport.returnCommentHint')}
          error={error ? t('reviewReport.returnCommentRequired') : undefined}
          ref={field}
          value={comment}
          onChange={(event) => {
            onComment(event.target.value)
            if (event.target.value.trim()) setError(false)
          }}
        />
        {sendError && (
          <p className="auth-notice auth-notice-error" role="alert">
            {sendError}
          </p>
        )}
      </div>
    </Dialog>
  )
}
