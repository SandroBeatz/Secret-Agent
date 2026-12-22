import { useId, type InputHTMLAttributes } from 'react'

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string
  /** Подсказка под полем. */
  hint?: string
  /** Ошибка заменяет подсказку и помечает поле неверным. */
  error?: string
}

export function TextField({
  label,
  hint,
  error,
  className,
  'aria-describedby': describedBy,
  ...input
}: FieldProps) {
  const id = useId()
  const noteId = `${id}-note`
  const note = error || hint
  const description = [note && noteId, describedBy].filter(Boolean).join(' ')

  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      <input
        {...input}
        id={id}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={description || undefined}
      />
      {note && (
        <p id={noteId} className={error ? 'field-error' : 'field-hint'}>
          {note}
        </p>
      )}
    </div>
  )
}
