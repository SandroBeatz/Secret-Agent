import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { TextAreaField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Segmented } from '../../components/Segmented'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
import {
  checkVisitForm,
  continueSection,
  lastSection,
  needsNote,
  progress,
  rememberSection,
  visitRow,
  timeOf,
  type Answer,
  type Visit,
} from '../../lib/visit'
import type { FullQuestion } from '../../lib/questionnaires'
import {
  draftOf,
  photoQuestions,
  queueVisit,
  retryRejected,
  uploadProgress,
  type SyncState,
} from '../../lib/offline'
import type { PhotoRef } from '../../lib/photos'
import type { TimeMarks } from '../../lib/timeMarks'
import { QuestionPhotos } from './QuestionPhotos'
import { ReturnedCard } from './ReturnedCard'
import { TimeMarksCard, TimerHint } from './TimeMarks'
import { EDITABLE, useVisit } from './useVisit'

// Заполнение опросника агентом (#20): начало визита, разделы с прогрессом, вопросы раздела.

function useTaskId() {
  const { id = '' } = useParams()
  return id
}

/** Шапка экранов визита: назад, место и заголовок. */
export function VisitHeader({
  back,
  visit,
  title,
  aside,
}: {
  back: string
  visit: Visit | null
  title: string
  aside?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <>
      <header className="page-header visit-header">
        <Link className="round-link" to={back} aria-label={t('visit.back')}>
          <Icon name="back" />
        </Link>
        <div className="page-title">
          {visit && (
            <p className="muted">
              {t('visit.place', { brand: visit.task.brand_name, address: visit.task.address })}
            </p>
          )}
          <h1 id="visit-title" tabIndex={-1}>
            {title}
          </h1>
        </div>
      </header>
      {/* Статус сохранения — своей строкой: в шапке он сжимает заголовок. */}
      {aside}
    </>
  )
}

/** Загрузка, ошибка и «нельзя заполнять» — общее у всех экранов визита. */
export function VisitGate({
  load,
  reload,
  children,
}: {
  load: ReturnType<typeof useVisit>['load']
  reload: () => Promise<void>
  children: (visit: Visit) => ReactNode
}) {
  const { t } = useTranslation()
  if (load.state === 'loading') return <LoadingState />
  if (load.state === 'error') {
    if (load.error === 'not_found')
      return (
        <section className="card">
          <EmptyState
            icon="pin"
            title={t('agentTasks.detail.notFound')}
            text={t('agentTasks.detail.notFoundText')}
          />
        </section>
      )
    return (
      <section className="card">
        <ErrorState
          text={t(`visit.errors.${load.error === 'network' ? 'network' : 'load'}`)}
          onRetry={() => void reload()}
        />
      </section>
    )
  }
  if (!(EDITABLE as readonly string[]).includes(load.visit.task.status)) {
    const review = ['curator_review', 'admin_review'].includes(load.visit.task.status)
    return (
      <div className="stack">
        <p className="auth-notice auth-notice-warn" role="status">
          {t(review ? 'visit.errors.underReview' : 'visit.errors.notEditable')}
        </p>
        <div className="visit-actions">
          <ButtonLink className="visit-main-action" to="/agent">
            {t('submitted.toTasks')}
          </ButtonLink>
        </div>
      </div>
    )
  }
  return <>{children(load.visit)}</>
}

