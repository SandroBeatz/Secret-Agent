import { useId, type DragEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../components/Icon'
import { handleId, setDragging, type Dragging } from './reorder'

/**
 * Ручка перестановки: стрелки вверх и вниз с клавиатуры, перетаскивание мышью.
 * Цель перетаскивания — строка списка, она слушает dragover и drop.
 */
export function DragHandle({
  item,
  name,
  onMove,
}: {
  item: Dragging
  name: string
  onMove: (delta: -1 | 1) => void
}) {
  const { t } = useTranslation()
  const hint = useId()

  function key(event: KeyboardEvent) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    onMove(event.key === 'ArrowUp' ? -1 : 1)
  }

  function start(event: DragEvent<HTMLButtonElement>) {
    setDragging(item)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', item.id)
    const row = event.currentTarget.closest('li')
    if (row) event.dataTransfer.setDragImage(row, 16, 16)
  }

  return (
    <>
      <button
        type="button"
        id={handleId(item.id)}
        className="drag-handle"
        aria-label={t('questionnaires.builder.move', { name })}
        aria-describedby={hint}
        draggable
        onKeyDown={key}
        onDragStart={start}
        onDragEnd={() => setDragging(null)}
      >
        <Icon name="more" size={16} />
      </button>
      <span id={hint} hidden>
        {t('questionnaires.builder.moveHint')}
      </span>
    </>
  )
}
