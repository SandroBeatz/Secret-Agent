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
  const path = photo.uploaded?.storage_path
  useEffect(() => {
    if (photo.local) {
      const objectUrl = URL.createObjectURL(photo.local.blob)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrl(objectUrl)
      return () => URL.revokeObjectURL(objectUrl)
    }
    if (!path) return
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
  }, [photo.local, path, online])
  return url
}

/** Фото из хранилища по пути: превью в отчёте заведению. Пока ссылки нет — пустая рамка. */
export function StoredImage({
  path,
  alt,
  className,
}: {
  path: string
  alt: string
  className?: string
}) {
  const url = usePhotoUrl({
    id: path,
    local: null,
    uploaded: { id: path, question_id: null, storage_path: path },
  })
  return url ? (
    <img className={className} src={url} alt={alt} loading="lazy" />
  ) : (
    <span
      className={[className, 'stored-image-empty'].filter(Boolean).join(' ')}
      role="img"
      aria-label={alt}
    />
  )
}

export function QuestionPhotos({
  taskId,
  questionId,
  uploaded,
  required,
  disabled,
  single,
}: {
  taskId: string
  questionId: string
  uploaded: PhotoRef[]
  required: boolean
  /** Отчёта ещё нет (визит не начат): фото некуда прикладывать. */
  disabled?: boolean
  /** Одно фото (чек, #23): новое заменяет прежнее, удаления нет. */
  single?: boolean
}) {
  const { t } = useTranslation()
  useOffline()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PhotoProblem | null>(null)
  const [open, setOpen] = useState<Shown | null>(null)
  const strip = useRef<HTMLUListElement>(null)
  const hintId = `photo-hint-${questionId}`

  /** Окно снимается целиком, поэтому фокус возвращаем сами: на фото или на «Добавить». */
  function closeView(focusId: string | null) {
    setOpen(null)
    requestAnimationFrame(() => {
      const thumb = focusId
        ? strip.current?.querySelector<HTMLElement>(`[data-photo="${focusId}"]`)
        : null
      ;(thumb ?? input.current)?.focus()
    })
  }
  const pending = localPhotosOf(taskId).filter((p) => p.questionId === questionId)
  const all: Shown[] = [
    ...uploaded
      .filter((p) => p.question_id === questionId)
      .map((p) => ({ id: p.id, local: null, uploaded: p })),
    ...pending.map((p) => ({ id: p.id, local: p, uploaded: null })),
  ]
  // У чека виден последний снимок: ещё не отправленный заменяет отправленный.
  const shown = single ? all.slice(-1) : all
  const addLabel = single ? (shown.length > 0 ? 'receipt.replace' : 'receipt.add') : 'photos.add'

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
      <ul
        ref={strip}
        className="photo-strip"
        aria-label={t(single ? 'receipt.title' : 'photos.list')}
      >
        {shown.map((photo, index) => (
          <li key={photo.id}>
            <PhotoThumb
              photo={photo}
              id={photo.id}
              label={single ? t('receipt.open') : t('photos.open', { number: index + 1 })}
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
              multiple={!single}
              disabled={busy || disabled}
              aria-describedby={required && shown.length === 0 ? hintId : undefined}
              className="visually-hidden"
              onChange={(event) => void add(event.target.files)}
            />
            {busy ? <Spinner size={20} /> : <Icon name="camera" size={22} />}
            {single && shown.length > 0 && !busy && (
              <span className="photo-add-text" aria-hidden="true">
                {t('receipt.replaceShort')}
              </span>
            )}
            <span className="visually-hidden">{t(busy ? 'photos.adding' : addLabel)}</span>
          </label>
        </li>
      </ul>
      {required && shown.length === 0 && (
        <p id={hintId} className="field-hint">
          {t('photos.requiredHint')}
        </p>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {t(`photos.problems.${problem}`)}
        </p>
      )}
      {open && (
        <PhotoDialog
          photo={open}
          onClose={() => closeView(open.id)}
          onDelete={
            single
              ? undefined
              : () => {
                  void removePhoto(taskId, open.id)
                  const index = shown.findIndex((p) => p.id === open.id)
                  const next = shown[index + 1] ?? shown[index - 1]
                  closeView(next?.id ?? null)
                }
          }
        />
      )}
    </div>
  )
}

function PhotoThumb({
  photo,
  id,
  label,
  onOpen,
}: {
  photo: Shown
  id: string
  label: string
  onOpen: () => void
}) {
  const { t } = useTranslation()
  const url = usePhotoUrl(photo)
  return (
    <button
      type="button"
      className="photo-thumb"
      data-photo={id}
      aria-label={label}
      onClick={onOpen}
    >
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
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const url = usePhotoUrl(photo)
  const { online } = useOffline()
  const [broken, setBroken] = useState(false)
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
          {onDelete && (
            <Button variant="danger" onClick={onDelete}>
              {t('photos.delete')}
            </Button>
          )}
        </>
      }
    >
      {url && !broken ? (
        <img
          className="photo-full"
          src={url}
          alt={t('photos.viewTitle')}
          onError={() => setBroken(true)}
        />
      ) : broken ? (
        <p className="muted">{t('photos.broken')}</p>
      ) : online ? (
        <div className="photo-full-loading" role="status" aria-label={t('photos.loading')}>
          <Spinner />
        </div>
      ) : (
        <p className="muted">{t('photos.unavailable')}</p>
      )}
    </Dialog>
  )
}

/** Фото отчёта только для просмотра: экран проверки куратора (#24). */
export function ReportPhotos({ photos, label }: { photos: PhotoRef[]; label: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<Shown | null>(null)
  const strip = useRef<HTMLUListElement>(null)
  const shown: Shown[] = photos.map((p) => ({ id: p.id, local: null, uploaded: p }))
  if (shown.length === 0) return null
  return (
    <>
      <ul ref={strip} className="photo-strip" aria-label={label}>
        {shown.map((photo, index) => (
          <li key={photo.id}>
            <PhotoThumb
              photo={photo}
              id={photo.id}
              label={t('photos.open', { number: index + 1 })}
              onOpen={() => setOpen(photo)}
            />
          </li>
        ))}
      </ul>
      {open && (
        <PhotoDialog
          photo={open}
          onClose={() => {
            const id = open.id
            setOpen(null)
            requestAnimationFrame(() =>
              strip.current?.querySelector<HTMLElement>(`[data-photo="${id}"]`)?.focus(),
            )
          }}
        />
      )}
    </>
  )
}