/** Где ответы: на телефоне, отправляются, на сервере, или сервер их не принял. */
export function SaveStatus({
  taskId,
  save,
  online,
}: {
  taskId: string
  save: SyncState
  online: boolean
}) {
  const { t } = useTranslation()
  const reason = draftOf(taskId).rejected
  const progress = uploadProgress(taskId)
  return (
    <div className="visit-status">
      {!online && (
        <p className="auth-notice auth-notice-warn visit-offline" role="status">
          {t('visit.save.offline')}
        </p>
      )}
      {/* Без сети плашка уже говорит, что ответы на телефоне: строку статуса не дублируем. */}
      {progress && (
        <span className="visit-save" role="status">
          {t('photos.uploading', { done: progress.done, total: progress.total })}
        </span>
      )}
      {!progress && online && save !== 'idle' && save !== 'rejected' && (
        <span className={`visit-save visit-save-${save}`} role="status">
          {t(`visit.save.${save}`)}
        </span>
      )}
      {save === 'rejected' && (
        <div className="auth-notice auth-notice-error visit-rejected" role="alert">
          <span>
            {t('visit.save.rejected', {
              reason:
                reason === 'forbidden' || !reason
                  ? t('visit.errors.notEditable')
                  : reason === 'server'
                    ? t('visit.save.serverReason')
                    : t(`assignment.errors.${reason as 'deadline_passed'}`),
            })}
          </span>
          <Button variant="ghost" size="sm" onClick={() => retryRejected(taskId)}>
            {t('visit.save.retry')}
          </Button>
        </div>
      )}
    </div>
  )
}

// ─── Начало визита ────────────────────────────────────────────────────────────

const GUESTS = ['1', '2', '3', '4', '5+'] as const

export function VisitStartPage() {
  const { t } = useTranslation()
  const id = useTaskId()
  const { load, reload } = useVisit(id)
  const visit = load.state === 'ready' ? load.visit : null
  return (
    <>
      <title>{`${t('visit.start.title')} · ${t('app.name')}`}</title>
      <VisitHeader
        back={visit?.report ? `/agent/tasks/${id}/form` : `/agent/tasks/${id}`}
        visit={visit}
        title={t(visit?.report ? 'visit.start.edit' : 'visit.start.title')}
      />
      <VisitGate load={load} reload={reload}>
        {(visit) => <VisitStartForm key={visit.report?.id ?? 'new'} visit={visit} />}
      </VisitGate>
    </>
  )
}

function VisitStartForm({ visit }: { visit: Visit }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const report = visit.report
  const [waiterName, setWaiterName] = useState(report?.waiter_name ?? '')
  const [startedAt, setStartedAt] = useState(timeOf(report?.visit_started_at ?? null))
  const [endedAt, setEndedAt] = useState(timeOf(report?.visit_ended_at ?? null))
  const [guests, setGuests] = useState<number | null>(report?.guests ?? null)
  // Точное число гостей набирается как текст: «1» по пути к «12» не должно превращаться в 5.
  const [guestsText, setGuestsText] = useState(String(report?.guests ?? 5))
  const sections = visit.sections.length
  const questions = visit.sections.reduce((sum, s) => sum + s.questions.length, 0)
  const guestChoice = guests === null ? '' : guests >= 5 ? '5+' : String(guests)
  const problem = checkVisitForm({ waiterName, startedAt, endedAt, guests })

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (problem) return
    // Начало визита пишется на телефон и уходит на сервер, когда есть связь.
    queueVisit(visit, visitRow(report, { waiterName, startedAt, endedAt, guests }))
    // Начало визита уходит из истории: «назад» с разделов ведёт к заданию.
    void navigate(`/agent/tasks/${visit.task.id}/form`, { replace: !report })
  }

  return (
    <form className="stack-section visit-start" onSubmit={submit} noValidate>
      <section className="card stack">
        <TextField
          label={t('visit.start.waiter')}
          hint={t('visit.start.waiterHint')}
          value={waiterName}
          autoComplete="off"
          maxLength={200}
          onChange={(event) => setWaiterName(event.target.value)}
        />
        <div className="visit-times">
          <TextField
            label={t('visit.start.startedAt')}
            type="time"
            value={startedAt}
            onChange={(event) => setStartedAt(event.target.value)}
          />
          <TextField
            label={t('visit.start.endedAt')}
            type="time"
            value={endedAt}
            error={problem === 'time_order' ? t('visit.start.timeOrder') : undefined}
            onChange={(event) => setEndedAt(event.target.value)}
          />
        </div>
        <Segmented
          label={t('visit.start.guests')}
          value={guestChoice}
          block
          options={GUESTS.map((value) => ({ value, label: value }))}
          onChange={(value) => {
            const count = value === '5+' ? Math.max(guests ?? 0, 5) : Number(value)
            setGuests(count)
            setGuestsText(String(count))
          }}
        />
        {guests !== null && guests >= 5 && (
          <TextField
            label={t('visit.start.guestsMore')}
            hint={t('visit.start.guestsHint')}
            type="number"
            inputMode="numeric"
            min={5}
            max={100}
            value={guestsText}
            onChange={(event) => {
              setGuestsText(event.target.value)
              const value = Math.round(Number(event.target.value))
              if (Number.isFinite(value) && value >= 5) setGuests(Math.min(value, 100))
            }}
            onBlur={() => setGuestsText(String(guests))}
          />
        )}
      </section>
      <section className="card stack-tight">
        <p className="visit-summary">
          {t('visit.start.summary', {
            count: questions,
            sections: t('visit.start.sections', { count: sections }),
          })}
        </p>
        <p className="muted">{t('visit.start.note')}</p>
      </section>
      <Button type="submit" block>
        {t(report ? 'visit.start.save' : 'visit.start.begin')}
      </Button>
    </form>
  )
}

