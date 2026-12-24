import { useEffect } from 'react'

/**
 * Полоса у левого края, откуда iOS начинает «свайп назад», px. Уже отступа .shell (16 px):
 * отмена касания гасит и нажатие, поэтому в полосу не должно попадать ничего нажимаемого.
 */
export const EDGE_WIDTH = 12

/** Установленное приложение (с экрана «Домой») на iPhone или iPad. */
export function isIosStandalone(): boolean {
  const ios =
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return ios && Boolean(standalone)
}

/**
 * На главных экранах разделов в установленном приложении на iOS гасит «свайп назад» от левого
 * края: между разделами ходят по нижней панели, а не по истории. На подстраницах жест остаётся.
 */
export function useBlockEdgeSwipe(active: boolean) {
  useEffect(() => {
    if (!active || !isIosStandalone()) return
    const onStart = (e: TouchEvent) => {
      const touch = e.touches[0]
      if (e.touches.length === 1 && touch && touch.clientX < EDGE_WIDTH && e.cancelable) {
        e.preventDefault()
      }
    }
    window.addEventListener('touchstart', onStart, { passive: false })
    return () => window.removeEventListener('touchstart', onStart)
  }, [active])
}
