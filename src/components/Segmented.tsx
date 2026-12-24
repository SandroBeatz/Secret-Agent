import { useId } from 'react'

interface SegmentedProps<T extends string> {
  label: string
  value: T
  /** lang — если подпись на другом языке, чем страница («Кыргызча» среди русских строк). */
  options: readonly { value: T; label: string; lang?: string }[]
  onChange: (value: T) => void
  /** Растянуть варианты на всю ширину (в конструкторе опросника). */
  block?: boolean
}

/** Выбор одного из нескольких вариантов: радиокнопки, которые выглядят как переключатель. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  block,
}: SegmentedProps<T>) {
  const name = useId()
  return (
    <fieldset className={['segmented', block && 'segmented-block'].filter(Boolean).join(' ')}>
      <legend>{label}</legend>
      <div className="segmented-options">
        {options.map((option) => (
          <label key={option.value} className="segmented-option">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span lang={option.lang}>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