// ─── Разделы ──────────────────────────────────────────────────────────────────

export function VisitSectionsPage() {
  const { t } = useTranslation()
  const id = useTaskId()
  const { load, reload, save, online, setDetails } = useVisit(id)
  const visit = load.state === 'ready' ? load.visit : null
  return (
    <>
      <title>{`${t('visit.sections.title')} · ${t('app.name')}`}</title>
      <VisitHeader
        back={`/agent/tasks/${id}`}
        visit={visit}
        title={t('visit.sections.title')}
        aside={visit && <SaveStatus taskId={id} save={save} online={online} />}
      />
      <VisitGate load={load} reload={reload}>
        {(visit) => <Sections visit={visit} setDetails={setDetails} />}
      </VisitGate>
    </>
  )
}

function Sections({
  visit,
  setDetails,
}: {
  visit: Visit
  setDetails: ReturnType<typeof useVisit>['setDetails']
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const report = visit.report
  useEffect(() => {
    if (!report) void navigate(`/agent/tasks/${visit.task.id}/visit`, { replace: true })
  }, [report, navigate, visit.task.id])
  const { bySection, total, answered } = progress(
    visit.sections,
    visit.answers,
    photoQuestions(visit),
  )
  if (!report) return null
  const next = continueSection(visit.sections, bySection, lastSection(visit.task.id))
  const all = [...bySection.values()]
  const missing = {
    answers: all.reduce((sum, s) => sum + s.unanswered.length, 0),
    notes: all.reduce((sum, s) => sum + s.notes.length, 0),
    photos: all.reduce((sum, s) => sum + s.photos.length, 0),
  }
  const visitMissing =
    !report.waiter_name || !report.visit_started_at || !report.visit_ended_at || !report.guests
  const base = `/agent/tasks/${visit.task.id}`

  return (
    <div className="stack-section visit-sections">
      <section className="card visit-total">
        <strong aria-hidden="true">{t('visit.sections.progress', { answered, total })}</strong>
        <span className="visually-hidden">
          {t('visit.sections.progressLabel', { answered, total })}
        </span>
        <div className="visit-bar" aria-hidden="true">
          <span style={{ width: `${total ? Math.round((answered / total) * 100) : 0}%` }} />
        </div>
      </section>

      <ReturnedCard visit={visit} />

      <TimeMarksCard
        marks={report.time_marks ?? {}}
        visitStartedAt={report.visit_started_at}
        disabled={!(EDITABLE as readonly string[]).includes(visit.task.status)}
        onChange={(time_marks) => setDetails({ time_marks })}
      />

      <ol className="visit-section-list">
        {visit.sections.map((section, index) => {
          const p = bySection.get(section.id)!
          const complete =
            p.unanswered.length === 0 && p.notes.length === 0 && p.photos.length === 0
          return (
            <li key={section.id}>
              <Link className="card visit-section-link" to={`${base}/form/${section.id}`}>
                <span
                  className={`visit-section-mark${complete ? ' visit-section-done' : ''}`}
                  aria-hidden="true"
                >
                  {complete ? '✓' : index + 1}
                </span>
                <span className="visit-section-text">
                  <strong>{section.title}</strong>
                  <span className="muted">
                    {t('visit.sections.answers', { answered: p.answered, count: p.total })}
                    {p.notes.length > 0 &&
                      ` · ${t('visit.sections.missingNotes', { count: p.notes.length })}`}
                    {p.photos.length > 0 &&
                      ` · ${t('visit.sections.sectionPhotos', { count: p.photos.length })}`}
                  </span>
                </span>
                <Icon name="forward" size={16} />
              </Link>
            </li>
          )
        })}
      </ol>

      {(missing.answers > 0 || missing.notes > 0 || missing.photos > 0 || visitMissing) && (
        <section className="card stack-tight" aria-labelledby="visit-missing">
          <h2 id="visit-missing" className="agent-label">
            {t('visit.sections.missingTitle')}
          </h2>
          <ul className="agent-requirements">
            {missing.answers > 0 && (
              <li>{t('visit.sections.missingAnswers', { count: missing.answers })}</li>
            )}
            {missing.notes > 0 && (
              <li>{t('visit.sections.missingNotes', { count: missing.notes })}</li>
            )}
            {missing.photos > 0 && (
              <li>{t('visit.sections.missingPhotos', { count: missing.photos })}</li>
            )}
            {visitMissing && (
              <li>
                <Link to={`${base}/visit`}>{t('visit.sections.missingVisit')}</Link>
              </li>
            )}
          </ul>
        </section>
      )}

      <div className="visit-actions">
        <ButtonLink variant="light" to={`${base}/visit`}>
          {t('visit.start.edit')}
        </ButtonLink>
        {next ? (
          <ButtonLink to={`${base}/form/${next.id}`}>
            {t('visit.sections.continue', { section: next.title })}
          </ButtonLink>
        ) : (
          <p className="visit-done">{t('visit.sections.done')}</p>
        )}
        <ButtonLink variant={next ? 'light' : 'primary'} to={`${base}/check`}>
          {t('submit.toCheck')}
        </ButtonLink>
      </div>
    </div>
  )
}

// ─── Вопросы раздела ──────────────────────────────────────────────────────────

export function VisitFormPage() {
  const { t } = useTranslation()
  const id = useTaskId()
  const { section: sectionId = '' } = useParams()
  const { load, reload, save, online, setAnswer, persist } = useVisit(id)
  const visit = load.state === 'ready' ? load.visit : null
  const section = visit?.sections.find((s) => s.id === sectionId) ?? null
  useEffect(() => {
    if (section) rememberSection(id, section.id)
  }, [id, section])
  return (
    <>
      <title>{`${section?.title ?? t('visit.sections.title')} · ${t('app.name')}`}</title>
      <VisitHeader
        back={`/agent/tasks/${id}/form`}
        visit={visit}
        title={section?.title ?? t('visit.sections.title')}
        aside={visit && <SaveStatus taskId={id} save={save} online={online} />}
      />
      <VisitGate load={load} reload={reload}>
        {(visit) =>
          !section ? (
            <p className="auth-notice auth-notice-warn">{t('visit.errors.sectionNotFound')}</p>
          ) : (
            <SectionForm
              key={section.id}
              visit={visit}
              sectionId={section.id}
              setAnswer={setAnswer}
              persist={persist}
            />
          )
        }
      </VisitGate>
    </>
  )
}

function SectionForm({
  visit,
  sectionId,
  setAnswer,
  persist,
}: {
  visit: Visit
  sectionId: string
  setAnswer: ReturnType<typeof useVisit>['setAnswer']
  persist: ReturnType<typeof useVisit>['persist']
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const report = visit.report
  useEffect(() => {
    if (!report) void navigate(`/agent/tasks/${visit.task.id}/visit`, { replace: true })
  }, [report, navigate, visit.task.id])
  const { result } = progress(visit.sections, visit.answers)
  const index = visit.sections.findIndex((s) => s.id === sectionId)
  const section = visit.sections[index]
  const next = visit.sections[index + 1] ?? null
  const hidden = new Set(result.hidden)
  const codes = new Map(visit.categories.map((c) => [c.id, c.code]))
  // Номер вопроса — сквозной по опроснику, как в конструкторе.
  const offset = visit.sections.slice(0, index).reduce((sum, s) => sum + s.questions.length, 0)
  const score = result.bySection[sectionId] ?? { points: 0, max: 0 }
  const base = `/agent/tasks/${visit.task.id}`
  const flagged = new Set(
    visit.task.status === 'returned' && visit.returned?.comment === visit.task.return_comment
      ? visit.returned.question_ids
      : [],
  )
  // Переход из списка отмеченных куратором вопросов: сразу к нужному вопросу.
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    const title = document.getElementById(decodeURIComponent(hash.slice(1)))
    if (!title) return
    // Вся карточка в начале экрана, с пометкой куратора; фокус — на вопрос.
    ;(title.closest('section') ?? title).scrollIntoView({ block: 'start' })
    title.setAttribute('tabindex', '-1')
    title.focus({ preventScroll: true })
  }, [hash, sectionId])
  if (!report || !section) return null

  return (
    <div className="stack-section visit-form">
      {section.questions.map((question, i) =>
        hidden.has(question.id) ? null : (
          <QuestionCard
            key={question.id}
            question={question}
            number={offset + i + 1}
            code={codes.get(question.category_id) ?? ''}
            answer={visit.answers[question.id]}
            onChange={(answer, options) => setAnswer(question.id, answer, options)}
            onNoteSave={(answer) => persist(question.id, answer)}
            taskId={visit.task.id}
            photos={visit.photos ?? []}
            flagged={flagged.has(question.id)}
            marks={report.time_marks ?? {}}
          />
        ),
      )}
      <section className="card visit-score">
        <span>{t('visit.form.sectionScore')}</span>
        <span>
          <strong>{score.points}</strong> <span className="muted">/ {score.max}</span>
        </span>
      </section>
      <div className="visit-actions">
        <ButtonLink variant="light" to={`${base}/form`}>
          {t('visit.form.toSections')}
        </ButtonLink>
        {next && <ButtonLink to={`${base}/form/${next.id}`}>{t('visit.form.next')}</ButtonLink>}
      </div>
    </div>
  )
}

