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
/**
 * Агент видит мобильный каркас на любой ширине (и телефон, повёрнутый боком), поэтому у него
 * жест работает на любом сенсорном экране. Те же условия — у overscroll-behavior в global.css:
 * где браузер не обновляет страницу сам, там обновляет жест.
 */
export const TOUCH_QUERY = '(pointer: coarse)'
/** Палец стоит без движения так долго — жест считаем брошенным, значок убираем. */
export const STALE_GESTURE = 4_000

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
 * палец на области, прокручиваемой по вертикали, или в поле, где тянут текст или ползунок.
 * Блоки, прокручиваемые вбок (доска, вкладки), жесту не мешают: движение вбок отбросит onMove.
 * Список (select) тоже: пока палец не ушёл вниз дальше SLOP, касание работает как обычно.
 */
export function canStartAt(target: EventTarget | null): boolean {
  if (pageScrollTop() > 0) return false
  if (document.querySelector('dialog[open], [aria-modal="true"]')) return false
  let el = target instanceof Element ? target : null
  if (el?.closest('textarea, input[type="range"], [contenteditable="true"]')) return false
  for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const scrollsY =
      /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight
    if (scrollsY) return false
  }
  return true
}
