import type { Dispatch } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/Button'
import { Icon } from '../../../components/Icon'
import type { Draft, DraftAction, Problem } from '../../../lib/builder'
import { DragHandle } from './DragHandle'
import { dropTarget, refocusHandle } from './reorder'

/** Левая колонка: разделы по порядку. Выбор раздела, перестановка, новый раздел. */
export function SectionList({
  draft,
  selected,
  problems,
  onSelect,
  onAdd,
  dispatch,
  announce,
}: {
  draft: Draft
  selected: string | null
  problems: Problem[]
  onSelect: (sectionId: string) => void
  onAdd: () => void
  dispatch: Dispatch<DraftAction>
  announce: (text: string) => void
}) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'

  function move(sectionId: string, to: number) {
    if (to < 0 || to >= draft.length) return
    dispatch({ type: 'moveSection', sectionId, to })
    const section = draft.find((s) => s.id === sectionId)
    announce(
      t(`${b}.moved`, {
        name: section?.title || t(`${b}.untitled`),
        position: to + 1,
        count: draft.length,
      }),
    )
    refocusHandle(sectionId)
  }

  return (
    <nav className="card stack builder-sections" aria-labelledby="builder-sections">
      <h2 id="builder-sections">{t(`${b}.sections`)}</h2>
      {draft.length > 0 && (
        <ol className="section-rows">
          {draft.map((section, index) => {
            const name = section.title || t(`${b}.untitled`)
            const flagged = problems.some((p) => p.sectionId === section.id)
            return (
              <li
                key={section.id}
                className={['section-row', selected === section.id && 'section-row-current']
                  .filter(Boolean)
                  .join(' ')}
                {...dropTarget('section', (dragged) => move(dragged.id, index))}
                // Вопрос, брошенный на раздел, переезжает в его конец.
                onDragOverCapture={(event) => dropTarget('question', () => {}).onDragOver(event)}
                onDropCapture={(event) =>
                  dropTarget('question', (dragged) => {
                    dispatch({
                      type: 'moveQuestion',
                      questionId: dragged.id,
                      sectionId: section.id,
                      to: section.questions.length,
                    })
                    const question = draft
                      .flatMap((s) => s.questions)
                      .find((q) => q.id === dragged.id)
                    announce(
                      t(`${b}.movedTo`, {
                        name: question?.text || t(`${b}.emptyText`),
                        section: name,
                      }),
                    )
                  }).onDrop(event)
                }
              >
                <DragHandle
                  item={{ kind: 'section', id: section.id }}
                  name={name}
                  onMove={(delta) => move(section.id, index + delta)}
                />
                <button
                  type="button"
                  className="section-row-button"
                  aria-current={selected === section.id ? 'true' : undefined}
                  onClick={() => onSelect(section.id)}
                >
                  <span className={section.title ? undefined : 'muted'}>
                    {index + 1}. {name}
                  </span>
                  {flagged && (
                    <span className="problem-dot" role="img" aria-label={t(`${b}.problemMark`)} />
                  )}
                  <span className="muted small">{section.questions.length}</span>
                </button>
              </li>
            )
          })}
        </ol>
      )}
      <Button id="builder-add-section" variant="secondary" block onClick={onAdd}>
        {t(`${b}.addSection`)} <Icon name="plus" size={16} />
      </Button>
    </nav>
  )
}
