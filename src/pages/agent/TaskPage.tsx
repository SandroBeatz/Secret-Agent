import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { Icon } from '../../components/Icon'
import { Skeleton, SkeletonLines, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
import { lastDay, loadAgentTask, type AgentTask, type AgentTasksError } from '../../lib/agentTasks'
import { changeAssignment } from '../../lib/assignments'
import { formatMoney } from '../../lib/format'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  loadVersionContent,
  type FullSection,
  type QuestionnaireError,
} from '../../lib/questionnaires'
import { DeclineDialog } from './DeclineDialog'

/** Карточка задания (#19): что и где проверить, требования, опросник до визита, принять или отказаться. */
export function TaskPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const taskQuery = useQuery<AgentTask | null, LoadError<AgentTasksError>>({
    queryKey: queryKeys.agentTasks.detail(id),
    queryFn: () => unwrap(loadAgentTask(id)),
    // Как и список: черновик и отправка без сети меняют задание мимо кэша.
    refetchOnMount: 'always',
  })
  const load = viewOf(taskQuery)
  const reload = () => queryClient.invalidateQueries({ queryKey: queryKeys.agentTasks.all })
  // Опросник для чтения грузится по кнопке и остаётся в кэше: повторное открытие — сразу.
  const [reading, setReading] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const request = useRef(crypto.randomUUID())
  const declineButton = useRef<HTMLButtonElement>(null)

  const task = load.state === 'ready' ? load.data : null
  const contentQuery = useQuery<FullSection[], LoadError<QuestionnaireError>>({
    queryKey: queryKeys.questionnaires.version(task?.questionnaire_version_id ?? ''),
    queryFn: () => unwrap(loadVersionContent(task!.questionnaire_version_id)),
    enabled: reading && !!task,
    // Опубликованная версия опросника не меняется.
    staleTime: Infinity,
  })
  const content = !reading ? { state: 'closed' as const } : viewOf(contentQuery)

  function toggleQuestionnaire() {
    if (!task) return
    if (content.state === 'ready' || content.state === 'loading') return setReading(false)
    setReading(true)
    // После ошибки — новая попытка.
    if (contentQuery.isError) void contentQuery.refetch()
  }

  async function accept() {
    if (!task) return
    setBusy(true)
    setError(null)
    const result = await changeAssignment(task.id, 'accept', { request: request.current })
    setBusy(false)
    if (result.error) {
      setError(t(`assignment.errors.${result.error}`))
      // Задание изменилось (просрочено, переназначено): показываем, каким оно стало.
      if (result.error !== 'network') await reload()
      return
    }
    setNotice(t('agentTasks.detail.accepted'))
    await reload()
    requestAnimationFrame(() => document.getElementById('task-title')?.focus())
  }

  return (
    <>
      <title>{`${task ? task.brand_name : t('nav.tasks')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <Link className="round-link" to="/agent" aria-label={t('agentTasks.detail.back')}>
          <Icon name="back" />
        </Link>
        <div className="page-title">
          {!task && load.state === 'loading' && (
            <p className="muted">
              <Skeleton width={170} />
            </p>
          )}
          {task && (
            <p className="muted">
              {!task.deadline
                ? t(`agentTasks.status.${task.status as 'accepted'}`)
                : task.status === 'assigned'
                  ? t('agentTasks.detail.newUntil', { date: lastDay(task.deadline) })
                  : t('agentTasks.detail.taskUntil', {
                      status: t(`agentTasks.status.${task.status as 'accepted'}`),
                      date: lastDay(task.deadline),
                    })}
            </p>
          )}
          <h1 id="task-title" tabIndex={-1}>
            {task ? (
              t('agentTasks.detail.place', { brand: task.brand_name, address: task.address })
            ) : load.state === 'loading' ? (
              <>
                <span className="visually-hidden">{t('agentTasks.title')}</span>
                <Skeleton width="75%" />
              </>
            ) : (
              t('agentTasks.title')
            )}
          </h1>
        </div>
      </header>

      {load.state === 'loading' && <TaskSkeleton />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(`agentTasks.errors.${load.error === 'network' ? 'network' : 'load'}`)}
            onRetry={() => void taskQuery.refetch()}
          />
        </section>
      )}
      {load.state === 'ready' && !task && (
        <section className="card">
          <EmptyState
            icon="pin"
            title={t('agentTasks.detail.notFound')}
            text={t('agentTasks.detail.notFoundText')}
          />
        </section>
      )}

      {task && (
        <div className="stack-section agent-detail">
          {notice && (
            <p className="auth-notice auth-notice-info" role="status">
              {notice}
            </p>
          )}

          <section className="card stack-tight">
            <dl className="agent-facts">
              <div>
                <dt>{t('agentTasks.checkLimit')}</dt>
                <dd>{formatMoney(task.check_limit)}</dd>
              </div>
              <div>
                <dt>{t('agentTasks.questions')}</dt>
                <dd>{task.questions}</dd>
              </div>
            </dl>
            <p className="agent-address">
              <Icon name="pin" size={16} />
              <span>
                {t('agentTasks.detail.city', { city: task.city_name, address: task.address })}
              </span>
            </p>
          </section>

          {task.requirements.length > 0 && (
            <section className="card stack-tight" aria-labelledby="task-requirements">
              <h2 id="task-requirements" className="agent-label">
                {t('agentTasks.requirements')}
              </h2>
              <ul className="agent-requirements">
                {task.requirements.map((text, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
            </section>
          )}

          {task.status === 'returned' && task.return_comment && (
            <p className="auth-notice auth-notice-warn">
              {t('agentTasks.returned', { comment: task.return_comment })}
            </p>
          )}
          {task.status === 'overdue' && (
            <p className="auth-notice auth-notice-warn">{t('agentTasks.overdueText')}</p>
          )}

          <section className="card stack-tight" aria-labelledby="task-check">
            <h2 id="task-check" className="agent-label">
              {t('agentTasks.detail.check')}
            </h2>
            <p>{t('agentTasks.detail.checkText')}</p>
            <Button
              variant="secondary"
              aria-expanded={content.state !== 'closed'}
              aria-controls="task-questionnaire"
              onClick={toggleQuestionnaire}
            >
              {t(
                content.state === 'closed' || content.state === 'error'
                  ? 'agentTasks.detail.readQuestionnaire'
                  : 'agentTasks.detail.hideQuestionnaire',
              )}
            </Button>
            <div id="task-questionnaire">
              {content.state === 'loading' && <LoadingState />}
              {content.state === 'error' && (
                <p className="auth-notice auth-notice-error" role="alert">
                  {t('agentTasks.detail.questionnaireError')}
                </p>
              )}
              {content.state === 'ready' && <Questionnaire sections={content.data} />}
            </div>
          </section>

          {(task.status === 'accepted' ||
            task.status === 'in_progress' ||
            task.status === 'returned') && (
            <ButtonLink
              block
              to={`/agent/tasks/${task.id}/${task.status === 'accepted' ? 'visit' : 'form'}`}
            >
              {t(
                task.status === 'accepted'
                  ? 'agentTasks.detail.startVisit'
                  : task.status === 'returned'
                    ? 'returned.fix'
                    : 'agentTasks.detail.continueVisit',
              )}
            </ButtonLink>
          )}

          {error && (
            <p className="auth-notice auth-notice-error" role="alert">
              {error}
            </p>
          )}

          {task.status === 'accepted' && (
            <div className="agent-detail-actions">
              <Button ref={declineButton} variant="light" onClick={() => setDeclining(true)}>
                {t('agentTasks.decline')}
              </Button>
            </div>
          )}
          {task.status === 'assigned' && (
            <div className="agent-detail-actions">
              <Button
                ref={declineButton}
                variant="light"
                disabled={busy}
                onClick={() => setDeclining(true)}
              >
                {t('agentTasks.decline')}
              </Button>
              <Button loading={busy} disabled={busy} onClick={() => void accept()}>
                {t('agentTasks.accept')}
              </Button>
            </div>
          )}
        </div>
      )}

      {declining && task && (
        <DeclineDialog
          task={task}
          onClose={() => {
            setDeclining(false)
            requestAnimationFrame(() => declineButton.current?.focus())
          }}
          onStale={() => void reload()}
          onDone={() => {
            void reload()
            navigate('/agent', { state: { notice: t('agentTasks.declineDialog.done') } })
          }}
        />
      )}
    </>
  )
}

/** Пока задание грузится: факты, требования, проверка опросника и главная кнопка. */
function TaskSkeleton() {
  return (
    <SkeletonRegion className="stack-section agent-detail">
      <section className="card stack-tight">
        <dl className="agent-facts">
          {[0, 1].map((i) => (
            <div key={i}>
              <dt>
                <Skeleton width={80} />
              </dt>
              <dd>
                <Skeleton width={i ? 40 : 100} />
              </dd>
            </div>
          ))}
        </dl>
        <p className="agent-address">
          <Skeleton shape="circle" width={16} />
          <Skeleton width="55%" />
        </p>
      </section>
      <section className="card stack-tight">
        <p className="agent-label">
          <Skeleton width={150} />
        </p>
        <ul className="agent-requirements">
          <li>
            <Skeleton width="65%" />
          </li>
          <li>
            <Skeleton width="40%" />
          </li>
        </ul>
      </section>
      <section className="card stack-tight">
        <p className="agent-label">
          <Skeleton width={170} />
        </p>
        <p>
          <SkeletonLines widths={['95%', '90%', '55%']} />
        </p>
        <Skeleton shape="box" className="btn btn-md" />
        <div />
      </section>
      <Skeleton shape="box" className="btn btn-md btn-block" />
    </SkeletonRegion>
  )
}

/** Опросник для чтения до визита: разделы, вопросы, варианты, стандарты. Без баллов. */
function Questionnaire({ sections }: { sections: FullSection[] }) {
  const { t } = useTranslation()
  return (
    <div className="stack agent-questionnaire">
      {sections.map((section, index) => (
        <section key={section.id} className="stack-tight" aria-labelledby={`aq-${section.id}`}>
          <h3 id={`aq-${section.id}`}>
            {index + 1}. {section.title}
          </h3>
          <ol className="agent-questions">
            {section.questions.map((question) => (
              <li key={question.id} className="stack-tight">
                <span>{question.text}</span>
                {question.question_options.some((o) => o.label) && (
                  <span className="field-hint">
                    {question.question_options
                      .map((o) => o.label)
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
                {question.hints.length > 0 && (
                  <span className="field-hint">
                    {t('agentTasks.detail.hints')}: {question.hints.join(' · ')}
                  </span>
                )}
                {question.photo !== 'none' && (
                  <span>
                    <Badge tone="sand">
                      {t(
                        question.photo === 'required'
                          ? 'agentTasks.detail.photoRequired'
                          : 'agentTasks.detail.photoLowScore',
                      )}
                    </Badge>
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}
