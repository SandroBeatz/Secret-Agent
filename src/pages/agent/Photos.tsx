import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { Icon } from '../../components/Icon'
import { Spinner } from '../../components/Spinner'
import {
  forgetPhotosOverLimit,
  localPhotosOf,
  photosOverLimit,
  queuePhoto,
  RECEIPT,
  removePhoto,
  useOffline,
} from '../../lib/offline'
import type { LocalPhoto, PhotoProblem, PhotoRef } from '../../lib/photos'
import { getSupabase } from '../../lib/supabase'

// Фото визита и чек (#22, #23): снять или выбрать из галереи, посмотреть, удалить.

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

/**
 * Снять или выбрать фото: фото визита (questionId null, не больше max) или чек (single).
 * Фото визита к вопросу не привязываются.
 */
export function PhotoPicker({
  taskId,
  questionId,
  uploaded,
  label,
  max,
  disabled,
  single,
}: {
  taskId: string
  /** null — фото визита; RECEIPT — чек. */
  questionId: string | null
  uploaded: PhotoRef[]
  /** Подпись списка фото для читалки. */
  label: string
  /** Сколько фото можно приложить; на лимите кнопка «Добавить» скрывается. */
  max?: number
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

  /** Окно снимается целиком, поэтому фокус возвращаем сами: на фото или на «Добавить». */
  function closeView(focusId: string | null) {
    setOpen(null)
    requestAnimationFrame(() => {
      const thumb = focusId
        ? strip.current?.querySelector<HTMLElement>(`[data-photo="${focusId}"]`)
        : null
      ;(thumb ?? input.current ?? strip.current?.querySelector<HTMLElement>('button'))?.focus()
    })
  }
  // У фото визита вопроса нет; старые фото с вопросом тоже видны здесь.
  const mine = (id: string | null) => (questionId === null ? id !== RECEIPT : id === questionId)
  const pending = localPhotosOf(taskId).filter((p) => mine(p.questionId ?? null))
  const all: Shown[] = [
    ...uploaded
      .filter((p) => mine(p.question_id))
      .map((p) => ({ id: p.id, local: null, uploaded: p })),
    ...pending.map((p) => ({ id: p.id, local: p, uploaded: null })),
  ]
  // У чека виден последний снимок: ещё не отправленный заменяет отправленный.
  const shown = single ? all.slice(-1) : all
  const full = max !== undefined && shown.length >= max
  const addLabel = single ? (shown.length > 0 ? 'receipt.replace' : 'receipt.add') : 'photos.add'

  async function add(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    setProblem(null)
    for (const file of Array.from(files)) {
      const result = await queuePhoto(taskId, questionId, file)
      if (result) setProblem(result)
      if (result === 'limit') break
    }
    setBusy(false)
    if (input.current) input.current.value = ''
  }

  return (
    <div className="question-photos">
      <ul ref={strip} className="photo-strip" aria-label={label}>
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
        {!full && (
          <li>
            <label className={`photo-add${busy || disabled ? ' photo-add-busy' : ''}`}>
              <input
                ref={input}
                type="file"
                accept="image/*"
                multiple={!single}
                disabled={busy || disabled}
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
        )}
      </ul>
      {max !== undefined && (
        <p className="field-hint" aria-live="polite">
          {full
            ? t('submit.photosFull', { max })
            : t('submit.photosCount', { count: shown.length, max })}
        </p>
      )}
      {max !== undefined && photosOverLimit(taskId) > 0 && (
        <p className="field-error" role="alert">
          {t('photos.overLimit', { count: photosOverLimit(taskId), max })}{' '}
          <button
            type="button"
            className="link-button"
            onClick={() => forgetPhotosOverLimit(taskId)}
          >
            {t('photos.overLimitOk')}
          </button>
        </p>
      )}
      {problem && problem !== 'limit' && (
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
  caption,
  onClose,
  onDelete,
}: {
  photo: Shown
  /** Подпись фото: у старых фото — вопрос, к которому его приложили. */
  caption?: string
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
      description={photo.local ? t('photos.notSent') : caption}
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
export function ReportPhotos({
  photos,
  label,
  caption,
}: {
  photos: PhotoRef[]
  label: string
  /** Подпись отдельного фото, например вопрос у старых фото. */
  caption?: (photo: PhotoRef) => string | undefined
}) {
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
              label={[
                t('photos.open', { number: index + 1 }),
                photo.uploaded && caption?.(photo.uploaded),
              ]
                .filter(Boolean)
                .join('. ')}
              onOpen={() => setOpen(photo)}
            />
          </li>
        ))}
      </ul>
      {open && (
        <PhotoDialog
          photo={open}
          caption={open.uploaded ? caption?.(open.uploaded) : undefined}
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
