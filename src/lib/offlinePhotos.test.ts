import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cacheVisit,
  cachedVisit,
  clearOffline,
  currentPhotos,
  draftOf,
  forgetPhotosOverLimit,
  freshVisit,
  loadMark,
  localPhotosOf,
  pendingCount,
  pendingTasks,
  photosOverLimit,
  queuePhoto,
  RECEIPT,
  removePhoto,
  resetOfflineForTests,
  retryRejected,
  setOfflineUser,
  sync,
  syncAll,
  syncState,
  unsentCount,
  uploadProgress,
  visitPhotoCount,
  withDraft,
} from './offline'
import { allLocalPhotos, putLocalPhoto, type LocalPhoto } from './photos'
import type { Visit } from './visit'

// Фото без сети, очередь в IndexedDB и загрузка без дублей (#22, решения в #78).
// IndexedDB — настоящая логика photos.ts поверх fake-indexeddb; сжатие подменено, потому что
// в jsdom нет canvas и createImageBitmap.

const compress = vi.hoisted(() => ({ fail: false }))
vi.mock('./photos', async (original) => ({
  ...(await original<typeof import('./photos')>()),
  compressPhoto: vi.fn(async (file: Blob) => {
    if (compress.fail) throw new Error('format')
    return file
  }),
}))

type StorageError = { statusCode?: string; status?: number; message: string }
type DbError = { code?: string; message: string; hint?: string }

/** Сервер: хранилище и таблица photos. Ключи — путь файла и id строки, как в базе. */
const server = vi.hoisted(() => ({
  files: new Map<string, unknown>(),
  /** Все попытки загрузки по порядку (путь), в том числе неудачные. */
  uploads: [] as string[],
  uploadOptions: [] as Record<string, unknown>[],
  rows: new Map<string, Record<string, unknown>>(),
  /** Все попытки вставки строки фото, с опциями. */
  inserts: [] as { row: Record<string, unknown>; options: Record<string, unknown> }[],
  removedFiles: [] as string[],
  deletedRows: [] as string[],
  /** Отчёт задания, который найдёт select по assignment_id. */
  report: { id: 'r1' } as { id: string } | null,
  /** Ошибка загрузки файла; applied — файл всё же записан (обрыв после записи). */
  uploadFail: null as
    ((path: string, n: number) => { error: StorageError; applied?: boolean } | null) | null,
  rowFail: null as ((id: string) => { error: DbError; applied?: boolean } | null) | null,
  deleteRowFail: null as DbError | null,
  removeFileFail: null as StorageError | null,
  /** Пока не null, загрузка файла ждёт: так видно, что происходит во время отправки. */
  gate: null as ((path: string) => Promise<void> | null) | null,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === 'reports')
        return {
          select: () => {
            const filter = {
              eq: () => filter,
              maybeSingle: () => Promise.resolve({ data: server.report, error: null }),
            }
            return filter
          },
        }
      if (table === 'answers')
        return {
          upsert: () => Promise.resolve({ error: null }),
        }
      if (table !== 'photos') throw new Error(`unexpected table ${table}`)
      return {
        upsert: (row: Record<string, unknown>, options: Record<string, unknown>) => {
          server.inserts.push({ row, options })
          const id = row.id as string
          const fail = server.rowFail?.(id)
          if (!fail || fail.applied) {
            if (server.rows.has(id)) {
              if (!options.ignoreDuplicates)
                return Promise.resolve({ error: { code: '23505', message: 'dup' } })
            } else server.rows.set(id, row)
          }
          return Promise.resolve({ error: fail?.error ?? null })
        },
        delete: () => ({
          eq: (_column: string, id: string) => {
            if (server.deleteRowFail) return Promise.resolve({ error: server.deleteRowFail })
            server.deletedRows.push(id)
            server.rows.delete(id)
            return Promise.resolve({ error: null })
          },
        }),
      }
    },
    storage: {
      from: (bucket: string) => {
        if (bucket !== 'reports') throw new Error(`unexpected bucket ${bucket}`)
        return {
          upload: async (path: string, blob: unknown, options: Record<string, unknown>) => {
            server.uploads.push(path)
            server.uploadOptions.push(options)
            await server.gate?.(path)
            const n = server.uploads.filter((p) => p === path).length
            const fail = server.uploadFail?.(path, n)
            if (!fail || fail.applied) {
              if (server.files.has(path) && !options.upsert)
                return { data: null, error: { statusCode: '409', status: 400, message: 'exists' } }
              server.files.set(path, blob)
            }
            return fail ? { data: null, error: fail.error } : { data: { path }, error: null }
          },
          remove: async (paths: string[]) => {
            if (server.removeFileFail) return { data: null, error: server.removeFileFail }
            for (const path of paths) {
              server.removedFiles.push(path)
              server.files.delete(path)
            }
            return { data: [], error: null }
          },
        }
      },
    },
  }),
}))

