import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { Link, type LinkProps } from 'react-router'
import { Spinner } from './Spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'light' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

interface Look {
  variant?: ButtonVariant
  size?: ButtonSize
  /** На всю ширину контейнера. */
  block?: boolean
}

function classes({ variant = 'primary', size = 'md', block }: Look, extra?: string) {
  return ['btn', `btn-${variant}`, `btn-${size}`, block && 'btn-block', extra]
    .filter(Boolean)
    .join(' ')
}

interface ButtonProps extends Look, ButtonHTMLAttributes<HTMLButtonElement> {
  /** Идёт действие: кнопка неактивна и показывает индикатор. */
  loading?: boolean
  children: ReactNode
  /** Чтобы вернуть фокус на кнопку после окна. */
  ref?: Ref<HTMLButtonElement>
}

export function Button({
  variant,
  size,
  block,
  loading = false,
  disabled,
  className,
  type = 'button',
  onClick,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={classes({ variant, size, block }, className)}
      // Во время действия не ставим disabled: иначе фокус клавиатуры слетает со кнопки.
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      onClick={(event) => {
        if (loading) {
          event.preventDefault()
          return
        }
        onClick?.(event)
      }}
    >
      {loading && <Spinner size={16} />}
      {children}
    </button>
  )
}

/** Ссылка, которая выглядит как кнопка: для переходов между экранами. */
export function ButtonLink({ variant, size, block, className, ...rest }: Look & LinkProps) {
  return <Link {...rest} className={classes({ variant, size, block }, className)} />
}
