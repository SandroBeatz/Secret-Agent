import { useId, useState, type Dispatch } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/Button'
import { CheckField, SelectField, TextAreaField, TextField } from '../../../components/Field'
import { Icon } from '../../../components/Icon'
import { Segmented } from '../../../components/Segmented'
import {
  conditionTargets,
  defaultTimer,
  newId,
  presetOf,
  PRESETS,
  type Draft,
  type DraftAction,
  type DraftQuestion,
  type PresetKey,
  type Problem,
} from '../../../lib/builder'
import { formatPoints } from '../../../lib/format'
import type { CategoryRef } from '../../../lib/questionnaires'
import { MARKS, type Mark, type QuestionTimer } from '../../../lib/timeMarks'
import { DragHandle } from './DragHandle'
import { dropTarget, refocusHandle } from './reorder'

const NA = ['forbidden', 'max', 'exclude'] as const
const PHOTO = ['none', 'low_score', 'required'] as const
const BROKEN = '__broken'

/** Раскрытый вопрос: все его настройки. Правки сразу уходят в черновик. */
export function QuestionEditor({
  question,
  number,
  draft,
  categories,
  problems,
  dispatch,
  onCollapse,
  onRemove,
  announce,
}: {
  question: DraftQuestion
  number: number
  draft: Draft
  categories: CategoryRef[]
  problems: Problem[]
  dispatch: Dispatch<DraftAction>
  onCollapse: () => void
  onRemove: () => void
  announce: (text: string) => void
}) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'
  const titleId = useId()
  const update = (patch: Partial<Omit<DraftQuestion, 'id'>>) =>
    dispatch({ type: 'updateQuestion', questionId: question.id, patch })
  const has = (kind: Problem['kind']) => problems.some((p) => p.kind === kind)
  const preset = presetOf(question.options)
  const targets = conditionTargets(draft, question.id)
  const target = question.showIf?.questionId
    ? targets.find((x) => x.question.id === question.showIf!.questionId)?.question
    : undefined
  const broken = question.showIf !== null && !target

  const conditionProblem = (
    ['condition_empty', 'condition_cycle', 'condition_broken'] as const
  ).find(has)

  function moveOption(optionId: string, to: number) {
    if (to < 0 || to >= question.options.length) return
    dispatch({ type: 'moveOption', questionId: question.id, optionId, to })
    announce(
      t(`${b}.moved`, {
        name: t(`${b}.optionName`, {
          number: question.options.findIndex((o) => o.id === optionId) + 1,
        }),
        position: to + 1,
        count: question.options.length,
      }),
    )
    refocusHandle(optionId)
  }

  // После удаления варианта фокус — на соседний вариант или на «Вариант +».
  function removeOption(index: number) {
    const option = question.options[index]!
    const neighbour = question.options[index + 1] ?? question.options[index - 1]
    dispatch({ type: 'removeOption', questionId: question.id, optionId: option.id })
    if (neighbour) refocusHandle(neighbour.id)
    else requestAnimationFrame(() => document.getElementById(`add-option-${question.id}`)?.focus())
  }

  return (
    <section className="q-editor stack" aria-labelledby={titleId}>
      <h3 id={titleId} className="visually-hidden">
        {t(`${b}.questionLabel`, { number, text: question.text || t(`${b}.emptyText`) })}
      </h3>
      <div className="q-editor-head">
        <SelectField
          label={t(`${b}.category`)}
          value={question.categoryId}
          onChange={(e) => update({ categoryId: e.target.value })}
        >
          {categories
            .filter((c) => c.is_active !== false || c.id === question.categoryId)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.code}
              </option>
            ))}
        </SelectField>
        <TextField
          label={t(`${b}.text`)}
          value={question.text}
          onChange={(e) => update({ text: e.target.value })}
          error={
            has('question_text')
              ? t(`${b}.problems.question_text`, { question: number })
              : undefined
          }
        />
      </div>
      <TextAreaField
        label={t(`${b}.hints`)}
        hint={t(`${b}.hintsHint`)}
        rows={3}
        value={question.hints}
        onChange={(e) => update({ hints: e.target.value })}
      />

      <fieldset className="q-options">
        <div className="q-options-head">
          <legend>{t(`${b}.options`)}</legend>
          <div className="row-wrap" role="group" aria-label={t(`${b}.presets`)}>
            {(Object.keys(PRESETS) as PresetKey[]).map((key) => (
              <button
                key={key}
                type="button"
                className="chip"
                aria-pressed={preset === key}
                title={t(`${b}.presetReplace`)}
                onClick={() =>
                  dispatch({ type: 'applyPreset', questionId: question.id, preset: key })
                }
              >
                {t(`${b}.preset.${key}`)}
              </button>
            ))}
          </div>
        </div>
        {has('no_options') && (
          <p className="field-error">{t(`${b}.problems.no_options`, { question: number })}</p>
        )}
        <ol className="option-rows">
          {question.options.map((option, index) => (
            <li
              key={option.id}
              className="option-row"
              {...dropTarget('option', (dragged) => moveOption(dragged.id, index))}
            >
              <DragHandle
                item={{ kind: 'option', id: option.id }}
                name={t(`${b}.optionName`, { number: index + 1 })}
                onMove={(delta) => moveOption(option.id, index + delta)}
              />
              <PointsInput
                label={t(`${b}.pointsOf`, { number: index + 1 })}
                value={option.points}
                onChange={(points) =>
                  dispatch({
                    type: 'updateOption',
                    questionId: question.id,
                    optionId: option.id,
                    patch: { points },
                  })
                }
              />
              <input
                className="input"
                aria-label={t(`${b}.optionLabelOf`, { number: index + 1 })}
                placeholder={t(`${b}.optionLabel`)}
                value={option.label}
                onChange={(e) =>
                  dispatch({
                    type: 'updateOption',
                    questionId: question.id,
                    optionId: option.id,
                    patch: { label: e.target.value },
                  })
                }
              />
              <button
                type="button"
                className="icon-button"
                aria-label={t(`${b}.removeOption`, { number: index + 1 })}
                onClick={() => removeOption(index)}
              >
                <Icon name="close" size={16} />
              </button>
            </li>
          ))}
        </ol>
        <Button
          id={`add-option-${question.id}`}
          size="sm"
          variant="secondary"
          onClick={() =>
            dispatch({
              type: 'addOption',
              questionId: question.id,
              option: { id: newId(), points: 0, label: '' },
            })
          }
        >
          {t(`${b}.addOption`)} <Icon name="plus" size={16} />
        </Button>
      </fieldset>

      <div className="q-editor-rules">
        <Segmented
          block
          label={t(`${b}.notApplicable`)}
          value={question.notApplicable}
          options={NA.map((value) => ({ value, label: t(`${b}.na.${value}`) }))}
          onChange={(notApplicable) => update({ notApplicable })}
        />
        <Segmented
          block
          label={t(`${b}.photo`)}
          value={question.photo}
          options={PHOTO.map((value) => ({ value, label: t(`${b}.photoRule.${value}`) }))}
          onChange={(photo) => update({ photo })}
        />
      </div>

      <NoteBelowInput value={question.noteBelow} onChange={(noteBelow) => update({ noteBelow })} />

      <TimerEditor
        question={question}
        number={number}
        problems={problems}
        onChange={(timer) => update({ timer })}
      />

      <SelectField
        label={t(`${b}.showIf`)}
        value={broken ? BROKEN : (question.showIf?.questionId ?? '')}
        data-field="show-if"
        error={
          broken
            ? t(`${b}.brokenCondition`)
            : conditionProblem
              ? t(`${b}.problems.${conditionProblem}`, { question: number })
              : undefined
        }
        onChange={(e) =>
          update({ showIf: e.target.value ? { questionId: e.target.value, optionIds: [] } : null })
        }
      >
        <option value="">{t(`${b}.always`)}</option>
        {broken && (
          <option value={BROKEN} disabled>
            {t(`${b}.brokenCondition`)}
          </option>
        )}
        {targets.map(({ question: q, number: n }) => (
          <option key={q.id} value={q.id}>
            {t(`${b}.showIfQuestion`, { number: n, text: q.text || t(`${b}.emptyText`) })}
          </option>
        ))}
      </SelectField>
      {target && question.showIf && (
        <fieldset className="check-group">
          <legend>{t(`${b}.showIfOptions`)}</legend>
          {target.options.map((o) => (
            <CheckField
              key={o.id}
              label={o.label ? `${o.label} · ${formatPoints(o.points)}` : formatPoints(o.points)}
              checked={question.showIf!.optionIds.includes(o.id)}
              onChange={(e) =>
                update({
                  showIf: {
                    questionId: target.id,
                    optionIds: e.target.checked
                      ? [...question.showIf!.optionIds, o.id]
                      : question.showIf!.optionIds.filter((id) => id !== o.id),
                  },
                })
              }
            />
          ))}
        </fieldset>
      )}

      <div className="row-wrap q-editor-foot">
        <Button size="sm" variant="ghost" onClick={onRemove}>
          {t(`${b}.removeQuestion`)}
        </Button>
        <Button size="sm" variant="secondary" onClick={onCollapse}>
          {t(`${b}.collapse`)}
        </Button>
      </div>
    </section>
  )
}