const USER = 'agent-1'
const TASK = 'g1'

const visit = (patch: Partial<Visit> = {}): Visit => ({
  task: { id: TASK, status: 'in_progress', questionnaire_version_id: 'v1' } as Visit['task'],
  report: { id: 'r1', waiter_name: null, visit_started_at: null, visit_ended_at: null, guests: 2 },
  sections: [],
  categories: [],
  answers: {},
  photos: [],
  ...patch,
})

const online = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })

const image = (n: number) => new Blob([`photo-${n}`], { type: 'image/jpeg' })

/** id снятых фото по порядку; для удобства разбора типизированы как непустые. */
type Ids = [string, string, string, string, string, string, ...string[]]

/** Снять n фото визита (без вопроса): возвращает id в порядке съёмки. */
async function shoot(n: number, taskId = TASK): Promise<Ids> {
  for (let i = 1; i <= n; i += 1) {
    const problem = await queuePhoto(taskId, null, image(i))
    expect(problem).toBeNull()
  }
  return localPhotosOf(taskId).map((p) => p.id) as Ids
}

const path = (id: string, taskId = TASK, user = USER) => `${taskId}/${user}/${id}.jpg`

function deferred() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => (release = resolve))
  return { promise, release }
}

/** Дождаться, пока загрузка фото из IndexedDB при входе разложит их по заданиям. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  resetOfflineForTests()
  online(true)
  compress.fail = false
  server.files.clear()
  server.rows.clear()
  server.uploads = []
  server.uploadOptions = []
  server.inserts = []
  server.removedFiles = []
  server.deletedRows = []
  server.report = { id: 'r1' }
  server.uploadFail = null
  server.rowFail = null
  server.deleteRowFail = null
  server.removeFileFail = null
  server.gate = null
  setOfflineUser(USER)
  await settle()
  cacheVisit(visit())
})
afterEach(async () => {
  // Фоновая работа теста (стирание IndexedDB, отправка) не должна перетекать в следующий.
  online(false)
  await settle()
  online(true)
})

describe('15 фото без сети (критерий готовности #22)', () => {
  it('без сети фото ждут на телефоне: в IndexedDB, в счётчике, ни одного запроса', async () => {
    online(false)
    const ids = await shoot(15)
    await sync(TASK)
    expect(ids).toHaveLength(15)
    expect(new Set(ids).size).toBe(15)
    expect(server.uploads).toEqual([])
    expect(server.inserts).toEqual([])
    expect((await allLocalPhotos(USER)).map((p) => p.id).sort()).toEqual([...ids].sort())
    expect(pendingCount()).toBe(15)
    expect(unsentCount()).toBe(15)
    expect(pendingTasks()).toEqual([TASK])
    expect(syncState(TASK)).toBe('local')
  })

  it('появилась сеть — все 15 на сервере ровно по одному разу, телефон пуст', async () => {
    online(false)
    const ids = await shoot(15)
    online(true)
    await syncAll()

    expect([...server.files.keys()].sort()).toEqual(ids.map((id) => path(id)).sort())
    expect([...server.rows.keys()].sort()).toEqual([...ids].sort())
    expect(server.uploads).toHaveLength(15)
    expect(server.inserts).toHaveLength(15)
    for (const id of ids)
      expect(server.rows.get(id)).toEqual({
        id,
        report_id: 'r1',
        question_id: null,
        storage_path: path(id),
      })
    // Порядок съёмки сохраняется.
    expect(server.uploads).toEqual(ids.map((id) => path(id)))
    expect(localPhotosOf(TASK)).toEqual([])
    expect(await allLocalPhotos(USER)).toEqual([])
    expect(pendingCount()).toBe(0)
    expect(syncState(TASK)).toBe('saved')
    expect(currentPhotos(TASK).map((p) => p.id)).toEqual(ids)
  })

  it('старое фото с вопросом на телефоне уходит со своим вопросом, путь «задание/агент/id.jpg»', async () => {
    online(false)
    await queuePhoto(TASK, 'q7', image(1))
    const photo = localPhotosOf(TASK)[0]!
    online(true)
    await sync(TASK)
    expect(server.uploadOptions[0]).toMatchObject({ contentType: 'image/jpeg' })
    expect(server.rows.get(photo.id)).toMatchObject({
      question_id: 'q7',
      storage_path: `${TASK}/${USER}/${photo.id}.jpg`,
    })
  })

  it('приложение закрыли без сети: после запуска фото на месте и уходят при появлении сети', async () => {
    online(false)
    const ids = await shoot(15)
    // «Закрыть приложение»: всё в памяти пропало, остались localStorage и IndexedDB.
    resetOfflineForTests()
    setOfflineUser(USER)
    await settle()
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual(ids)
    expect(pendingCount()).toBe(15)

    online(true)
    await syncAll()
    expect([...server.rows.keys()].sort()).toEqual([...ids].sort())
    expect(server.uploads).toHaveLength(15)
    expect(await allLocalPhotos(USER)).toEqual([])
  })

  it('при запуске с сетью фото с прошлого раза уходят сами', async () => {
    online(false)
    const ids = await shoot(3)
    resetOfflineForTests()
    online(true)
    setOfflineUser(USER)
    await vi.waitFor(() => expect(server.rows.size).toBe(3))
    await syncAll()
    expect([...server.rows.keys()].sort()).toEqual([...ids].sort())
    expect(server.uploads).toHaveLength(3)
  })

  it('визит ещё не начат на сервере: фото ждут отчёта и не теряются', async () => {
    cacheVisit(visit({ report: null }))
    server.report = null
    await shoot(2)
    await sync(TASK)
    expect(server.uploads).toEqual([])
    expect(localPhotosOf(TASK)).toHaveLength(2)
    expect(await allLocalPhotos(USER)).toHaveLength(2)
    expect(syncState(TASK)).toBe('local')

    server.report = { id: 'r9' }
    await sync(TASK)
    expect([...server.rows.values()].map((r) => r.report_id)).toEqual(['r9', 'r9'])
    expect(localPhotosOf(TASK)).toEqual([])
  })
})

describe('обрыв посреди загрузки и повтор', () => {
  it('сеть пропала на 6-м фото: 5 на сервере, 10 ждут, задание не отклонено; повтор доводит без дублей', async () => {
    online(false)
    const ids = await shoot(15)
    online(true)
    server.uploadFail = (p) =>
      p === path(ids[5]) ? { error: { message: 'Failed to fetch' } } : null
    await syncAll()

    expect([...server.rows.keys()].sort()).toEqual(ids.slice(0, 5).sort())
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual(ids.slice(5))
    expect((await allLocalPhotos(USER)).map((p) => p.id).sort()).toEqual(ids.slice(5).sort())
    expect(draftOf(TASK).rejected).toBeUndefined()
    expect(syncState(TASK)).toBe('local')
    expect(pendingCount()).toBe(10)
    expect(uploadProgress(TASK)).toBeNull()

    server.uploadFail = null
    await syncAll()
    expect([...server.rows.keys()].sort()).toEqual([...ids].sort())
    expect(server.files.size).toBe(15)
    // Каждый файл, кроме оборвавшегося, загружен один раз; оборвавшийся — дважды, в тот же путь.
    expect(server.uploads.filter((p) => p === path(ids[5]))).toHaveLength(2)
    expect(server.uploads).toHaveLength(16)
    expect(pendingCount()).toBe(0)
  })

  it('файл записан, а ответ не дошёл: повтор перезаписывает тот же путь (upsert), второй строки нет', async () => {
    const [id] = await (async () => {
      online(false)
      return shoot(1)
    })()
    online(true)
    server.uploadFail = (_p, n) =>
      n === 1 ? { error: { message: 'Failed to fetch' }, applied: true } : null
    await sync(TASK)
    expect(server.files.has(path(id))).toBe(true)
    expect(server.rows.size).toBe(0)
    expect(localPhotosOf(TASK)).toHaveLength(1)

    await sync(TASK)
    expect(server.uploadOptions.every((o) => o.upsert === true)).toBe(true)
    expect(server.files.size).toBe(1)
    expect([...server.rows.keys()]).toEqual([id])
    expect(localPhotosOf(TASK)).toEqual([])
  })

  it('строка вставлена, а ответ не дошёл: повтор не создаёт вторую строку', async () => {
    online(false)
    const [id] = await shoot(1)
    online(true)
    let first = true
    server.rowFail = () => {
      if (!first) return null
      first = false
      return { error: { message: 'Failed to fetch' }, applied: true }
    }
    await sync(TASK)
    expect(server.rows.size).toBe(1)
    expect(localPhotosOf(TASK)).toHaveLength(1)
    expect(draftOf(TASK).rejected).toBeUndefined()

    await sync(TASK)
    expect(server.inserts).toHaveLength(2)
    expect(server.inserts.every((i) => i.options.ignoreDuplicates === true)).toBe(true)
    expect(server.inserts.every((i) => i.row.id === id)).toBe(true)
    expect([...server.rows.keys()]).toEqual([id])
    expect(localPhotosOf(TASK)).toEqual([])
    expect(currentPhotos(TASK).map((p) => p.id)).toEqual([id])
  })

  it('5xx хранилища и истёкший токен — повторяем, а не отклоняем', async () => {
    online(false)
    await shoot(1)
    online(true)
    for (const error of [
      { statusCode: '500', status: 500, message: 'internal' },
      { statusCode: '502', status: 502, message: 'bad gateway' },
      // Истёк вход: токен обновится, тогда и повторим (как для ответов в #21).
      { statusCode: '401', status: 401, message: 'jwt expired' },
      { message: 'Failed to fetch' },
    ]) {
      server.uploadFail = () => ({ error })
      await sync(TASK)
      expect(draftOf(TASK).rejected).toBeUndefined()
      expect(localPhotosOf(TASK)).toHaveLength(1)
    }
  })

  it('прогресс «отправлено N из M» во время загрузки и пропадает после', async () => {
    online(false)
    const ids = await shoot(5)
    online(true)
    const hold = deferred()
    server.gate = (p) => (p === path(ids[2]) ? hold.promise : null)
    const running = syncAll()
    await vi.waitFor(() => expect(server.uploads).toContain(path(ids[2])))
    expect(uploadProgress(TASK)).toEqual({ done: 2, total: 5 })
    expect(syncState(TASK)).toBe('sending')
    hold.release()
    await running
    expect(uploadProgress(TASK)).toBeNull()
    expect(syncState(TASK)).toBe('saved')
  })
})

describe('удаление фото', () => {
  it('неотправленное фото удаляется с телефона сразу и не уходит на сервер', async () => {
    online(false)
    const [a, b] = await shoot(2)
    await removePhoto(TASK, a)
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual([b])
    expect((await allLocalPhotos(USER)).map((p) => p.id)).toEqual([b])
    expect(pendingCount()).toBe(1)
    online(true)
    await syncAll()
    expect([...server.rows.keys()]).toEqual([b])
    expect(server.uploads).toEqual([path(b)])
  })

  it('удалили фото, которое ждёт своей очереди, пока грузится другое: оно не уходит', async () => {
    online(false)
    const [a, b, c] = await shoot(3)
    online(true)
    const hold = deferred()
    server.gate = (p) => (p === path(a) ? hold.promise : null)
    const running = syncAll()
    await vi.waitFor(() => expect(server.uploads).toContain(path(a)))
    await removePhoto(TASK, b)
    hold.release()
    await running
    expect([...server.rows.keys()].sort()).toEqual([a, c].sort())
    expect(server.uploads).not.toContain(path(b))
    expect(await allLocalPhotos(USER)).toEqual([])
  })

  it('удалили фото, пока именно оно грузится: на сервере его не остаётся (#78 п. 6)', async () => {
    online(false)
    const [a] = await shoot(1)
    online(true)
    const hold = deferred()
    server.gate = () => hold.promise
    const running = sync(TASK)
    await vi.waitFor(() => expect(server.uploads).toContain(path(a)))
    await removePhoto(TASK, a)
    expect(localPhotosOf(TASK)).toEqual([])
    hold.release()
    await running
    await syncAll()
    // Агент удалил фото — в отчёте его быть не должно, ни строкой, ни файлом.
    expect(currentPhotos(TASK)).toEqual([])
    expect(server.rows.has(a)).toBe(false)
    expect(server.files.has(path(a))).toBe(false)
  })

  it('отправленное фото без сети: пропадает из отчёта сразу, с сервера — при связи', async () => {
    cacheVisit(visit({ photos: [{ id: 'p1', question_id: 'q1', storage_path: path('p1') }] }))
    server.rows.set('p1', { id: 'p1' })
    server.files.set(path('p1'), 'x')
    online(false)
    await removePhoto(TASK, 'p1')
    expect(currentPhotos(TASK)).toEqual([])
    expect(withDraft(cachedVisit(TASK)!).photos).toEqual([])
    expect(pendingCount()).toBe(1)
    expect(syncState(TASK)).toBe('local')
    await sync(TASK)
    expect(server.rows.has('p1')).toBe(true)

    // Закрыли приложение: удаление не забыто.
    resetOfflineForTests()
    setOfflineUser(USER)
    await settle()
    expect(currentPhotos(TASK)).toEqual([])

    online(true)
    await syncAll()
    expect(server.deletedRows).toEqual(['p1'])
    expect(server.removedFiles).toEqual([path('p1')])
    expect(draftOf(TASK).deletedPhotos ?? []).toEqual([])
    expect(cachedVisit(TASK)!.photos).toEqual([])
    expect(pendingCount()).toBe(0)
  })

  it('отправленное фото, обрыв при удалении: удаление ждёт следующей попытки', async () => {
    cacheVisit(visit({ photos: [{ id: 'p1', question_id: 'q1', storage_path: path('p1') }] }))
    server.rows.set('p1', { id: 'p1' })
    server.deleteRowFail = { message: 'Failed to fetch' }
    await removePhoto(TASK, 'p1')
    await sync(TASK)
    expect(draftOf(TASK).deletedPhotos?.map((p) => p.id)).toEqual(['p1'])
    expect(currentPhotos(TASK)).toEqual([])
    server.deleteRowFail = null
    await sync(TASK)
    expect(server.rows.has('p1')).toBe(false)
    expect(draftOf(TASK).deletedPhotos ?? []).toEqual([])
  })

  it('файл отправленного фото уже не удалить (403): удаление не висит в очереди вечно', async () => {
    cacheVisit(visit({ photos: [{ id: 'p1', question_id: 'q1', storage_path: path('p1') }] }))
    server.rows.set('p1', { id: 'p1' })
    server.removeFileFail = { statusCode: '403', status: 403, message: 'rls' }
    await removePhoto(TASK, 'p1')
    await sync(TASK)
    expect(server.rows.has('p1')).toBe(false)
    expect(draftOf(TASK).deletedPhotos ?? []).toEqual([])
    expect(pendingCount()).toBe(0)
  })

  it('обрыв при удалении файла: удаление файла повторится', async () => {
    cacheVisit(visit({ photos: [{ id: 'p1', question_id: 'q1', storage_path: path('p1') }] }))
    server.rows.set('p1', { id: 'p1' })
    server.files.set(path('p1'), 'x')
    server.removeFileFail = { message: 'Failed to fetch' }
    await removePhoto(TASK, 'p1')
    await sync(TASK)
    expect(draftOf(TASK).deletedPhotos?.map((p) => p.id)).toEqual(['p1'])
    server.removeFileFail = null
    await sync(TASK)
    expect(server.files.has(path('p1'))).toBe(false)
    expect(draftOf(TASK).deletedPhotos ?? []).toEqual([])
  })

  it('снимок с сервера, загруженный до удаления, не возвращает удалённое фото', async () => {
    const ref = { id: 'p1', question_id: 'q1', storage_path: path('p1') }
    cacheVisit(visit({ photos: [ref] }))
    online(false)
    await removePhoto(TASK, 'p1')
    const snapshot = visit({ photos: [ref] })
    expect(withDraft(snapshot).photos).toEqual([])
    expect(currentPhotos(TASK, [ref])).toEqual([])
  })
})

describe('отказ хранилища', () => {
  it('403: задание отклонено, фото не потеряно, само больше не повторяется; «Повторить» отправляет', async () => {
    online(false)
    const ids = await shoot(3)
    online(true)
    server.uploadFail = () => ({
      error: {
        statusCode: '403',
        status: 403,
        message: 'new row violates row-level security policy',
      },
    })
    await syncAll()
    expect(draftOf(TASK).rejected).toBe('forbidden')
    expect(syncState(TASK)).toBe('rejected')
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual(ids)
    expect(await allLocalPhotos(USER)).toHaveLength(3)
    expect(server.rows.size).toBe(0)
    // Отклонённое не считается «ждёт отправки», но и не потеряно.
    expect(pendingCount()).toBe(0)
    expect(unsentCount()).toBe(3)

    const before = server.uploads.length
    await syncAll()
    expect(server.uploads).toHaveLength(before)

    // Отклонение переживает перезапуск приложения.
    resetOfflineForTests()
    setOfflineUser(USER)
    await settle()
    await syncAll()
    expect(syncState(TASK)).toBe('rejected')
    expect(server.uploads).toHaveLength(before)

    server.uploadFail = null
    retryRejected(TASK)
    await sync(TASK)
    expect([...server.rows.keys()].sort()).toEqual([...ids].sort())
    expect(syncState(TASK)).toBe('saved')
  })

  it('403 только в status (без statusCode) — тоже окончательный отказ', async () => {
    online(false)
    await shoot(1)
    online(true)
    server.uploadFail = () => ({ error: { status: 403, message: 'Forbidden' } })
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBe('forbidden')
  })

  it('слишком большой файл или не тот тип — отклонено как ошибка сервера, фото на месте', async () => {
    for (const statusCode of ['413', '415']) {
      resetOfflineForTests()
      globalThis.indexedDB = new IDBFactory()
      setOfflineUser(USER)
      await settle()
      cacheVisit(visit())
      online(false)
      await shoot(1)
      online(true)
      server.uploadFail = () => ({ error: { statusCode, status: 400, message: 'too big' } })
      await sync(TASK)
      expect(draftOf(TASK).rejected).toBe('server')
      expect(localPhotosOf(TASK)).toHaveLength(1)
    }
  })

  it('отказ базы при записи строки фото (RLS) — отклонено, фото на телефоне', async () => {
    online(false)
    await shoot(1)
    online(true)
    server.rowFail = () => ({ error: { code: '42501', message: 'rls' } })
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBe('forbidden')
    expect(localPhotosOf(TASK)).toHaveLength(1)
  })

  it('новое фото к отклонённому заданию снова запускает отправку? — нет: отказ держится до «Повторить»', async () => {
    online(false)
    await shoot(1)
    online(true)
    server.uploadFail = () => ({ error: { statusCode: '403', status: 403, message: 'rls' } })
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBe('forbidden')
    const before = server.uploads.length
    await queuePhoto(TASK, 'q1', image(9))
    await sync(TASK)
    expect(server.uploads).toHaveLength(before)
    expect(localPhotosOf(TASK)).toHaveLength(2)
  })
})

describe('выход и несколько агентов на телефоне', () => {
  it('выход стирает фото агента из IndexedDB и счётчиков, чужие фото не трогает', async () => {
    await putLocalPhoto({
      id: 'other',
      user: 'agent-2',
      taskId: 'g2',
      questionId: 'q1',
      blob: image(0),
      createdAt: 1,
    } satisfies LocalPhoto)
    online(false)
    await shoot(3)
    clearOffline()
    expect(localPhotosOf(TASK)).toEqual([])
    expect(pendingCount()).toBe(0)
    expect(unsentCount()).toBe(0)
    expect(pendingTasks()).toEqual([])
    await vi.waitFor(async () => expect(await allLocalPhotos(USER)).toEqual([]))
    expect((await allLocalPhotos('agent-2')).map((p) => p.id)).toEqual(['other'])
  })

  it('после выхода и нового входа того же агента стёртые фото не возвращаются', async () => {
    online(false)
    await shoot(5)
    clearOffline()
    setOfflineUser(null)
    setOfflineUser(USER)
    await settle()
    expect(localPhotosOf(TASK)).toEqual([])
    expect(pendingCount()).toBe(0)
  })

  it('выход посреди загрузки: оставшиеся фото не уходят и не остаются на телефоне', async () => {
    online(false)
    const [a, b, c] = await shoot(3)
    online(true)
    const hold = deferred()
    server.gate = (p) => (p === path(a) ? hold.promise : null)
    const running = syncAll()
    await vi.waitFor(() => expect(server.uploads).toContain(path(a)))
    clearOffline()
    setOfflineUser(null)
    hold.release()
    await running
    expect(server.uploads).not.toContain(path(b))
    expect(server.uploads).not.toContain(path(c))
    // Стирание IndexedDB идёт в фоне; гонку с немедленным новым входом проверяет тест выше.
    await vi.waitFor(async () => expect(await allLocalPhotos(USER)).toEqual([]))
    online(false)
    setOfflineUser(USER)
    await settle()
    expect(localPhotosOf(TASK)).toEqual([])
    expect(pendingCount()).toBe(0)
  })

  it('другой агент на том же телефоне не видит и не отправляет чужие фото', async () => {
    online(false)
    const ids = await shoot(2)
    setOfflineUser('agent-2')
    await settle()
    expect(localPhotosOf(TASK)).toEqual([])
    expect(pendingCount()).toBe(0)
    online(true)
    await syncAll()
    expect(server.uploads).toEqual([])

    // Вернулся первый агент: его фото на месте и уходят уже от его имени.
    online(false)
    setOfflineUser(USER)
    await settle()
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual(ids)
    online(true)
    await syncAll()
    expect(server.uploads).toEqual(ids.map((id) => path(id)))
  })

  it('без входа фото не принимается', async () => {
    setOfflineUser(null)
    expect(await queuePhoto(TASK, 'q1', image(1))).toBe('storage')
  })
})

describe('съёмка', () => {
  it('файл не открылся — «format», на телефоне ничего', async () => {
    compress.fail = true
    expect(await queuePhoto(TASK, 'q1', image(1))).toBe('format')
    expect(localPhotosOf(TASK)).toEqual([])
    expect(await allLocalPhotos(USER)).toEqual([])
    expect(pendingCount()).toBe(0)
  })

  it('IndexedDB недоступна — «storage», фото не делает вид, что сохранено', async () => {
    const broken = {
      open: () => {
        const request = {} as IDBOpenDBRequest & { error: DOMException }
        setTimeout(() => {
          Object.defineProperty(request, 'error', { value: new DOMException('quota') })
          request.onerror?.(new Event('error'))
        })
        return request
      },
    }
    globalThis.indexedDB = broken as unknown as IDBFactory
    expect(await queuePhoto(TASK, 'q1', image(1))).toBe('storage')
    expect(localPhotosOf(TASK)).toEqual([])
    expect(pendingCount()).toBe(0)
  })

  it('больше 15 фото визита не принимается: «limit», на телефоне 15', async () => {
    online(false)
    const results = []
    for (let i = 0; i < 17; i += 1) results.push(await queuePhoto(TASK, null, image(i)))
    expect(results.filter((r) => r === null)).toHaveLength(15)
    expect(results.slice(15)).toEqual(['limit', 'limit'])
    expect(localPhotosOf(TASK)).toHaveLength(15)
    online(true)
    await sync(TASK)
    expect(server.rows.size).toBe(15)
  })

  it('фото разных заданий не смешиваются', async () => {
    cacheVisit(
      visit({ task: { ...visit().task, id: 'g2' }, report: { ...visit().report!, id: 'r2' } }),
    )
    online(false)
    const [a] = await shoot(1, TASK)
    const [b] = await shoot(1, 'g2')
    expect(pendingTasks().sort()).toEqual([TASK, 'g2'])
    online(true)
    await syncAll()
    expect(server.rows.get(a)).toMatchObject({ report_id: 'r1', storage_path: path(a, TASK) })
    expect(server.rows.get(b)).toMatchObject({ report_id: 'r2', storage_path: path(b, 'g2') })
  })
})

describe('лимит фото визита: 15 на отчёт', () => {
  const sent = (id: string, question_id: string | null = null) => ({
    id,
    question_id,
    storage_path: path(id),
  })

  it('считаются и отправленные, и ждущие на телефоне; чек не считается', async () => {
    cacheVisit(visit({ photos: [sent('p1'), sent('p2', 'q1')] }))
    online(false)
    await shoot(3)
    await queuePhoto(TASK, RECEIPT, image(99))
    expect(visitPhotoCount(TASK)).toBe(5)
  })

  it('на лимите новое фото не принимается, чек — принимается', async () => {
    cacheVisit(visit({ photos: Array.from({ length: 10 }, (_, i) => sent(`p${i}`)) }))
    online(false)
    await shoot(5)
    expect(await queuePhoto(TASK, null, image(50))).toBe('limit')
    expect(await queuePhoto(TASK, RECEIPT, image(51))).toBeNull()
    expect(visitPhotoCount(TASK)).toBe(15)
  })

  it('удалили фото на лимите — можно снять другое', async () => {
    cacheVisit(visit({ photos: Array.from({ length: 15 }, (_, i) => sent(`p${i}`)) }))
    online(false)
    expect(await queuePhoto(TASK, null, image(1))).toBe('limit')
    await removePhoto(TASK, 'p3')
    expect(visitPhotoCount(TASK)).toBe(14)
    expect(await queuePhoto(TASK, null, image(2))).toBeNull()
    expect(withDraft(cachedVisit(TASK)!).photos).toHaveLength(14)
  })

  it('отправленное фото после загрузки остаётся в снимке, загруженном до отправки', async () => {
    online(false)
    const [a] = await shoot(1)
    const mark = loadMark()
    online(true)
    await sync(TASK)
    const stale = visit({ photos: [] })
    expect(freshVisit(stale, mark).photos?.map((p) => p.id)).toEqual([a])
  })
})

describe('база не приняла фото сверх лимита', () => {
  const limit = {
    code: '23514',
    message: 'К отчёту можно приложить не больше 15 фото',
    hint: 'photo_limit',
  }

  it('фото снимается с телефона, файл удаляется, остальное уходит; задание не отклонено', async () => {
    online(false)
    const [a, b, c] = await shoot(3)
    // С другого телефона отчёт уже добит до 15: база не принимает b.
    server.rowFail = (id) => (id === b ? { error: limit } : null)
    online(true)
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBeUndefined()
    expect([...server.rows.keys()].sort()).toEqual([a, c].sort())
    expect(server.files.has(path(b))).toBe(false)
    expect(server.removedFiles).toContain(path(b))
    expect(localPhotosOf(TASK)).toEqual([])
    expect(photosOverLimit(TASK)).toBe(1)
    expect(syncState(TASK)).toBe('saved')
    forgetPhotosOverLimit(TASK)
    expect(photosOverLimit(TASK)).toBe(0)
  })

  it('файл не удалился (сеть): удаление повторится при следующей отправке', async () => {
    online(false)
    const [a] = await shoot(1)
    server.rowFail = () => ({ error: limit })
    server.removeFileFail = { message: 'Failed to fetch' }
    online(true)
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBeUndefined()
    expect(draftOf(TASK).deletedPhotos?.map((p) => p.storage_path)).toEqual([path(a)])
    server.removeFileFail = null
    await sync(TASK)
    expect(server.files.has(path(a))).toBe(false)
    expect(draftOf(TASK).deletedPhotos ?? []).toEqual([])
  })

  it('другой отказ 23514 (вопрос не из версии) — по-прежнему окончательный', async () => {
    online(false)
    await shoot(1)
    server.rowFail = () => ({ error: { code: '23514', message: 'Вопрос не из версии' } })
    online(true)
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBe('server')
    expect(localPhotosOf(TASK)).toHaveLength(1)
    expect(photosOverLimit(TASK)).toBe(0)
  })
})

describe('лимит 15 и база (tester)', () => {
  // Как триггер photos_check_limit: новая строка сверх 15 — отказ 23514, повтор уже
  // записанной (тот же id) проходит.
  const limitTrigger = (id: string) =>
    !server.rows.has(id) && server.rows.size >= 15
      ? {
          error: {
            code: '23514',
            message: 'К отчёту можно приложить не больше 15 фото',
            hint: 'photo_limit',
          },
        }
      : null
  const onServer = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const ref = { id: `p${i}`, question_id: null, storage_path: path(`p${i}`) }
      server.rows.set(ref.id, { ...ref, report_id: 'r1' })
      server.files.set(ref.storage_path, 'x')
      return ref
    })

  it('без сети удалили отправленное на лимите и сняли новое: при связи сначала удаление, база не отказывает', async () => {
    cacheVisit(visit({ photos: onServer(15) }))
    server.rowFail = limitTrigger
    online(false)
    await removePhoto(TASK, 'p3')
    const [fresh] = await shoot(1)
    online(true)
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBeUndefined()
    expect(server.rows.size).toBe(15)
    expect(server.rows.has('p3')).toBe(false)
    expect(server.rows.has(fresh)).toBe(true)
    expect(localPhotosOf(TASK)).toEqual([])
    expect(syncState(TASK)).toBe('saved')
  })

  it('обрыв после записи 15-го фото: повтор не упирается в лимит и не дублирует', async () => {
    online(false)
    const ids = await shoot(15)
    const last = ids[14]!
    let dropped = false
    server.rowFail = (id) => {
      if (id === last && !dropped) {
        dropped = true
        // Строка записана, ответ потерян.
        return { error: { message: 'Failed to fetch' }, applied: true }
      }
      return limitTrigger(id)
    }
    online(true)
    await sync(TASK)
    expect(server.rows.size).toBe(15)
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual([last])
    await sync(TASK)
    expect(draftOf(TASK).rejected).toBeUndefined()
    expect(server.rows.size).toBe(15)
    expect(localPhotosOf(TASK)).toEqual([])
    expect(server.inserts.filter((i) => i.row.id === last)).toHaveLength(2)
  })

  it('старые фото к вопросу, ещё на телефоне, входят в те же 15', async () => {
    online(false)
    for (let i = 0; i < 5; i += 1) expect(await queuePhoto(TASK, 'q7', image(i))).toBeNull()
    await shoot(10)
    expect(visitPhotoCount(TASK)).toBe(15)
    expect(await queuePhoto(TASK, null, image(99))).toBe('limit')
    expect(await queuePhoto(TASK, 'q7', image(98))).toBe('limit')
  })

  it('удалили ещё не отправленное фото на лимите — место освободилось', async () => {
    online(false)
    const ids = await shoot(15)
    expect(await queuePhoto(TASK, null, image(50))).toBe('limit')
    await removePhoto(TASK, ids[0])
    expect(visitPhotoCount(TASK)).toBe(14)
    expect(await queuePhoto(TASK, null, image(51))).toBeNull()
    expect(localPhotosOf(TASK)).toHaveLength(15)
  })

  it('чек на лимите фото визита заменяется и в счёт не входит', async () => {
    online(false)
    await shoot(15)
    expect(await queuePhoto(TASK, RECEIPT, image(1))).toBeNull()
    expect(await queuePhoto(TASK, RECEIPT, image(2))).toBeNull()
    expect(localPhotosOf(TASK).filter((p) => p.questionId === RECEIPT)).toHaveLength(1)
    expect(visitPhotoCount(TASK)).toBe(15)
  })

  it('лимит считается по заданию: у другого задания свои 15', async () => {
    online(false)
    await shoot(15)
    cacheVisit(visit({ task: { ...visit().task, id: 'g2' } }))
    expect(await queuePhoto('g2', null, image(1))).toBeNull()
    expect(visitPhotoCount('g2')).toBe(1)
  })
})
