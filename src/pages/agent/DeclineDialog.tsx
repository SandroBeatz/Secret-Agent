import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { CheckField, TextAreaField } from '../../components/Field'
import {
  DECLINE_REASONS,
  declineText,
  type AgentTask,
  type DeclineReason,
} from '../../lib/agentTasks'
import { changeAssignment } from '../../lib/assignments'

/** Отказ от задания: причина из списка и комментарий. Куратор увидит их и переназначит. */
export function DeclineDialog({
  task,
  onClose,
  onDone,
  onStale,
}: {
  task: AgentTask
  onClose: () => void
  onDone: () => void
  /** Задание успело измениться (просрочено, переназначено): экрану стоит перезагрузить его. */
  onStale?: () => void
}) {
  const { t } = useTranslation()
  const [reason, setReason] = useState<DeclineReason | null>(null)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [commentError, setCommentError] = useState(false)
  const commentField = useRef<HTMLTextAreaElement>(null)
  // Один id на повторы после ошибки сети: второе нажатие не станет вторым действием.
  const request = useRef(crypto.randomUUID())

  async function confirm() {
    if (!reason) return
    const text = declineText(t(`agentTasks.declineDialog.reasons.${reason}`), reason, comment)
    if (!text) {
      setCommentError(true)
      commentField.current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    const result = await changeAssignment(task.id, 'decline', {
      comment: text,
      request: request.current,
    })
    setBusy(false)
    if (result.error) {
      setError(t(`assignment.errors.${result.error}`))
      if (result.error !== 'network') onStale?.()
      return
    }
    onDone()
  }

  return (
    <Dialog
      open
      onClose={() => {
        // Пока идёт запрос, окно не закрывается: иначе действие уйдёт без ведома человека.
        if (!busy) onClose()
      }}
      title={t('agentTasks.declineDialog.title')}
      description={
        task.curator_name
          ? t('agentTasks.declineDialog.text', { curator: task.curator_name })
          : t('agentTasks.declineDialog.textNoCurator')
      }
      actions={
        <>
          <Button variant="light" onClick={onClose} disabled={busy}>
            {t('agentTasks.declineDialog.back')}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={!reason || busy}
            onClick={() => void confirm()}
          >
            {t('agentTasks.declineDialog.confirm')}
          </Button>
        </>
      }
    >
      <div className="stack-tight">
        <p className="muted">
          {t('agentTasks.detail.place', { brand: task.brand_name, address: task.address })}
        </p>
        <fieldset className="agent-reasons">
          <legend className="visually-hidden">{t('agentTasks.declineDialog.reasonLabel')}</legend>
          {DECLINE_REASONS.map((value) => (
            <CheckField
              key={value}
              radio
              name="decline-reason"
              checked={reason === value}
              onChange={() => {
                setReason(value)
                setCommentError(false)
              }}
              label={t(`agentTasks.declineDialog.reasons.${value}`)}
            />
          ))}
        </fieldset>
        <TextAreaField
          ref={commentField}
          label={
            reason === 'other'
              ? t('agentTasks.declineDialog.commentRequired')
              : t('agentTasks.declineDialog.comment')
          }
          hint={reason === 'other' ? t('agentTasks.declineDialog.commentHint') : undefined}
          error={commentError ? t('agentTasks.declineDialog.commentHint') : undefined}
          required={reason === 'other'}
          value={comment}
          onChange={(event) => {
            setComment(event.target.value)
            setCommentError(false)
          }}
        />
        {error && (
          <p className="auth-notice auth-notice-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}