/** Целое число: пока вводят «-», значение не трогаем, а после ухода из поля показываем его. */
function PointsInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  const [text, setText] = useState(String(value))
  const [editing, setEditing] = useState(false)
  return (
    <input
      className={['input', 'points-input', value < 0 && 'points-penalty'].filter(Boolean).join(' ')}
      aria-label={label}
      inputMode="numeric"
      value={editing ? text : String(value)}
      onFocus={() => {
        setText(String(value))
        setEditing(true)
      }}
      onBlur={() => setEditing(false)}
      onChange={(e) => {
        // Принимаем только целое до четырёх знаков: другое просто не печатается.
        const next = e.target.value.replace('−', '-')
        if (!/^-?\d{0,4}$/.test(next)) return
        setText(next)
        if (/^-?\d+$/.test(next)) onChange(Number(next))
      }}
    />
  )
}

function NoteBelowInput({
  value,
  onChange,
}: {
  value: number | null
  onChange: (value: number | null) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(value === null ? '' : String(value))
  return (
    <TextField
      className="note-below"
      label={t('questionnaires.builder.noteBelow')}
      hint={t('questionnaires.builder.noteBelowHint')}
      inputMode="numeric"
      value={text}
      onChange={(e) => {
        const next = e.target.value.replace('−', '-').trim()
        if (!/^-?\d{0,4}$/.test(next)) return
        setText(next)
        if (next === '') onChange(null)
        else if (/^-?\d{1,4}$/.test(next.trim())) onChange(Number(next.trim()))
      }}
    />
  )
}

/** Вопрос на время (#43): пара отметок и баллы по минутам. */
function TimerEditor({
  question,
  number,
  problems,
  onChange,
}: {
  question: DraftQuestion
  number: number
  problems: Problem[]
  onChange: (timer: QuestionTimer | null) => void
}) {
  const { t } = useTranslation()
  const b = 'timeMarks.builder'
  const timer = question.timer ?? null
  const points = [...new Set(question.options.map((o) => o.points))].sort((x, y) => y - x)
  const problem = (['timer_marks', 'timer_steps', 'timer_points'] as const).find((kind) =>
    problems.some((p) => p.kind === kind),
  )
  const setSteps = (steps: QuestionTimer['steps']) => timer && onChange({ ...timer, steps })
  return (
    <div className="q-timer stack-tight" data-field="timer">
      <CheckField
        label={t(`${b}.toggle`)}
        hint={t(`${b}.toggleHint`)}
        checked={!!timer}
        onChange={(e) => onChange(e.target.checked ? defaultTimer(question.options) : null)}
      />
      {timer && (
        <>
          <div className="q-timer-marks">
            <SelectField
              label={t(`${b}.from`)}
              value={timer.from}
              onChange={(e) => onChange({ ...timer, from: e.target.value as Mark })}
            >
              {MARKS.map((mark) => (
                <option key={mark} value={mark}>
                  {t(`timeMarks.marks.${mark}`)}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={t(`${b}.to`)}
              value={timer.to}
              onChange={(e) => onChange({ ...timer, to: e.target.value as Mark })}
            >
              {MARKS.map((mark) => (
                <option key={mark} value={mark}>
                  {t(`timeMarks.marks.${mark}`)}
                </option>
              ))}
            </SelectField>
          </div>
          <fieldset className="q-timer-steps">
            <legend>{t(`${b}.steps`)}</legend>
            <ol className="option-rows">
              {timer.steps.map((step, index) => (
                <li key={index} className="q-timer-step">
                  <MinutesInput
                    label={t(`${b}.stepMinutes`, { number: index + 1 })}
                    value={step.max_minutes}
                    onChange={(max_minutes) =>
                      setSteps(timer.steps.map((s, i) => (i === index ? { ...s, max_minutes } : s)))
                    }
                  />
                  <select
                    className="input"
                    aria-label={t(`${b}.stepPoints`, { number: index + 1 })}
                    value={String(step.points)}
                    onChange={(e) =>
                      setSteps(
                        timer.steps.map((s, i) =>
                          i === index ? { ...s, points: Number(e.target.value) } : s,
                        ),
                      )
                    }
                  >
                    {!points.includes(step.points) && (
                      <option value={String(step.points)} disabled>
                        {formatPoints(step.points)}
                      </option>
                    )}
                    {points.map((p) => (
                      <option key={p} value={String(p)}>
                        {formatPoints(p)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t(`${b}.removeStep`, { number: index + 1 })}
                    onClick={() => setSteps(timer.steps.filter((_, i) => i !== index))}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </li>
              ))}
            </ol>
            <p className="field-hint">{t(`${b}.rest`)}</p>
            {problem && (
              <p className="field-error">
                {t(`questionnaires.builder.problems.${problem}`, { question: number })}
              </p>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const last = timer.steps[timer.steps.length - 1]
                setSteps([
                  ...timer.steps,
                  {
                    max_minutes: (last?.max_minutes ?? 0) + 5,
                    points: points[Math.min(timer.steps.length, points.length - 1)] ?? 0,
                  },
                ])
              }}
            >
              {t(`${b}.addStep`)} <Icon name="plus" size={16} />
            </Button>
          </fieldset>
        </>
      )}
    </div>
  )
}

/** Целые минуты, до трёх знаков; пустое поле значение не трогает. */
function MinutesInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  const [text, setText] = useState(String(value))
  const [editing, setEditing] = useState(false)
  return (
    <input
      className="input points-input"
      aria-label={label}
      inputMode="numeric"
      value={editing ? text : String(value)}
      onFocus={() => {
        setText(String(value))
        setEditing(true)
      }}
      onBlur={() => setEditing(false)}
      onChange={(e) => {
        const next = e.target.value.trim()
        if (!/^\d{0,3}$/.test(next)) return
        setText(next)
        if (next !== '') onChange(Number(next))
      }}
    />
  )
}
