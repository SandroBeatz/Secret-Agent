import type { DragEvent } from 'react'

/** Что сейчас тащат мышью: раздел, вопрос или вариант. Одно перетаскивание за раз. */
export interface Dragging {
  kind: 'section' | 'question' | 'option'
  id: string
}

let current: Dragging | null = null

/** Начать или закончить перетаскивание (null). */
export function setDragging(item: Dragging | null) {
  current = item
}

/** id ручки, чтобы вернуть на неё фокус после перестановки. */
export const handleId = (id: string) => `drag-${id}`

/** Вернуть фокус на ручку: после перестановки React переносит узел, и фокус теряется. */
export function refocusHandle(id: string) {
  requestAnimationFrame(() => document.getElementById(handleId(id))?.focus())
}

/** Обработчики строки-цели: принимает перетаскивание своего вида. */
export function dropTarget(
  kind: Dragging['kind'],
  onDrop: (dragged: Dragging) => void,
): {
  onDragOver: (event: DragEvent) => void
  onDrop: (event: DragEvent) => void
} {
  return {
    onDragOver(event) {
      if (current?.kind === kind) event.preventDefault()
    },
    onDrop(event) {
      if (current?.kind !== kind) return
      event.preventDefault()
      const dragged = current
      current = null
      onDrop(dragged)
    },
  }
}
