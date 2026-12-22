import type { ReactNode } from 'react'

/**
 * Плавающая панель внизу экрана с главным действием (как «Далее» в опроснике).
 * Экран под ней должен оставить место снизу: класс has-bottom-bar на контейнере.
 */
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="bottom-bar">
      <div className="bottom-bar-inner">{children}</div>
    </div>
  )
}
