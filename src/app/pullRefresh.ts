// Расчёты жеста «потянуть вниз, чтобы обновить» (PullToRefresh.tsx).

/** Насколько опустится значок, чтобы отпускание обновило экран, px. */
export const PULL_THRESHOLD = 64
/** Дальше значок не уходит, как ни тяни. */
const PULL_MAX = 96
/** Где значок висит, пока идёт обновление. */
export const PULL_HOLD = 56
/** Сдвиг пальца, после которого понятно, куда он ведёт: вниз, вверх или вбок. */
export const SLOP = 8
/** Без сети запрос может висеть: значок всё равно уходит не позже этого срока. */
export const REFRESH_TIMEOUT = 15_000

/** Где жест работает: сенсорный экран телефона. На компьютере и планшете — нет. */
export const PHONE_QUERY = '(pointer: coarse) and (max-width: 767px)'

/** Палец уходит на dy, а значок — меньше и всё медленнее: тянется с сопротивлением. */
export function resist(dy: number): number {
  if (dy <= 0) return 0
  return PULL_MAX * (1 - Math.exp(-dy / (PULL_MAX * 1.2)))
}

export function pageScrollTop(): number {
  return Math.max(window.scrollY, document.scrollingElement?.scrollTop ?? 0)
}

/**
 * Можно ли начать жест с этого места. Не начинаем: страница прокручена, открыт диалог,
 * палец на прокручиваемой области (вбок или вглубь) или в поле, где тянут текст.
 */
export function canStartAt(target: EventTarget | null): boolean {
  if (pageScrollTop() > 0) return false
  if (document.querySelector('dialog[open], [aria-modal="true"]')) return false
  let el = target instanceof Element ? target : null
  if (el?.closest('textarea, select, input[type="range"], [contenteditable="true"]')) return false
  for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const style = getComputedStyle(el)
    const scrollsY = /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight
    const scrollsX = /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth
    if (scrollsX || scrollsY) return false
  }
  return true
}
