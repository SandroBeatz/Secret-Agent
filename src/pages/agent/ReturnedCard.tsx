import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Badge } from '../../components/Badge'
import { ButtonLink } from '../../components/Button'
import { formatDateTime, formatPoints } from '../../lib/format'
import { answerPoints } from '../../lib/review'
import type { Visit } from '../../lib/visit'

/** Возврат на доработку (#24): комментарий куратора и отмеченные вопросы с текущими ответами. */
export function ReturnedCard({ visit }: { visit: Visit }) {
  const { t } = useTranslation()
  const comment = visit.task.return_comment ?? visit.returned?.comment
  // Возврат без снимка (прямой change_assignment): старые отметки к нему не относятся.
  const back = visit.returned && visit.returned.comment === comment ? visit.returned : null
  if (visit.task.status !== 'returned' || !comment) return null
  const base = `/agent/tasks/${visit.task.id}`
  const codes = new Map(visit.categories.map((c) => [c.id, c.code]))
  const flagged = new Set(back?.question_ids ?? [])
  const items = visit.sections.flatMap((s) =>
    s.questions.filter((q) => flagged.has(q.id)).map((q) => ({ section: s, question: q })),
  )
  const name = visit.task.curator_name
  const date = back ? formatDateTime(back.created_at) : null
  return (
    <section className="card stack-tight returned-card" aria-labelledby="returned-title">
      <div className="returned-head">
        <h2 id="returned-title">{t('returned.title')}</h2>
        <Badge tone="sand">{t('agentTasks.status.returned')}</Badge>
      </div>
      {date && (
        <p className="muted">
          {name ? t('returned.from', { name, date }) : t('returned.fromNoName', { date })}
        </p>
      )}
      <blockquote className="returned-comment">{comment}</blockquote>
      {items.length > 0 && (
        <>
          <h3 className="agent-label">{t('returned.questions')}</h3>
          <ul className="returned-list">
            {items.map(({ section, question }) => {
              const answer = visit.answers[question.id]
              const result = answerPoints(question, answer)
              return (
                <li key={question.id}>
                  <Link to={`${base}/form/${section.id}#q-${question.id}`}>
                    <span className="review-code">{codes.get(question.category_id) ?? ''}</span>
                    <span className="returned-question">
                      <strong>{question.text}</strong>
                      {result?.option.label && (
                        <span className="muted">
                          {t('returned.now', { answer: result.option.label })}
                        </span>
                      )}
                    </span>
                    {result && (
                      <span className="review-points">
                        {formatPoints(result.points)} / {result.max}
                      </span>
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {items[0] && (
        <ButtonLink block to={`${base}/form/${items[0].section.id}#q-${items[0].question.id}`}>
          {t('returned.fix')}
        </ButtonLink>
      )}
    </section>
  )
}
