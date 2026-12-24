import { useEffect, useState } from 'react'
import { loadManagerPhoto } from '../../lib/manager'

/** Фото отчёта управляющему: файл приходит из функции, без пути в хранилище. */
export function ManagerImage({
  report,
  photo,
  alt,
  className,
}: {
  report: string
  photo: string
  alt: string
  className?: string
}) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    let made: string | null = null
    void loadManagerPhoto(report, photo).then((blob) => {
      if (!alive || !blob) return
      made = URL.createObjectURL(blob)
      setUrl(made)
    })
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [report, photo])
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
