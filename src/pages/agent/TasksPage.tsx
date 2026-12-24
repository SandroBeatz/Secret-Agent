import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useTranslation } from 'react-i18next'
import { PushPrompt } from '../common/PushPrompt'
import { Badge } from '../../components/Badge'
import { Button, ButtonLink } from '../../components/Button'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import {
  daysLeft,
  groupTasks,
  nearestDeadline,
  lastDay,
  loadAgentTasks,
  type AgentTask,
  type AgentTaskGroup,
  type AgentTasksError,
} from '../../lib/agentTasks'
import { useAuth } from '../../lib/auth'
import { pendingCount, prefetchVisits, rejectedTasks, useOffline } from '../../lib/offline'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import { loadVisit } from '../../lib/visit'
import { formatMoney, formatPeriod } from '../../lib/format'
import { DeclineDialog } from './DeclineDialog'

interface Tasks {
  tasks: AgentTask[]
  offline: boolean
}

async function fetchTasks(): Promise<Tasks> {
  const result = await loadAgentTasks()
  const tasks = await unwrap(result)
  // Опросники заданий в работе — на телефон, пока есть сеть.
  if (!result.offline) void prefetchVisits(tasks, loadVisit)
  return { tasks, offline: !!result.offline }
}

const ORDER: readonly AgentTaskGroup[] = ['current', 'new', 'overdue', 'review']

