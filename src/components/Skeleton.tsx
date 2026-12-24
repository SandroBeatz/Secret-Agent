import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

type Size = number | string

interface SkeletonProps {
  /**
   * text — строка текста внутри настоящего элемента (h1, p.muted): высоту строки задаёт он,
   * поэтому при приходе данных ничего не сдвигается; block — плашка заданной высоты; circle —
   * круг; box — плашка в размер класса (badge, btn btn-md): внутри невидимый символ даёт
   * высоту строки, как у текста.
   */
  shape?: 'text' | 'block' | 'circle' | 'box'
  width?: Size
  height?: Size
  className?: string
  style?: CSSProperties
}

/** Серая плашка на месте будущего содержимого. Диктору не видна. */
export function Skeleton({ shape = 'text', width, height, className, style }: SkeletonProps) {
  const size: CSSProperties = { ...style }
  if (width !== undefined) size.width = width
  if (height !== undefined) size.height = height
  if (shape === 'circle' && width !== undefined && height === undefined) size.height = width
  return (
    <span
      className={`skeleton skeleton-${shape}${className ? ` ${className}` : ''}`}
      style={size}
      aria-hidden="true"
    >
      {shape === 'box' ? '​' : null}
    </span>
  )
}

/**
 * Несколько строк текста. Каждая — отдельная строка с высотой строки родителя: положите их
 * в тот же элемент, где будет текст (p.muted, dd), и высота совпадёт.
 */
export function SkeletonLines({ widths }: { widths: readonly Size[] }) {
  return (
    <>
      {widths.map((width, index) => (
        <span key={index} className="skeleton-line">
          <Skeleton width={width} />
        </span>
      ))}
    </>
  )
}

/** Простая карточка-заготовка: заголовок и строки. Для экранов — их собственные скелетоны. */
export function SkeletonCard({ lines = 2 }: { lines?: number }) {
  return (
    <div className="card">
      <h2>
        <Skeleton width="45%" />
      </h2>
      <p className="muted">
        <SkeletonLines widths={Array.from({ length: lines }, (_, i) => `${90 - i * 20}%`)} />
      </p>
    </div>
  )
}

type Tag = 'div' | 'section' | 'ul' | 'article' | 'main'

/**
 * Скелетон экрана или блока. Диктор слышит одну подпись «Загрузка…» (role=status), а сами
 * плашки и разметка под ними скрыты от него. className — те же классы, что у настоящего
 * контейнера (stack-section, card, board-grid…), чтобы сетка и отступы совпали. Без className
 * контейнер не влияет на раскладку (display: contents): дети встают прямо в родителя.
 */
export function SkeletonRegion({
  as: Tag = 'div',
  className,
  label,
  children,
}: {
  as?: Tag
  className?: string
  label?: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <>
      <span className="visually-hidden" role="status">
        {label ?? t('ui.loading')}
      </span>
      <Tag
        className={className ? `${className} skeleton-region` : 'skeleton-region skeleton-contents'}
        aria-hidden="true"
        data-skeleton=""
      >
        {children}
      </Tag>
    </>
  )
}
