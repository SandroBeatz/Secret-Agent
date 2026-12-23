import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/Button'
import { Dialog } from '../../../components/Dialog'
import { CheckField } from '../../../components/Field'
import { EmptyState } from '../../../components/States'
import { toScoreQuestions, type Draft } from '../../../lib/builder'
import { formatPoints } from '../../../lib/format'
import { isQuestionVisible, scoreReport, type ScoreAnswer } from '../../../lib/scoring'

/** Опросник глазами агента: ответы можно выбирать, баллы считаются как в отчёте. */
export function Preview({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'
  const [answers, setAnswers] = useState<Record<string, ScoreAnswer>>({})
  const questions = useMemo(() => toScoreQuestions(draft), [draft])
  const score = scoreReport(questions, answers)
  // Номера только у видимых вопросов: скрытые условием агент не видит.
  const numbers = new Map(
    questions
      .filter((q) => isQuestionVisible(questions, answers, q.id))
      .map((q, i) => [q.id, i + 1]),
  )
  const visible = (id: string) => numbers.has(id)

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={t(`${b}.previewTitle`)}
      description={t(`${b}.previewNote`)}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t(`${b}.close`)}
        </Button>
      }
    >
      <p className="preview-score" aria-live="polite">
        {t(`${b}.previewScore`, {
          points: formatPoints(score.total.points),
          max: score.total.max,
        })}
      </p>
      {questions.length === 0 ? (
        <EmptyState title={t(`${b}.previewEmpty`)} />
      ) : (
        <div className="stack preview">
          {draft.map((section) => {
            const shown = section.questions.filter((q) => visible(q.id))
            if (shown.length === 0) return null
            return (
              <section
                key={section.id}
                className="stack"
                aria-label={section.title || t(`${b}.untitled`)}
              >
                <h3>{section.title || t(`${b}.untitled`)}</h3>
                {shown.map((q) => {
                  const pick = (answer: ScoreAnswer) =>
                    setAnswers((a) => ({ ...a, [q.id]: answer }))
                  const current = answers[q.id]
                  const hints = q.hints
                    .split('\n')
                    .map((h) => h.trim())
                    .filter(Boolean)
                  return (
                    <fieldset key={q.id} className="check-group choice-list preview-question">
                      <legend>
                        {numbers.get(q.id)}. {q.text || t(`${b}.emptyText`)}
                      </legend>
                      {hints.length > 0 && (
                        <ul className="muted small preview-hints">
                          {hints.map((h) => (
                            <li key={h}>{h}</li>
                          ))}
                        </ul>
                      )}
                      {q.options.map((o) => (
                        <CheckField
                          key={o.id}
                          radio
                          name={`preview-${q.id}`}
                          checked={
                            current !== undefined &&
                            'optionId' in current &&
                            current.optionId === o.id
                          }
                          onChange={() => pick({ optionId: o.id })}
                          label={
                            o.label
                              ? `${formatPoints(o.points)} — ${o.label}`
                              : formatPoints(o.points)
                          }
                        />
                      ))}
                      {q.notApplicable !== 'forbidden' && (
                        <CheckField
                          radio
                          name={`preview-${q.id}`}
                          checked={current !== undefined && 'notApplicable' in current}
                          onChange={() => pick({ notApplicable: true })}
                          label={t(`${b}.notApplicableOption`)}
                        />
                      )}
                    </fieldset>
                  )
                })}
              </section>
            )
          })}
        </div>
      )}
    </Dialog>
  )
}
