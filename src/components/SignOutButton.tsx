import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { signOut } from '../lib/auth'
import { pendingCount, syncAll } from '../lib/offline'
import { Button } from './Button'
import { Dialog } from './Dialog'

/**
 * «Выйти». Если на телефоне остались неотправленные ответы (#21), сначала спрашиваем:
 * после выхода черновик стирается.
 */
export function SignOutButton() {
  const { t } = useTranslation()
  const [pending, setPending] = useState(0)
  return (
    <>
      <Button
        variant="danger"
        className="align-start"
        onClick={() => {
          const count = pendingCount()
          if (count > 0) {
            setPending(count)
            void syncAll()
          } else void signOut()
        }}
      >
        {t('auth.signOut')}
      </Button>
      <Dialog
        open={pending > 0}
        onClose={() => setPending(0)}
        title={t('auth.signOutPending.title')}
        description={t('auth.signOutPending.text', { count: pending })}
        actions={
          <>
            <Button variant="light" onClick={() => setPending(0)}>
              {t('auth.signOutPending.stay')}
            </Button>
            <Button variant="danger" onClick={() => void signOut()}>
              {t('auth.signOutPending.confirm')}
            </Button>
          </>
        }
      />
    </>
  )
}
