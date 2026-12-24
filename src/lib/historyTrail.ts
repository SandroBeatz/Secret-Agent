import { useEffect, type MouseEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'

/**
 * Какой адрес стоит в каждой записи истории вкладки (по номеру записи, который хранит роутер).
 * Нужен кнопке «Назад»: если шагом раньше был тот же экран, куда она ведёт, она делает шаг назад
 * по истории, а не добавляет новую запись.
 *
 * Список лежит в sessionStorage этой вкладки и переживает перезагрузку (F5): номер и ключ записи
 * роутер хранит в самой истории. У каждой записи запомнен ключ предыдущей: если вкладку открыли
 * заново и номера пошли с нуля поверх старой истории, ключи не совпадут, и кнопка просто
 * заменит текущую запись, а не уведёт неизвестно куда.
 */
interface Entry {
  href: string
  key: string
  /** Ключ записи перед этой на момент, когда эту запись открыли. */
  prev: string | null
}

const STORAGE_KEY = 'history-trail'

let trail: Record<number, Entry> | null = null

function load(): Record<number, Entry> {
  if (trail) return trail
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}')
    trail = parsed && typeof parsed === 'object' ? (parsed as Record<number, Entry>) : {}
  } catch {
    trail = {}
  }
  return trail
}

function save() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(trail))
  } catch {
    // Хранилище недоступно (приватный режим, квота): список живёт только в памяти.
  }
}

function currentIndex(): number | null {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' ? idx : null
}

/** Запоминает адрес текущей записи. Вызывается в каркасе роли. */
export function useHistoryTrail() {
  const { key, pathname, search, hash, state } = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    const idx = currentIndex()
    if (idx === null) return
    // Каждая новая загрузка документа (адрес вручную, внешняя ссылка, пуш) получает ключ
    // «default»: по нему записи разных загрузок не отличить. Выдаём записи настоящий ключ.
    if (key === 'default') {
      void navigate(pathname + search + hash, { replace: true, state })
      return
    }
    const list = load()
    const known = list[idx]
    list[idx] = {
      href: pathname + search,
      key,
      prev: known?.key === key ? known.prev : (list[idx - 1]?.key ?? null),
    }
    save()
  }, [key, pathname, search, hash, state, navigate])
}

/**
 * Адрес (путь и параметры) записи перед текущей, если он известен наверняка.
 * key — ключ текущей записи (useLocation().key).
 */
export function previousHref(key: string): string | null {
  const idx = currentIndex()
  if (idx === null || idx === 0) return null
  const list = load()
  const here = list[idx]
  const before = list[idx - 1]
  if (!here || !before || here.key !== key || here.prev !== before.key) return null
  return before.href
}

/** Для тестов: забыть всё, следующее чтение — снова из sessionStorage. */
export function resetHistoryTrail() {
  trail = null
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Нечего чистить.
  }
}

const pathOf = (href: string) => href.split(/[?#]/)[0]

/**
 * Переход «назад» к разделу to. Если шагом раньше был тот же экран (тот же путь), это шаг
 * назад по истории: стопка [раздел, подстраница] становится [раздел], и «свайп назад» в iOS не
 * вернёт на подстраницу. Параметры при этом берутся из той записи — список таким, каким его
 * оставили (месяц, вкладка, период), а не тем, что подставила подстраница. Иначе (открыли по
 * ссылке, пришли с другого экрана) — замена текущей записи: подстраницы в истории не остаётся.
 *
 * Возвращает обработчик нажатия для ссылки с to и replace.
 */
export function useBackNavigate(to: string) {
  const navigate = useNavigate()
  const { key } = useLocation()
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const previous = previousHref(key)
    if (previous === null || pathOf(previous) !== pathOf(to)) return
    event.preventDefault()
    void navigate(-1)
  }
}
