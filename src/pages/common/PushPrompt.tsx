import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import {
  enablePush,
  install,
  pushLater,
  setPushLater,
  useCanInstall,
  usePushState,
  type PushState,
} from '../../lib/push'

type Result = 'enabled' | 'denied' | 'failed' | null

/** Шаги «На экран Домой» для iPhone (макет AgentInstall). */
function IosSteps() {
  const { t } = useTranslation()
  const steps = [
    [t('pushPrompt.step1'), t('pushPrompt.step1Hint')],
    [t('pushPrompt.step2'), t('pushPrompt.step2Hint')],
    [t('pushPrompt.step3'), t('pushPrompt.step3Hint')],
  ]
  return (
    <ol className="install-steps" aria-label={t('pushPrompt.steps')}>
      {steps.map(([title, hint], i) => (
        <li key={title}>
          <span className="install-step-n" aria-hidden="true">
            {i + 1}
          </span>
          <span>
            <strong>{title}</strong>
            <span className="muted">{hint}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

function ResultNote({ result }: { result: Result }) {
  const { t } = useTranslation()
  return (
    <p
      className={
        result === 'enabled'
          ? 'auth-notice auth-notice-info'
          : result
            ? 'auth-notice auth-notice-error'
            : 'visually-hidden'
      }
      role="status"
    >
      {result ? t(`pushPrompt.${result}`) : ''}
    </p>
  )
}

function useEnable(refresh: () => void) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result>(null)
  async function enable() {
    setBusy(true)
    setResult(null)
    const answer = await enablePush()
    setResult(answer === 'dismissed' ? null : answer)
    setBusy(false)
    refresh()
  }
  return { busy, result, enable }
}

/** Подписка в браузере есть, но сервер её не сохранил: для человека пуши ещё не включены. */
const effective = (state: PushState, result: Result): PushState =>
  result === 'failed' && state === 'enabled' ? 'default' : state

/**
 * Приглашение включить пуши (#28). Сначала объясняем зачем, разрешение спрашиваем только по
 * кнопке. «Позже» прячет карточку на этом устройстве: включить можно в профиле.
 */
export function PushPrompt() {
  const { t } = useTranslation()
  const { state: raw, refresh } = usePushState()
  const canInstall = useCanInstall()
  const [hidden, setHidden] = useState(pushLater)
  const { busy, result, enable } = useEnable(refresh)
  const state = raw && effective(raw, result)

  const wanted = state === 'install' || state === 'default' || canInstall
  // После нажатия карточка остаётся с ответом: агент видит, что вышло, даже при отказе.
  if (hidden || state === null || (!wanted && !result)) return null
  if (result === 'enabled' && state === 'enabled') {
    return <ResultNote result={result} />
  }

  function later() {
    setPushLater()
    setHidden(true)
    document.getElementById('tasks-title')?.focus()
  }

  return (
    <section className="card stack-tight push-prompt" aria-labelledby="push-prompt-title">
      <h2 id="push-prompt-title">{t('pushPrompt.title')}</h2>
      <p className="muted">
        {t('pushPrompt.text')} {state === 'install' && t('pushPrompt.iosText')}
      </p>
      {state === 'install' && (
        // Шаги свёрнуты: текущее задание остаётся на первом экране.
        <details className="install-details">
          <summary>{t('pushPrompt.steps')}</summary>
          <IosSteps />
        </details>
      )}
      <ResultNote result={result} />
      <div className="row">
        {state === 'default' && (
          <Button disabled={busy} onClick={() => void enable()}>
            {busy ? t('pushPrompt.enabling') : t('pushPrompt.allow')}
          </Button>
        )}
        {canInstall && (
          <Button variant="secondary" onClick={() => void install()}>
            {t('pushPrompt.install')}
          </Button>
        )}
        <Button variant="ghost" onClick={later}>
          {result === 'denied' ? t('pushPrompt.ok') : t('pushPrompt.later')}
        </Button>
      </div>
    </section>
  )
}

const DEVICE_TEXT: Record<PushState, string> = {
  enabled: 'pushPrompt.deviceEnabled',
  default: 'pushPrompt.deviceOff',
  denied: 'pushPrompt.denied',
  install: 'pushPrompt.deviceInstall',
  unsupported: 'pushPrompt.deviceUnsupported',
}

/** В настройках: включены ли пуши на этом устройстве, и кнопка, если ещё нет. */
export function DevicePush() {
  const { t } = useTranslation()
  const { state: raw, refresh } = usePushState()
  const canInstall = useCanInstall()
  const { busy, result, enable } = useEnable(refresh)
  const state = raw && effective(raw, result)
  if (state === null) return null
  return (
    <div className="stack-tight device-push">
      <p role="status">
        <strong>{t('pushPrompt.device')}</strong>
        <br />
        <span className="muted">{t(DEVICE_TEXT[state] as 'pushPrompt.deviceOff')}</span>
      </p>
      {state === 'install' && <IosSteps />}
      {/* Отказ уже объясняет строка состояния выше. */}
      {result === 'failed' && <ResultNote result={result} />}
      <div className="row">
        {state === 'default' && (
          <Button variant="secondary" disabled={busy} onClick={() => void enable()}>
            {busy ? t('pushPrompt.enabling') : t('pushPrompt.allow')}
          </Button>
        )}
        {canInstall && (
          <Button variant="secondary" onClick={() => void install()}>
            {t('pushPrompt.install')}
          </Button>
        )}
      </div>
    </div>
  )
}
