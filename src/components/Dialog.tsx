import { useEffect, useId, useRef, type ReactNode } from 'react'

interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  /** Пояснение под заголовком. */
  description?: string
  children?: ReactNode
  /** Кнопки внизу. */
  actions?: ReactNode
  /** Шире обычного: форма с полями в два столбца. */
  wide?: boolean
}

/**
 * Модальное окно на <dialog>: фокус и Escape работают сами. На телефоне выезжает снизу.
 * Клик по затемнению закрывает окно, страница под ним не прокручивается.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  actions,
  wide,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  // Закрываем по фону, только если и нажали, и отпустили на фоне: иначе выделение текста,
  // законченное на затемнении, закрыло бы окно вместе с введённым.
  const pressedOnBackdrop = useRef(false)
  const titleId = useId()
  const textId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog dialog-wide' : 'dialog'}
      aria-labelledby={titleId}
      aria-describedby={description ? textId : undefined}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onPointerDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        const onBackdrop = pressedOnBackdrop.current && event.target === event.currentTarget
        pressedOnBackdrop.current = false
        if (onBackdrop) onClose()
      }}
      // Окно закрылось само (браузер, form method="dialog"): сообщаем родителю, иначе
      // у него останется open=true и окно больше не откроется.
      onClose={() => {
        if (open) onClose()
      }}
    >
      <div className="dialog-body">
        <span className="dialog-handle" aria-hidden="true" />
        <h2 id={titleId}>{title}</h2>
        {description && (
          <p id={textId} className="muted">
            {description}
          </p>
        )}
        {children}
        {actions && <div className="dialog-actions">{actions}</div>}
      </div>
    </dialog>
  )
}
