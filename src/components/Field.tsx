import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'

type FieldProps = Described & Omit<InputHTMLAttributes<HTMLInputElement>, 'id'>

export function TextField({
  label,
  hint,
  error,
  className,
  'aria-describedby': describedBy,
  ...input
}: FieldProps) {
  const { id, description, noteElement } = useDescribed({ label, hint, error }, describedBy)
  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      <input
        {...input}
        id={id}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={description}
      />
      {noteElement}
    </div>
  )
}

interface Described {
  label: string
  /** Подсказка под полем. */
  hint?: string
  /** Ошибка заменяет подсказку и помечает поле неверным. */
  error?: string
}

/** Подпись, подсказка или ошибка и связи для диктора: общее у всех полей. */
function useDescribed({ hint, error }: Described, describedBy?: string) {
  const id = useId()
  const noteId = `${id}-note`
  const note = error || hint
  const description = [note && noteId, describedBy].filter(Boolean).join(' ') || undefined
  const noteElement = note && (
    <p id={noteId} className={error ? 'field-error' : 'field-hint'}>
      {note}
    </p>
  )
  return { id, description, noteElement }
}

interface SelectProps
  extends Described, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'children'> {
  children: ReactNode
}

/** Выбор из списка: обычный <select>, на телефоне открывается системный список. */
export function SelectField({
  label,
  hint,
  error,
  className,
  children,
  'aria-describedby': describedBy,
  ...select
}: SelectProps) {
  const { id, description, noteElement } = useDescribed({ label, hint, error }, describedBy)
  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      <select
        {...select}
        id={id}
        className="input select"
        aria-invalid={error ? true : undefined}
        aria-describedby={description}
      >
        {children}
      </select>
      {noteElement}
    </div>
  )
}

type TextAreaProps = Described & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'>

/** Многострочный текст: описание, список требований. */
export function TextAreaField({
  label,
  hint,
  error,
  className,
  'aria-describedby': describedBy,
  ...area
}: TextAreaProps) {
  const { id, description, noteElement } = useDescribed({ label, hint, error }, describedBy)
  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      <textarea
        rows={3}
        {...area}
        id={id}
        className="input textarea"
        aria-invalid={error ? true : undefined}
        aria-describedby={description}
      />
      {noteElement}
    </div>
  )
}

type CheckProps = Described & Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'>

/** Флажок с подписью: выбрать несколько из списка (например, бренды опросника). */
export function CheckField({
  label,
  hint,
  error,
  className,
  'aria-describedby': describedBy,
  ...input
}: CheckProps) {
  const { id, description, noteElement } = useDescribed({ label, hint, error }, describedBy)
  return (
    <div className={['check', className].filter(Boolean).join(' ')}>
      <input
        {...input}
        id={id}
        type="checkbox"
        aria-invalid={error ? true : undefined}
        aria-describedby={description}
      />
      <div className="check-text">
        <label htmlFor={id}>{label}</label>
        {noteElement}
      </div>
    </div>
  )
}
