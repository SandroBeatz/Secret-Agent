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
} from './pullRefresh'

type State = 'idle' | 'pulling' | 'refreshing'

/**
 * «Потянуть вниз, чтобы обновить» на телефоне. В установленном приложении своего обновления у
 * браузера нет, а перезагрузка страницы целиком не нужна: заново запрашиваются данные открытых
 * экранов (TanStack Query). Подключён в общем макете роли, а не в каждом экране.
 */
export function PullToRefresh({
  enabled,
  onRefresh,
}: {
  enabled: boolean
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
    const phone = window.matchMedia?.(PHONE_QUERY)
    let alive = true
    // Жест: где начался, решено ли уже, что это «потянуть», и сколько натянуто.
    let gesture: { x: number; y: number; pulling: boolean; distance: number } | null = null

    const reset = () => {
      gesture = null
      setState('idle')
      setDistance(0)
    }

    const onStart = (e: TouchEvent) => {
      if (busy.current) return
      // Второй палец (масштаб): это уже не «потянуть».
      if (e.touches.length !== 1) {
        if (gesture?.pulling) reset()
        else gesture = null
        return
      }
      if (!phone?.matches || !canStartAt(e.target)) return
      const touch = e.touches[0]!
      gesture = { x: touch.clientX, y: touch.clientY, pulling: false, distance: 0 }
    }

    const onMove = (e: TouchEvent) => {
      if (!gesture) return
      if (e.touches.length !== 1) return reset()
      const touch = e.touches[0]!
      const dx = touch.clientX - gesture.x
      const dy = touch.clientY - gesture.y
      if (!gesture.pulling) {
        // Вбок — это карусель или таблица; вверх — обычная прокрутка.
        if (Math.abs(dx) > SLOP && Math.abs(dx) >= Math.abs(dy)) return void (gesture = null)
        if (dy < -SLOP) return void (gesture = null)
        if (dy <= SLOP) return
        if (pageScrollTop() > 0) return void (gesture = null)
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

    const onEnd = () => {
      if (!gesture?.pulling) return void (gesture = null)
      const ready = gesture.distance >= PULL_THRESHOLD
      gesture = null
      if (!ready) return reset()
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
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', reset)
    return () => {
      alive = false
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', reset)
      // Экран без жеста (визит агента): значок не остаётся висеть.
      gesture = null
      busy.current = false
      setState('idle')
      setDistance(0)
    }
  }, [enabled])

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
