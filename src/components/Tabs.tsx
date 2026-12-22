import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

export interface TabItem<T extends string> {
  id: T
  label: string
}

interface TabsProps<T extends string> {
  /** Подпись группы для экранного диктора. */
  label: string
  items: readonly TabItem<T>[]
  value: T
  onChange: (id: T) => void
  /** Содержимое выбранной вкладки. */
  children?: ReactNode
}

/** Переключатель вкладок «таблетками». Стрелки, Home и End двигают выбор. */
export function Tabs<T extends string>({ label, items, value, onChange, children }: TabsProps<T>) {
  const baseId = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const tabId = (id: T) => `${baseId}-tab-${id}`
  const panelId = `${baseId}-panel`
  // Если выбранной вкладки нет в списке, в группу всё равно можно попасть с клавиатуры.
  const focusable = items.some((item) => item.id === value) ? value : items[0]?.id
  const hasPanel = children !== undefined && children !== null && children !== false

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = items.length - 1
    const moves: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }
    const next = moves[event.key]
    const item = next === undefined ? undefined : items[next]
    if (next === undefined || !item) return
    event.preventDefault()
    onChange(item.id)
    refs.current[next]?.focus()
  }

  return (
    <>
      <div className="tabs" role="tablist" aria-label={label}>
        {items.map((item, index) => {
          const selected = item.id === value
          return (
            <button
              key={item.id}
              ref={(el) => {
                refs.current[index] = el
              }}
              type="button"
              role="tab"
              id={tabId(item.id)}
              className="tab"
              aria-selected={selected}
              aria-controls={hasPanel ? panelId : undefined}
              tabIndex={item.id === focusable ? 0 : -1}
              onClick={() => onChange(item.id)}
              onKeyDown={(e) => onKeyDown(e, index)}
            >
              {item.label}
            </button>
          )
        })}
      </div>
      {hasPanel && (
        <div role="tabpanel" id={panelId} aria-labelledby={tabId(value)} className="tab-panel">
          {children}
        </div>
      )}
    </>
  )
}
