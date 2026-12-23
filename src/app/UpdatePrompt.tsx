import { useTranslation } from 'react-i18next'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Button } from '../components/Button'
import { pendingCount, syncAll } from '../lib/offline'

/**
 * Новая версия приложения (#21). Ставится только по кнопке: страница не перезагрузится
 * посреди опросника. Черновик лежит в хранилище телефона и обновление его не трогает,
 * но перед перезагрузкой пробуем отправить всё, что накопилось.
 */
export function UpdatePrompt() {
  const { t } = useTranslation()
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW()
  if (!needRefresh) return null
  return (
    <div className="update-prompt" role="status">
      <span>{t(pendingCount() > 0 ? 'app.update.textPending' : 'app.update.text')}</span>
      <div className="update-prompt-actions">
        <Button variant="light" size="sm" onClick={() => setNeedRefresh(false)}>
          {t('app.update.later')}
        </Button>
        <Button
          size="sm"
          onClick={() => {
            void syncAll().finally(() => void updateServiceWorker(true))
          }}
        >
          {t('app.update.reload')}
        </Button>
      </div>
    </div>
  )
}