function QuestionCard({
  question,
  number,
  code,
  answer,
  onChange,
  onNoteSave,
  taskId,
  photos,
  flagged,
  marks,
}: {
  taskId: string
  photos: PhotoRef[]
  /** Отметки времени визита: по ним вопрос на время предлагает вариант (#43). */
  marks: TimeMarks
  /** Куратор отметил вопрос при возврате (#24). */
  flagged?: boolean
  question: FullQuestion
  number: number
  code: string
  answer: Answer | undefined
  onChange: (answer: Answer, options?: { persist?: boolean }) => void
  /** Записать примечание: во время ввода с задержкой, при уходе из поля и с экрана — сразу. */
  onNoteSave: (answer: Answer) => void
}) {
  const { t } = useTranslation()
  const titleId = `q-${question.id}`
  const current: Answer = answer ?? { option_id: null, not_applicable: false, note: null }
  const noteMissing = needsNote(question, answer)
  const [noteOpen, setNoteOpen] = useState(!!current.note)
  const note = useNoteSaver(onNoteSave)
  const options = [...question.question_options].sort((a, b) => a.position - b.position)
  const withLabels = options.some((o) => o.label)

  return (
    <section className="card stack-tight visit-question" aria-labelledby={titleId}>
      <div className="visit-question-head">
        {code && <Badge tone="sand">{code}</Badge>}
        <span className="muted">
          {t('visit.form.question', { number })}
          {question.photo !== 'none' &&
            ` · ${t(question.photo === 'required' ? 'visit.form.photoRequired' : 'visit.form.photoOptional')}`}
        </span>
        {question.not_applicable !== 'forbidden' && (
          <button
            type="button"
            className={`visit-na${current.not_applicable ? ' visit-na-on' : ''}`}
            aria-pressed={current.not_applicable}
            onClick={() =>
              onChange({
                ...current,
                option_id: null,
                not_applicable: !current.not_applicable,
              })
            }
          >
            {t('visit.form.notApplicable')}
          </button>
        )}
      </div>
      {flagged && (
        <p className="visit-flag">
          <Badge tone="danger">{t('returned.flag')}</Badge>
        </p>
      )}
      <h2 id={titleId} className="visit-question-text">
        {question.text}
      </h2>
      {question.hints.length > 0 && (
        <p className="field-hint">
          {t('visit.form.standard')}: {question.hints.join(' · ')}
        </p>
      )}
      <TimerHint
        question={question}
        marks={marks}
        answer={current}
        onPick={(option_id) => onChange({ ...current, not_applicable: false, option_id })}
      />
      <div
        role="group"
        aria-labelledby={titleId}
        className={`visit-options${withLabels ? ' visit-options-list' : ''}`}
      >
        {options.map((option) => {
          const checked = current.option_id === option.id
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={checked}
              className={`visit-option${checked ? ' visit-option-on' : ''}`}
              onClick={() =>
                onChange({
                  ...current,
                  not_applicable: false,
                  option_id: checked ? null : option.id,
                })
              }
            >
              {withLabels ? (
                <>
                  <span>{option.label || t('visit.form.points', { points: option.points })}</span>
                  <span className="visit-option-points">{option.points}</span>
                </>
              ) : (
                option.points
              )}
            </button>
          )
        })}
      </div>
      {question.photo !== 'none' && (
        <QuestionPhotos
          taskId={taskId}
          questionId={question.id}
          uploaded={photos}
          required={question.photo === 'required'}
        />
      )}
      {noteOpen || noteMissing ? (
        <TextAreaField
          label={t('visit.form.note')}
          rows={2}
          value={current.note ?? ''}
          hint={
            question.note_required_below !== null
              ? t('visit.form.noteRequired', { points: question.note_required_below })
              : undefined
          }
          error={noteMissing ? t('visit.form.noteMissing') : undefined}
          onChange={(event) => {
            const answer = { ...current, note: event.target.value }
            onChange(answer, { persist: false })
            note.schedule(answer)
          }}
          onBlur={note.flush}
        />
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className="visit-note-add"
          onClick={() => setNoteOpen(true)}
        >
          + {t('visit.form.note')}
        </Button>
      )}
    </section>
  )
}

const NOTE_DELAY = 800

/**
 * Примечание сохраняется, пока его печатают (после паузы), при уходе из поля, при уходе
 * с экрана и когда страницу прячут (жест «назад», сворачивание): blur в этих случаях
 * не приходит.
 */
function useNoteSaver(save: (answer: Answer) => void) {
  const pending = useRef<Answer | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  }, [save])

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    const answer = pending.current
    pending.current = null
    if (answer) saveRef.current(answer)
  }, [])

  const schedule = useCallback(
    (answer: Answer) => {
      pending.current = answer
      clearTimeout(timer.current)
      timer.current = setTimeout(flush, NOTE_DELAY)
    },
    [flush],
  )

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hide)
      flush()
    }
  }, [flush])

  return { schedule, flush }
}
