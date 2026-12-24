import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { loadManagerPhoto } from '../../lib/manager'
import { LoadError, queryKeys } from '../../lib/query'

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
  // Файл в кэше: повторный заход на отчёт не скачивает фото заново. Фото не меняется.
  const { data: blob } = useQuery({
    queryKey: queryKeys.manager.photo(report, photo),
    queryFn: async () => {
      const file = await loadManagerPhoto(report, photo)
      // Не пришло — не кэшируем пустоту: следующий заход попробует снова.
      if (!file) throw new LoadError('network')
      return file
    },
    staleTime: Infinity,
  })
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) return
    const made = URL.createObjectURL(blob)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(made)
    return () => {
      URL.revokeObjectURL(made)
      setUrl(null)
    }
  }, [blob])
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
