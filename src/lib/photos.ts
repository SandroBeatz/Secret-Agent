// Фото визита (#22): сжатие на телефоне и очередь файлов без сети.
//
// Агент прикладывает фото к отчёту на шаге «Чек и отзыв», без выбора вопроса: не больше
// MAX_PHOTOS. У старых фото может быть вопрос, у новых — нет.
//
// Снимок перерисовывается на canvas: длинная сторона — не больше 1600 px, JPEG. Перерисовка
// выбрасывает все метаданные файла (геометку, модель телефона, время). HEIC с iPhone
// браузер Safari открывает сам; где не открывает — агент видит ошибку формата.
//
// Несжатое не храним. Сжатые снимки ждут отправки в IndexedDB: localStorage для файлов
// мал. id фото создаётся на телефоне и становится именем файла и id строки в базе,
// поэтому повторная отправка после обрыва не создаёт дублей.

export const MAX_SIDE = 1600
/** Больше фото к отчёту не принимает и база (триггер photos_check_limit). */
export const MAX_PHOTOS = 15
const QUALITY = 0.8

/** Фото, которое уже на сервере. */
export interface PhotoRef {
  id: string
  question_id: string | null
  storage_path: string
}

/** Фото на телефоне: ещё не ушло на сервер. */
export interface LocalPhoto {
  id: string
  user: string
  taskId: string
  /** null — фото визита; RECEIPT — чек; id вопроса — у фото, снятых до перехода на фото визита. */
  questionId: string | null
  blob: Blob
  createdAt: number
}

export type PhotoProblem = 'format' | 'storage' | 'limit'

/** Размер после сжатия: длинная сторона не больше MAX_SIDE, пропорции сохраняются. */
export function fitSize(width: number, height: number, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

/** Сжать снимок: поворот по EXIF, не больше 1600 px, JPEG без метаданных. */
export async function compressPhoto(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('format')
  }
  const { width, height } = fitSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('format')
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', QUALITY),
  )
  if (!blob) throw new Error('format')
  return blob
}

/** Путь в хранилище: папка задания, папка агента, файл по id фото. Так требует RLS. */
export function photoPath(taskId: string, user: string, photoId: string) {
  return `${taskId}/${user}/${photoId}.jpg`
}

// ─── IndexedDB ────────────────────────────────────────────────────────────────

const DB = 'secret-agent'
const STORE = 'photos'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'id' })
      store.createIndex('task', ['user', 'taskId'])
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('indexeddb'))
  })
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode)
      const request = action(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error ?? new Error('indexeddb'))
      transaction.onabort = () => reject(transaction.error ?? new Error('indexeddb'))
    })
  } finally {
    db.close()
  }
}

export function putLocalPhoto(photo: LocalPhoto): Promise<unknown> {
  return run('readwrite', (store) => store.put(photo))
}

export function deleteLocalPhoto(id: string): Promise<unknown> {
  return run('readwrite', (store) => store.delete(id))
}

export function localPhotos(user: string, taskId: string): Promise<LocalPhoto[]> {
  return run('readonly', (store) => store.index('task').getAll([user, taskId])) as Promise<
    LocalPhoto[]
  >
}

/** Все фото агента на телефоне: по ним видно, какие задания ждут отправки. */
export function allLocalPhotos(user: string): Promise<LocalPhoto[]> {
  return run('readonly', (store) => store.getAll()).then((list) =>
    (list as LocalPhoto[]).filter((p) => p.user === user),
  )
}

/** Стереть все фото агента с телефона (после выхода). */
export async function clearLocalPhotos(user: string) {
  const list = await allLocalPhotos(user)
  for (const photo of list) await deleteLocalPhoto(photo.id)
}