/** Мои задания (#19): текущее с прогрессом, новые, на проверке, просроченные. */
export function TasksPage() {
  const { t } = useTranslation()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const query = useQuery<Tasks, LoadError<AgentTasksError>>({
    queryKey: queryKeys.agentTasks.list(),
    queryFn: fetchTasks,
    // Черновики и отправка без сети (src/lib/offline.ts) меняют задания мимо кэша: при заходе
    // на экран — всегда свежий список (из кэша сразу, следом с сервера или с телефона).
    refetchOnMount: 'always',
  })
  const load = viewOf(query)
  const reload = () => queryClient.invalidateQueries({ queryKey: queryKeys.agentTasks.all })
  const [declining, setDeclining] = useState<AgentTask | null>(null)
  // Сообщение с карточки задания (например, после отказа).
  const location = useLocation()
  const navigate = useNavigate()
  const [notice, setNotice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  )
  // Сообщение показано: убираем его из истории, иначе оно вернётся после обновления страницы.
  useEffect(() => {
    if ((location.state as { notice?: string } | null)?.notice)
      void navigate('.', { replace: true, state: null })
  }, [location.state, navigate])
  const opener = useRef<HTMLElement | null>(null)

  const { online } = useOffline()
  const pending = pendingCount()
  const rejected = rejectedTasks()
  const name = auth.status === 'signedIn' ? auth.account.fullName.split(' ')[0] : ''
  const tasks = load.state === 'ready' ? load.data.tasks : []
  const groups = groupTasks(tasks)
  // Период и дни до срока — по ближайшему заданию, которое ещё надо сдать.
  const next = nearestDeadline(tasks)

  return (
    <>
      <title>{`${t('nav.tasks')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          {name && <p className="muted">{t('agentTasks.hello', { name })}</p>}
          <h1 id="tasks-title" tabIndex={-1}>
            {t('agentTasks.title')}
          </h1>
        </div>
      </header>

      <PushPrompt />

      {load.state === 'loading' && <TasksSkeleton />}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(`agentTasks.errors.${load.error === 'network' ? 'network' : 'load'}`)}
            onRetry={() => void query.refetch()}
          />
        </section>
      )}

      {load.state === 'ready' && (
        <div className="stack-section">
          {notice && (
            <p className="auth-notice auth-notice-info" role="status">
              {notice}
            </p>
          )}
          {(load.data.offline || !online) && (
            <p className="auth-notice auth-notice-warn" role="status">
              {t('agentTasks.offline')}
            </p>
          )}
          {rejected.length > 0 && (
            <p className="auth-notice auth-notice-error" role="alert">
              {t('agentTasks.rejected')}{' '}
              {rejected.map((id) => {
                const task = tasks.find((x) => x.id === id)
                return (
                  <Link key={id} to={`/agent/tasks/${id}/form`}>
                    {task ? `${task.brand_name}, ${task.address}` : t('agentTasks.title')}
                  </Link>
                )
              })}
            </p>
          )}
          {pending > 0 && (
            <p className="muted" role="status">
              {t('agentTasks.pending', { count: pending })}
            </p>
          )}
          {next && (
            <p className="agent-period">
              <span>
                {t('agentTasks.period', {
                  period: formatPeriod(next.period_starts_on, next.period_ends_on),
                })}
              </span>
              <Badge tone="sand">
                <DaysLeft deadline={next.deadline!} />
              </Badge>
            </p>
          )}

          {tasks.length === 0 && (
            <section className="card">
              <EmptyState
                icon="pin"
                title={t('agentTasks.empty')}
                text={t('agentTasks.emptyText')}
              />
            </section>
          )}

          {ORDER.filter((g) => groups[g].length > 0).map((group) => (
            <section key={group} className="stack-tight" aria-labelledby={`tasks-${group}`}>
              <h2 id={`tasks-${group}`} className="agent-group">
                {t(`agentTasks.groups.${group}`)}
              </h2>
              <ul className="agent-tasks">
                {groups[group].map((task) => (
                  <li key={task.id}>
                    <TaskCard
                      task={task}
                      big={group === 'current'}
                      onDecline={(from) => {
                        opener.current = from
                        setNotice(null)
                        setDeclining(task)
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {declining && (
        <DeclineDialog
          task={declining}
          onStale={() => void reload()}
          onClose={() => {
            setDeclining(null)
            requestAnimationFrame(() => opener.current?.focus())
          }}
          onDone={() => {
            setDeclining(null)
            setNotice(t('agentTasks.declineDialog.done'))
            void reload().then(() =>
              requestAnimationFrame(() => document.getElementById('tasks-title')?.focus()),
            )
          }}
        />
      )}
    </>
  )
}

/** Пока задания грузятся: период, текущее задание и два новых — как на готовом экране. */
function TasksSkeleton() {
  return (
    <SkeletonRegion className="stack-section">
      <p className="agent-period">
        <span>
          <Skeleton width={150} />
        </span>
        <Skeleton shape="box" className="badge" width={112} />
      </p>
      <section className="stack-tight">
        <h2 className="agent-group">
          <Skeleton width={150} />
        </h2>
        <ul className="agent-tasks">
          <li>
            <TaskCardSkeleton big />
          </li>
        </ul>
      </section>
      <section className="stack-tight">
        <h2 className="agent-group">
          <Skeleton width={70} />
        </h2>
        <ul className="agent-tasks">
          <li>
            <TaskCardSkeleton />
          </li>
          <li>
            <TaskCardSkeleton />
          </li>
        </ul>
      </section>
    </SkeletonRegion>
  )
}

/** Карточка задания без данных: те же блоки, что у TaskCard. Используется и в офлайн-визите. */
export function TaskCardSkeleton({ big = false }: { big?: boolean }) {
  return (
    <article className={big ? 'card agent-task agent-task-current' : 'card agent-task'}>
      <div className="agent-task-head">
        <div>
          <h3 className="agent-task-brand">
            <Skeleton width={110} />
          </h3>
          <p className="muted">
            <Skeleton width={130} />
          </p>
        </div>
        <Skeleton shape="box" className="badge" width={big ? 72 : 100} />
      </div>
      {big && (
        <dl className="agent-facts">
          {[0, 1].map((i) => (
            <div key={i}>
              <dt>
                <Skeleton width={80} />
              </dt>
              <dd>
                <Skeleton width={90} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {big && (
        <div className="stack-tight">
          <p className="agent-label">
            <Skeleton width={150} />
          </p>
          <ul className="agent-requirements">
            <li>
              <Skeleton width="70%" />
            </li>
            <li>
              <Skeleton width="45%" />
            </li>
          </ul>
        </div>
      )}
      <div className="agent-task-actions">
        {!big && <Skeleton shape="box" className="btn btn-md" />}
        <Skeleton shape="box" className="btn btn-md" />
      </div>
    </article>
  )
}

export function DaysLeft({ deadline }: { deadline: string }) {
  const { t } = useTranslation()
  // Время берём один раз при показе: на экране не нужен тикающий счётчик.
  const [now] = useState(() => Date.now())
  const days = daysLeft(deadline, now)
  if (days <= 0) return <>{t('agentTasks.status.overdue')}</>
  if (days === 1) return <>{t('agentTasks.today')}</>
  return <>{t('agentTasks.daysLeft', { count: days - 1 })}</>
}

function TaskCard({
  task,
  big,
  onDecline,
}: {
  task: AgentTask
  big: boolean
  onDecline: (from: HTMLElement) => void
}) {
  const { t } = useTranslation()
  const place = t('agentTasks.detail.place', { brand: task.brand_name, address: task.address })
  return (
    <article className={big ? 'card agent-task agent-task-current' : 'card agent-task'}>
      <div className="agent-task-head">
        <div>
          <h3 className="agent-task-brand">{task.brand_name}</h3>
          <p className="muted">{task.address}</p>
        </div>
        <Badge
          tone={task.status === 'assigned' ? 'new' : task.status === 'overdue' ? 'danger' : 'soft'}
        >
          {task.status === 'assigned' && task.deadline
            ? t('agentTasks.until', { date: lastDay(task.deadline) })
            : t(`agentTasks.status.${task.status as 'accepted'}`)}
        </Badge>
      </div>

      {big && (
        <dl className="agent-facts">
          <div>
            <dt>{t('agentTasks.checkLimit')}</dt>
            <dd>{formatMoney(task.check_limit)}</dd>
          </div>
          <div>
            <dt>{t('agentTasks.questionnaire')}</dt>
            <dd>{t('agentTasks.progress', { answered: task.answered, total: task.questions })}</dd>
          </div>
        </dl>
      )}
      {big && task.requirements.length > 0 && (
        <div className="stack-tight">
          <h4 className="agent-label">{t('agentTasks.requirements')}</h4>
          <ul className="agent-requirements">
            {task.requirements.map((text, index) => (
              <li key={index}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      {task.status === 'returned' && task.return_comment && (
        <p className="agent-warn">{t('agentTasks.returned', { comment: task.return_comment })}</p>
      )}
      {task.status === 'overdue' && <p className="agent-warn">{t('agentTasks.overdueText')}</p>}
      {(task.status === 'curator_review' || task.status === 'admin_review') && (
        <p className="muted">{t('agentTasks.reviewText')}</p>
      )}

      <div className="agent-task-actions">
        {task.status === 'assigned' && (
          <Button
            variant="light"
            aria-label={t('agentTasks.declineLabel', { place })}
            onClick={(event) => onDecline(event.currentTarget)}
          >
            {t('agentTasks.decline')}
          </Button>
        )}
        <ButtonLink
          to={`/agent/tasks/${task.id}`}
          variant={big || task.status === 'assigned' ? 'primary' : 'secondary'}
          aria-label={t('agentTasks.openLabel', { place })}
        >
          {t('agentTasks.open')}
        </ButtonLink>
      </div>
    </article>
  )
}
