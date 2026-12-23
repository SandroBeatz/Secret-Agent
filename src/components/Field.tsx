import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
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

type TextAreaProps = Described &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> & {
    /** Чтобы поставить фокус в поле, например на ошибке. */
    ref?: Ref<HTMLTextAreaElement>
  }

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

type CheckProps = Described &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> & {
    /** Один из нескольких (радиокнопка), а не флажок. */
    radio?: boolean
    /** Переключатель «вкл/выкл»: подпись слева, ползунок справа. */
    toggle?: boolean
  }

/** Флажок (или радиокнопка) с подписью: выбрать из списка, например бренды опросника. */
export function CheckField({
  label,
  hint,
  error,
  className,
  radio,
  toggle,
  'aria-describedby': describedBy,
  ...input
}: CheckProps) {
  const id = useId()
  const noteId = `${id}-note`
  const note = error || hint
  const description = [note && noteId, describedBy].filter(Boolean).join(' ') || undefined
  // Вся строка — подпись: нажать можно и на подсказку, и на пустое место справа.
  // Подсказка скрыта от имени флажка (aria-hidden), но читается как его описание.
  return (
    <label
      className={['check', toggle && 'check-toggle', className].filter(Boolean).join(' ')}
      htmlFor={id}
    >
      <input
        {...input}
        id={id}
        type={radio ? 'radio' : 'checkbox'}
        role={toggle ? 'switch' : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={description}
      />
      <span className="check-text">
        <span className="check-label">{label}</span>
        {note && (
          <span id={noteId} aria-hidden="true" className={error ? 'field-error' : 'field-hint'}>
            {note}
          </span>
        )}
      </span>
    </label>
  )
}
