import { useTranslation } from 'react-i18next'
import { Badge } from '../../components/Badge'
import { Skeleton } from '../../components/Skeleton'
import {
  fewData,
  LOW_PERCENT,
  MIN_REPORTS,
  type QuestionScore,
  type TrendPoint,
} from '../../lib/analytics'
import { formatPercent, formatPeriodShort, formatPeriodYear } from '../../lib/format'

// Части экранов аналитики, общие для дашборда сети и карточки локации.

const PROBLEMS = 5

export function Problems({
  questions,
  title,
  lead,
}: {
  questions: QuestionScore[]
  title: string
  lead?: string
}) {
  const { t } = useTranslation()
  // Вопросы, где кто-то недобрал: на 100% проседать нечему.
  const worst = questions.filter((q) => q.percent !== null && q.percent < 100).slice(0, PROBLEMS)
  if (worst.length === 0) return null
  return (
    <section className="card dashboard-card" aria-labelledby="problems-title">
      <h2 id="problems-title">{title}</h2>
      {lead && <p className="muted small">{lead}</p>}
      <ul className="dashboard-problems" role="list">
        {worst.map((q) => (
          <li key={q.lineage_id} className="dashboard-problem">
            <Badge>{q.category_code}</Badge>
            <span className="dashboard-problem-text">
              {q.question_text}
              {q.low_locations > 0 && q.locations > 1 && (
                <span className="muted small">
                  {t('dashboard.problemLow', { low: q.low_locations, count: q.locations })}
                </span>
              )}
              {fewData(q.answers) && (
                <span className="muted small">
                  {t('dashboard.fewData', { count: q.answers, min: MIN_REPORTS })}
                </span>
              )}
            </span>
            <span
              className={
                q.percent !== null && q.percent < LOW_PERCENT
                  ? 'dashboard-problem-value is-low'
                  : 'dashboard-problem-value'
              }
            >
              {formatPercent(q.percent)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Trend({ points, title }: { points: TrendPoint[]; title: string }) {
  const { t } = useTranslation()
  // Одна точка ничего не говорит о динамике.
  if (points.filter((p) => p.percent !== null).length < 2) return null
  const last = points.at(-1)!
  return (
    <section className="card dashboard-card" aria-labelledby="trend-title">
      <div className="dashboard-card-head">
        <h2 id="trend-title">{title}</h2>
        <span className="muted small">{t('dashboard.trendLead')}</span>
      </div>
      <ul className="dashboard-bars dashboard-trend" role="list">
        {points.map((p) => {
          const label = formatPeriodShort(p.starts_on)
          const isLast = p === last
          return (
            <li
              key={p.period_id}
              className="dashboard-bar"
              aria-label={
                p.percent === null
                  ? t('dashboard.trendEmpty', { period: formatPeriodYear(p.starts_on, p.ends_on) })
                  : t('dashboard.trendPoint', {
                      period: formatPeriodYear(p.starts_on, p.ends_on),
                      percent: formatPercent(p.percent),
                    })
              }
            >
              <span
                className={isLast ? 'dashboard-bar-value strong-badge' : 'dashboard-bar-value'}
                aria-hidden="true"
              >
                {formatPercent(p.percent)}
              </span>
              <span
                className={[
                  'dashboard-bar-fill',
                  isLast && 'is-best',
                  p.percent === null && 'is-empty',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ height: `${Math.max(4, p.percent ?? 0)}%` }}
                aria-hidden="true"
              />
              <span className={isLast ? 'small strong' : 'muted small'} aria-hidden="true">
                {label}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Столбики без данных: подпись значения, столбик и подпись снизу. */
export function BarsSkeleton({ heights, trend }: { heights: number[]; trend?: boolean }) {
  return (
    <ul className={trend ? 'dashboard-bars dashboard-trend' : 'dashboard-bars'}>
      {heights.map((height, index) => (
        <li key={index} className="dashboard-bar">
          <span className="dashboard-bar-value">
            <Skeleton width={32} />
          </span>
          <Skeleton shape="block" className="dashboard-bar-fill" style={{ height: `${height}%` }} />
          <span className="muted small">
            <Skeleton width={28} />
          </span>
        </li>
      ))}
    </ul>
  )
}

export function TrendSkeleton({ title, bars }: { title: string; bars: number[] }) {
  const { t } = useTranslation()
  return (
    <section className="card dashboard-card">
      <div className="dashboard-card-head">
        <h2>{title}</h2>
        <span className="muted small">{t('dashboard.trendLead')}</span>
      </div>
      <BarsSkeleton heights={bars} trend />
    </section>
  )
}

export function ProblemsSkeleton({
  title,
  lead,
  rows,
}: {
  title: string
  lead?: string
  rows: number
}) {
  return (
    <section className="card dashboard-card">
      <h2>{title}</h2>
      {lead && <p className="muted small">{lead}</p>}
      <ul className="dashboard-problems">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="dashboard-problem">
            <Skeleton shape="box" className="badge" width={36} />
            <span className="dashboard-problem-text">
              <Skeleton width={i % 2 ? '55%' : '70%'} />
              <span className="muted small">
                <Skeleton width={120} />
              </span>
            </span>
            <span className="dashboard-problem-value">
              <Skeleton width={32} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
