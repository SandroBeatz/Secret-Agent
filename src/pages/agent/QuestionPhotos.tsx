import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { Icon } from '../../components/Icon'
import { Spinner } from '../../components/Spinner'
import { localPhotosOf, queuePhoto, removePhoto, useOffline } from '../../lib/offline'
import type { LocalPhoto, PhotoProblem, PhotoRef } from '../../lib/photos'
import { getSupabase } from '../../lib/supabase'

// Фото к вопросу (#22): снять или выбрать из галереи, посмотреть, удалить.

type Shown = { id: string; local: LocalPhoto | null; uploaded: PhotoRef | null }

/** Временные ссылки на фото из закрытого хранилища: живут час, храним, пока открыта вкладка. */
const signed = new Map<string, { url: string; until: number }>()

function usePhotoUrl(photo: Shown): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const { online } = useOffline()
  useEffect(() => {
    if (photo.local) {
      const objectUrl = URL.createObjectURL(photo.local.blob)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrl(objectUrl)
      return () => URL.revokeObjectURL(objectUrl)
    }
    const path = photo.uploaded!.storage_path
    const cached = signed.get(path)
    if (cached && cached.until > Date.now()) return setUrl(cached.url)
    if (!online) return
    let alive = true
    void getSupabase()
      .storage.from('reports')
      .createSignedUrl(path, 3600)
      .then(({ data }) => {
        if (!data || !alive) return
        signed.set(path, { url: data.signedUrl, until: Date.now() + 50 * 60 * 1000 })
        setUrl(data.signedUrl)
      })
    return () => {
      alive = false
    }
  }, [photo.local, photo.uploaded, online])
  return url
}

export function QuestionPhotos({
  taskId,
  questionId,
  uploaded,
  required,
  disabled,
}: {
  taskId: string
  questionId: string
  uploaded: PhotoRef[]
  required: boolean
  /** Отчёта ещё нет (визит не начат): фото некуда прикладывать. */
  disabled?: boolean
}) {
  const { t } = useTranslation()
  useOffline()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PhotoProblem | null>(null)
  const [open, setOpen] = useState<Shown | null>(null)
  const pending = localPhotosOf(taskId).filter((p) => p.questionId === questionId)
  const shown: Shown[] = [
    ...uploaded
      .filter((p) => p.question_id === questionId)
      .map((p) => ({ id: p.id, local: null, uploaded: p })),
    ...pending.map((p) => ({ id: p.id, local: p, uploaded: null })),
  ]

  async function add(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    setProblem(null)
    for (const file of Array.from(files)) {
      const result = await queuePhoto(taskId, questionId, file)
      if (result) setProblem(result)
    }
    setBusy(false)
    if (input.current) input.current.value = ''
  }

  return (
    <div className="question-photos">
      <ul className="photo-strip" aria-label={t('photos.list')}>
        {shown.map((photo, index) => (
          <li key={photo.id}>
            <PhotoThumb
              photo={photo}
              label={t('photos.open', { number: index + 1 })}
              onOpen={() => setOpen(photo)}
            />
          </li>
        ))}
        <li>
          <label className={`photo-add${busy || disabled ? ' photo-add-busy' : ''}`}>
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              disabled={busy || disabled}
              className="visually-hidden"
              onChange={(event) => void add(event.target.files)}
            />
            {busy ? <Spinner size={20} /> : <Icon name="camera" size={22} />}
            <span className="visually-hidden">{t(busy ? 'photos.adding' : 'photos.add')}</span>
          </label>
        </li>
      </ul>
      {required && shown.length === 0 && <p className="field-hint">{t('photos.requiredHint')}</p>}
      {problem && (
        <p className="field-error" role="alert">
          {t(`photos.problems.${problem}`)}
        </p>
      )}
      {open && (
        <PhotoDialog
          photo={open}
          onClose={() => setOpen(null)}
          onDelete={() => {
            void removePhoto(taskId, open.id)
            setOpen(null)
          }}
        />
      )}
    </div>
  )
}

function PhotoThumb({ photo, label, onOpen }: { photo: Shown; label: string; onOpen: () => void }) {
  const { t } = useTranslation()
  const url = usePhotoUrl(photo)
  return (
    <button type="button" className="photo-thumb" aria-label={label} onClick={onOpen}>
      {url ? <img src={url} alt="" /> : <span className="photo-thumb-empty" aria-hidden="true" />}
      {photo.local && <span className="photo-thumb-local">{t('photos.onPhone')}</span>}
    </button>
  )
}

function PhotoDialog({
  photo,
  onClose,
  onDelete,
}: {
  photo: Shown
  onClose: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const url = usePhotoUrl(photo)
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('photos.viewTitle')}
      description={photo.local ? t('photos.notSent') : undefined}
      actions={
        <>
          <Button variant="light" onClick={onClose}>
            {t('photos.close')}
          </Button>
          <Button variant="danger" onClick={onDelete}>
            {t('photos.delete')}
          </Button>
        </>
      }
    >
      {url ? (
        <img className="photo-full" src={url} alt={t('photos.viewTitle')} />
      ) : (
        <p className="muted">{t('photos.unavailable')}</p>
      )}
    </Dialog>
  )
}
