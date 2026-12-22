import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'teal' | 'soft' | 'sand' | 'new' | 'danger'

/**
 * Метка статуса или кода. neutral — коды систем и спокойные статусы, teal — лучший
 * результат, soft — «Сохранено», sand — сроки и рост, new — новое задание, danger — плохой балл.
 */
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}
