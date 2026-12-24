import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../components/Icon'
import { Spinner } from '../components/Spinner'
import {
  canStartAt,
  pageScrollTop,
  PHONE_QUERY,
  PULL_HOLD,
  PULL_THRESHOLD,
  REFRESH_TIMEOUT,
  resist,
  SLOP,
  STALE_GESTURE,
} from './pullRefresh'

type State = 'idle' | 'pulling' | 'refreshing'

/**
 * «Потянуть вниз, чтобы обновить» на телефоне. В установленном приложении своего обновления у
 * браузера нет, а перезагрузка страницы целиком не нужна: заново запрашиваются данные открытых
 * экранов (TanStack Query). Подключён в общем макете роли, а не в каждом экране.
 */
export function PullToRefresh({
  enabled,
  media = PHONE_QUERY,
  onRefresh,
}: {
  enabled: boolean
  /** На каких экранах работает жест (media query). */
  media?: string
  /** По умолчанию — запросы открытого экрана. */
  onRefresh?: () => Promise<unknown>
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [state, setState] = useState<State>('idle')
  const [distance, setDistance] = useState(0)
  const [done, setDone] = useState(false)

  const refresh = useRef(onRefresh)
  useEffect(() => {
    refresh.current = onRefresh ?? (() => queryClient.refetchQueries({ type: 'active' }))
  })
  const busy = useRef(false)

  useEffect(() => {
    if (!enabled) return
    const touchscreen = window.matchMedia?.(media)
    let alive = true
    // Жест: где начался, на каком элементе, решено ли уже, что это «потянуть», и сколько натянуто.
    let gesture: {
      x: number
      y: number
      target: EventTarget
      pulling: boolean
      distance: number
    } | null = null
    let staleTimer: ReturnType<typeof setTimeout> | undefined

    /** Жест окончен: снять его слушатели. Возвращает, каким он был. */
    const finish = () => {
      clearTimeout(staleTimer)
      const ended = gesture
      gesture = null
      if (ended) {
        ended.target.removeEventListener('touchmove', onMove)
        ended.target.removeEventListener('touchend', onEnd)
        ended.target.removeEventListener('touchcancel', reset)
      }
      return ended
    }

    const reset = () => {
      finish()
      setState('idle')
      setDistance(0)
    }

    // Палец застыл, или конец касания не пришёл вовсе: значок не остаётся висеть.
    const armStale = () => {
      clearTimeout(staleTimer)
      staleTimer = setTimeout(reset, STALE_GESTURE)
    }

    const onStart = (e: TouchEvent) => {
      if (busy.current) return
      // Прошлый жест не закончился (второй палец или потерянный touchend): сбросить.
      if (gesture) {
        if (gesture.pulling) reset()
        else finish()
      }
      if (e.touches.length !== 1) return
      if (!touchscreen?.matches || !canStartAt(e.target)) return
      const touch = e.touches[0]!
      const target = e.target ?? window
      gesture = { x: touch.clientX, y: touch.clientY, target, pulling: false, distance: 0 }
      // Слушаем сам элемент под пальцем, а не window: так события дойдут, даже если экран
      // уберёт его из DOM посреди жеста. И touchmove не пассивный только на время жеста.
      target.addEventListener('touchmove', onMove, { passive: false })
      target.addEventListener('touchend', onEnd)
      target.addEventListener('touchcancel', reset)
      armStale()
    }

    function onMove(event: Event) {
      const e = event as TouchEvent
      if (!gesture) return
      if (e.touches.length !== 1) return reset()
      armStale()
      const touch = e.touches[0]!
      const dx = touch.clientX - gesture.x
      const dy = touch.clientY - gesture.y
      if (!gesture.pulling) {
        // Вбок — это карусель или таблица; вверх — обычная прокрутка.
        if (Math.abs(dx) > SLOP && Math.abs(dx) >= Math.abs(dy)) return void finish()
        if (dy < -SLOP) return void finish()
        if (dy <= SLOP) return
        if (pageScrollTop() > 0) return void finish()
        gesture.pulling = true
        // Отсчёт с этого места, чтобы значок не прыгал на величину порога.
        gesture.y = touch.clientY
        setState('pulling')
      }
      // Иначе браузер сам прокрутит или обновит страницу целиком.
      if (e.cancelable) e.preventDefault()
      gesture.distance = resist(touch.clientY - gesture.y)
      setDistance(gesture.distance)
    }

    function onEnd() {
      const ended = finish()
      if (!ended?.pulling) return
      if (ended.distance < PULL_THRESHOLD) {
        setState('idle')
        setDistance(0)
        return
      }
      busy.current = true
      setState('refreshing')
      setDistance(PULL_HOLD)
      setDone(false)
      let timer: ReturnType<typeof setTimeout> | undefined
      const limit = new Promise<void>((resolve) => (timer = setTimeout(resolve, REFRESH_TIMEOUT)))
      void Promise.race([Promise.resolve(refresh.current?.()).catch(() => undefined), limit]).then(
        () => {
          clearTimeout(timer)
          busy.current = false
          if (!alive) return
          setState('idle')
          setDistance(0)
          setDone(true)
        },
      )
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    return () => {
      alive = false
      window.removeEventListener('touchstart', onStart)
      // Экран без жеста (визит агента): значок не остаётся висеть.
      finish()
      busy.current = false
      setState('idle')
      setDistance(0)
    }
  }, [enabled, media])

  const ready = state === 'refreshing' || distance >= PULL_THRESHOLD
  return (
    <>
      {state !== 'idle' && (
        <div
          className="pull-refresh"
          data-state={state}
          data-ready={ready ? '' : undefined}
          style={{ transform: `translate(-50%, ${distance}px)` }}
          aria-hidden="true"
        >
          {state === 'refreshing' ? (
            <Spinner size={20} />
          ) : (
            <span
              className="pull-refresh-arrow"
              style={{ opacity: Math.min(1, distance / PULL_THRESHOLD) }}
            >
              <Icon name="back" size={20} />
            </span>
          )}
        </div>
      )}
      {/* aria-live без role="status": у экранов свои строки состояния, этой с ними не спорить. */}
      <p className="visually-hidden pull-refresh-status" aria-live="polite">
        {state === 'refreshing' ? t('app.refresh.refreshing') : done ? t('app.refresh.done') : ''}
      </p>
    </>
  )
}
