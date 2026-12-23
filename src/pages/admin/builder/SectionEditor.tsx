import { useState, type Dispatch } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '../../../components/Badge'
import { Button } from '../../../components/Button'
import { Icon } from '../../../components/Icon'
import { EmptyState } from '../../../components/States'
import {
  newQuestion,
  scaleSummary,
  type Draft,
  type DraftAction,
  type DraftSection,
  type Problem,
} from '../../../lib/builder'
import type { CategoryRef } from '../../../lib/questionnaires'
import { DragHandle } from './DragHandle'
import { QuestionEditor } from './QuestionEditor'
import { dropTarget, refocusHandle } from './reorder'

/** Средняя колонка: название раздела и его вопросы, один раскрыт для правки. */
export function SectionEditor({
  section,
  index,
  draft,
  max,
  categories,
  problems,
  open,
  onOpen,
  dispatch,
  onRemoveSection,
  announce,
}: {
  section: DraftSection
  index: number
  draft: Draft
  max: number
  categories: CategoryRef[]
  problems: Problem[]
  /** Раскрытый вопрос. */
  open: string | null
  onOpen: (questionId: string | null) => void
  dispatch: Dispatch<DraftAction>
  onRemoveSection: () => void
  announce: (text: string) => void
}) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'
  const [removing, setRemoving] = useState<string | null>(null)
  const code = (id: string) => categories.find((c) => c.id === id)?.code ?? '—'
  // Номера вопросов сквозные по всей версии, как у агента.
  const offset = draft.slice(0, index).reduce((n, s) => n + s.questions.length, 0)

  function moveQuestion(questionId: string, to: number) {
    if (to < 0 || to >= section.questions.length) return
    dispatch({ type: 'moveQuestion', questionId, sectionId: section.id, to })
    const question = section.questions.find((q) => q.id === questionId)
    announce(
      t(`${b}.moved`, {
        name: question?.text || t(`${b}.emptyText`),
        position: to + 1,
        count: section.questions.length,
      }),
    )
    refocusHandle(questionId)
  }

  function add() {
    const question = newQuestion(
      (categories.find((c) => c.is_active !== false) ?? categories[0]!).id,
    )
    dispatch({ type: 'addQuestion', sectionId: section.id, question })
    onOpen(question.id)
    // Сразу к тексту нового вопроса: он открывается выше кнопки.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('.q-row-open .q-editor-head input')?.focus(),
    )
  }

  const titleProblem = problems.some(
    (p) => p.kind === 'section_title' && p.sectionId === section.id,
  )

  return (
    <section className="card stack builder-main" aria-labelledby="builder-section-title">
      <div className="builder-section-head">
        <label className="visually-hidden" htmlFor="builder-section-title">
          {t(`${b}.sectionTitle`)}
        </label>
        <span className="builder-section-number" aria-hidden="true">
          {index + 1}.
        </span>
        <textarea
          id="builder-section-title"
          rows={1}
          className="builder-section-title"
          value={section.title}
          placeholder={t(`${b}.untitled`)}
          aria-invalid={titleProblem || undefined}
          // Название — одна строка: Enter не переносит, длинное видно целиком.
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          onChange={(e) =>
            dispatch({
              type: 'renameSection',
              sectionId: section.id,
              title: e.target.value.replace(/\n/g, ' '),
            })
          }
        />
        <p className="muted small">
          {t(`${b}.sectionStats`, {
            questions: t('questionnaires.questionsCount', { count: section.questions.length }),
            max,
          })}
        </p>
      </div>

      {section.questions.length === 0 ? (
        <EmptyState title={t(`${b}.noQuestions`)} />
      ) : (
        <ol className="q-rows">
          {section.questions.map((question, i) => {
            const number = offset + i + 1
            const mine = problems.filter((p) => p.questionId === question.id)
            const name = question.text || t(`${b}.emptyText`)
            return (
              <li
                key={question.id}
                className={['q-row', open === question.id && 'q-row-open']
                  .filter(Boolean)
                  .join(' ')}
                {...dropTarget('question', (dragged) => {
                  dispatch({
                    type: 'moveQuestion',
                    questionId: dragged.id,
                    sectionId: section.id,
                    to: i,
                  })
                })}
              >
                <div className="q-row-head">
                  <DragHandle
                    item={{ kind: 'question', id: question.id }}
                    name={name}
                    onMove={(delta) => moveQuestion(question.id, i + delta)}
                  />
                  <span className="q-row-number">{number}</span>
                  <Badge tone="neutral">{code(question.categoryId)}</Badge>
                  <button
                    type="button"
                    className="q-row-toggle"
                    aria-expanded={open === question.id}
                    onClick={() => onOpen(open === question.id ? null : question.id)}
                  >
                    <span className={question.text ? undefined : 'muted'}>{name}</span>
                    {mine.length > 0 && (
                      <span className="problem-dot" role="img" aria-label={t(`${b}.problemMark`)} />
                    )}
                  </button>
                  <span className="muted small q-row-scale">{scaleSummary(question.options)}</span>
                </div>
                {open === question.id && (
                  <QuestionEditor
                    question={question}
                    number={number}
                    draft={draft}
                    categories={categories}
                    problems={mine}
                    dispatch={dispatch}
                    onCollapse={() => {
                      onOpen(null)
                      refocusHandle(question.id)
                    }}
                    onRemove={() => setRemoving(question.id)}
                    announce={announce}
                  />
                )}
                {removing === question.id && (
                  <div
                    className="inset row-wrap"
                    role="group"
                    aria-label={t(`${b}.removeQuestion`)}
                  >
                    <span>{t(`${b}.removeQuestion`)}?</span>
                    <Button
                      size="sm"
                      variant="danger"
                      autoFocus
                      onClick={() => {
                        setRemoving(null)
                        onOpen(null)
                        dispatch({ type: 'removeQuestion', questionId: question.id })
                        requestAnimationFrame(() =>
                          document.getElementById('builder-add-question')?.focus(),
                        )
                      }}
                    >
                      {t(`${b}.remove`)}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setRemoving(null)}>
                      {t(`${b}.cancel`)}
                    </Button>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}

      <div className="row-wrap">
        <Button
          id="builder-add-question"
          variant="secondary"
          block
          onClick={add}
          disabled={categories.length === 0}
        >
          {t(`${b}.addQuestion`)} <Icon name="plus" size={16} />
        </Button>
      </div>
      <div className="row-wrap builder-section-foot">
        <Button size="sm" variant="ghost" onClick={onRemoveSection}>
          {t(`${b}.removeSection`)}
        </Button>
      </div>
    </section>
  )
}
