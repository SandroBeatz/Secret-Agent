import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import { TextField } from '../../components/Field'
import { formatPoints, formatTime } from '../../lib/format'
import type { FullQuestion } from '../../lib/questionnaires'
import {
  MARKS,
  markAt,
  minutesBetween,
  suggestedOption,
  type Mark,
  type TimeMarks,
} from '../../lib/timeMarks'
import type { Answer } from '../../lib/visit'
import { timeOf } from '../../lib/visit'

// Отметки времени во время визита (#43). Отметки уходят через черновик отчёта: без сети
// остаются на телефоне и отправляются, когда связь вернётся.

/** Карточка с кнопкой на каждую отметку: нажать, исправить время, очистить. */
export function TimeMarksCard({
  marks,
  visitStartedAt,
  disabled,
  onChange,
}: {
  marks: TimeMarks
  visitStartedAt: string | null
  disabled?: boolean
  onChange: (marks: TimeMarks) => void
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<Mark | null>(null)

  function set(mark: Mark, at: string | null) {
    const next = { ...marks }
    if (at) next[mark] = at
    else delete next[mark]
    onChange(next)
  }

  return (
    <section className="card stack-tight time-marks" aria-labelledby="time-marks-title">
      <h2 id="time-marks-title" className="agent-label">
        {t('timeMarks.title')}
      </h2>
      <p className="muted">{t('timeMarks.hint')}</p>
      <ul className="time-marks-list">
        {MARKS.map((mark) => {
          const name = t(`timeMarks.marks.${mark}`)
          const at = marks[mark]
          if (!at)
            return (
              <li key={mark}>
                <Button
                  variant="light"
                  block
                  disabled={disabled}
                  aria-label={t('timeMarks.markNow', { mark: name })}
                  onClick={() => set(mark, new Date().toISOString())}
                >
                  {name}
                </Button>
              </li>
            )
          return (
            <li key={mark} className="time-mark-set">
              <div className="time-mark-row">
                <span className="time-mark-name">{name}</span>
                <strong className="time-mark-time">{formatTime(at)}</strong>
                {editing !== mark && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    aria-label={t('timeMarks.editLabel', { mark: name, time: formatTime(at) })}
                    onClick={() => setEditing(mark)}
                  >
                    {t('timeMarks.edit')}
                  </Button>
                )}
              </div>
              {editing === mark && (
                <div className="time-mark-edit">
                  <TextField
                    label={t('timeMarks.time', { mark: name })}
                    type="time"
                    value={timeOf(at)}
                    disabled={disabled}
                    onChange={(event) => {
                      const next = markAt(event.target.value, visitStartedAt)
                      if (next) set(mark, next)
                    }}
                  />
                  <div className="row-wrap">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={disabled}
                      onClick={() => set(mark, new Date().toISOString())}
                    >
                      {t('timeMarks.now')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() => {
                        set(mark, null)
                        setEditing(null)
                      }}
                    >
                      {t('timeMarks.clear')}
                    </Button>
                    <Button size="sm" onClick={() => setEditing(null)}>
                      {t('timeMarks.done')}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const optionName = (option: { label: string; points: number }) =>
  option.label ? `${option.label} (${formatPoints(option.points)})` : formatPoints(option.points)

/**
 * Подсказка у вопроса на время: сколько минут прошло и какой вариант предложен. Вариант
 * выбирает агент: кнопкой «Выбрать» или любым другим вариантом.
 */
export function TimerHint({
  question,
  marks,
  answer,
  onPick,
}: {
  question: FullQuestion
  marks: TimeMarks
  answer: Answer
  onPick: (optionId: string) => void
}) {
  const { t } = useTranslation()
  const timer = question.timer
  if (!timer) return null
  const names = { from: t(`timeMarks.marks.${timer.from}`), to: t(`timeMarks.marks.${timer.to}`) }
  const minutes = minutesBetween(marks, timer.from, timer.to)
  if (minutes === null)
    return (
      <p className="field-hint time-hint">
        {marks[timer.from] && marks[timer.to]
          ? t('timeMarks.negative', names)
          : t('timeMarks.missing', names)}
      </p>
    )
  const options = [...question.question_options].sort((a, b) => a.position - b.position)
  const suggested = suggestedOption(timer, minutes, options)
  const picked = !!suggested && answer.option_id === suggested.id
  return (
    <div className="time-hint" role="status">
      <p>{t('timeMarks.elapsed', { ...names, minutes })}</p>
      {suggested && (
        <div className="time-hint-suggest">
          <span className={picked ? 'muted' : undefined}>
            {t(picked ? 'timeMarks.suggestedPicked' : 'timeMarks.suggested', {
              option: optionName(suggested),
            })}
          </span>
          {!picked && (
            <Button
              variant="secondary"
              size="sm"
              aria-label={t('timeMarks.pickLabel', { option: optionName(suggested) })}
              onClick={() => onPick(suggested.id)}
            >
              {t('timeMarks.pick')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
