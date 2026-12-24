import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cacheVisit,
  cachedVisit,
  draftOf,
  freshVisit,
  loadMark,
  localPhotosOf,
  pendingCount,
  queueDetails,
  queuePhoto,
  queueRequirement,
  queueVisit,
  RECEIPT,
  resetOfflineForTests,
  retryRejected,
  setOfflineUser,
  sync,
  syncState,
  withDraft,
} from './offline'
import { allLocalPhotos } from './photos'
import type { Visit } from './visit'

// Чек, сумма, отзыв и требования без сети (#23, решения в #80, п. 6–7).
// IndexedDB — fake-indexeddb, сжатие фото подменено (в jsdom нет canvas).

vi.mock('./photos', async (original) => ({
  ...(await original<typeof import('./photos')>()),
  compressPhoto: vi.fn(async (file: Blob) => file),
}))

type Err = { code?: string; statusCode?: string; status?: number; message: string }

interface Call {
  table: string
  op: string
  values?: Record<string, unknown>
  id?: string
}

const server = vi.hoisted(() => ({
  calls: [] as Call[],
  report: {} as Record<string, unknown>,
  requirements: new Map<string, boolean>(),
  files: new Set<string>(),
  uploads: [] as string[],
  removed: [] as string[],
  photoRows: [] as Record<string, unknown>[],
  /** Ошибка отдельного запроса; applied — запись прошла, а ответ потерялся. */
  fail: null as ((call: Call) => { error: Err; applied?: boolean } | null) | null,
  removeFail: null as ((paths: string[]) => Err | null) | null,
  /** Пока не null, запросы ждут: так видно, что происходит во время отправки. */
  gate: null as Promise<void> | null,
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => ({
      select: () => {
        const filter = {
          eq: () => filter,
          maybeSingle: () => Promise.resolve({ data: { id: 'r1' }, error: null }),
        }
        return filter
      },
      update: (values: Record<string, unknown>) => ({
        eq: async (_column: string, id: string) => {
          const call: Call = { table, op: 'update', values, id }
          server.calls.push(call)
          await (server.gate ?? Promise.resolve())
          const fail = server.fail?.(call)
          if (!fail || fail.applied) {
            if (table === 'reports') Object.assign(server.report, values)
            if (table === 'assignment_requirements')
              server.requirements.set(id, values.is_done as boolean)
          }
          return { error: fail?.error ?? null }
        },
      }),
      upsert: (values: Record<string, unknown>) => {
        server.calls.push({ table, op: 'upsert', values })
        if (table === 'photos') server.photoRows.push(values)
        return Promise.resolve({ error: null })
      },
    }),
    storage: {
      from: () => ({
        upload: async (path: string) => {
          server.uploads.push(path)
          await (server.gate ?? Promise.resolve())
          server.files.add(path)
          return { data: { path }, error: null }
        },
        remove: async (paths: string[]) => {
          const error = server.removeFail?.(paths) ?? null
          if (error) return { data: null, error }
          for (const path of paths) {
            server.removed.push(path)
            server.files.delete(path)
          }
          return { data: [], error: null }
        },
      }),
    },
  }),
}))

const USER = 'agent-1'
const TASK = 'g1'
const OLD = `${TASK}/${USER}/old-receipt.jpg`

const visit = (patch: Partial<Visit> = {}): Visit => ({
  task: { id: TASK, status: 'in_progress', check_limit: 2000 } as Visit['task'],
  report: {
    id: 'r1',
    waiter_name: 'Официант',
    visit_started_at: null,
    visit_ended_at: null,
    guests: 2,
    review: 'Старый отзыв',
    receipt_amount: 1500,
    receipt_path: OLD,
  },
  sections: [],
  categories: [],
  answers: {},
  photos: [],
  requirements: [
    { id: 'req1', text: 'Горячее + напиток', position: 1, is_done: false },
    { id: 'req2', text: 'Оплатить картой', position: 2, is_done: false },
  ],
  ...patch,
})

const online = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })

const image = (n: number) => new Blob([`receipt-${n}`], { type: 'image/jpeg' })
const path = (id: string) => `${TASK}/${USER}/${id}.jpg`
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const network: Err = { message: 'TypeError: Failed to fetch' }

/** «Закрыть и открыть приложение»: память пропала, localStorage и IndexedDB на месте. */
async function restart() {
  resetOfflineForTests()
  setOfflineUser(USER)
  await settle()
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  resetOfflineForTests()
  online(true)
  server.calls = []
  server.report = { id: 'r1', receipt_path: OLD }
  server.requirements = new Map([
    ['req1', false],
    ['req2', false],
  ])
  server.files = new Set([OLD])
  server.uploads = []
  server.removed = []
  server.photoRows = []
  server.fail = null
  server.removeFail = null
  server.gate = null
  setOfflineUser(USER)
  await settle()
  cacheVisit(visit())
})
afterEach(async () => {
  online(false)
  await settle()
  online(true)
})

describe('сумма, отзыв и требования без сети', () => {
  it('без сети всё ждёт на телефоне и видно поверх сервера; запросов нет', async () => {
    online(false)
    queueDetails(TASK, { receipt_amount: 2340 })
    queueDetails(TASK, { review: 'Уютно' })
    queueRequirement(TASK, 'req2', true)
    await sync(TASK)
    expect(server.calls).toEqual([])
    expect(syncState(TASK)).toBe('local')
    // Чек и отзыв — одно изменение, требование — второе.
    expect(pendingCount()).toBe(2)
    const shown = withDraft(visit())
    expect(shown.report).toMatchObject({ receipt_amount: 2340, review: 'Уютно', guests: 2 })
    expect(shown.requirements?.map((r) => r.is_done)).toEqual([false, true])
  })

  it('приложение закрыли без сети: после запуска черновик на месте и уходит при сети', async () => {
    online(false)
    queueDetails(TASK, { receipt_amount: 2340, review: 'Уютно' })
    queueRequirement(TASK, 'req1', true)
    await restart()
    expect(withDraft(visit()).report).toMatchObject({ receipt_amount: 2340, review: 'Уютно' })
    expect(withDraft(visit()).requirements?.[0]?.is_done).toBe(true)

    online(true)
    await sync(TASK)
    expect(server.report).toMatchObject({ receipt_amount: 2340, review: 'Уютно' })
    expect(server.requirements.get('req1')).toBe(true)
    expect(draftOf(TASK)).toEqual({ answers: {} })
    expect(pendingCount()).toBe(0)
    // Кеш обновлён: следующий запуск без сети покажет отправленное.
    expect(cachedVisit(TASK)?.report).toMatchObject({ receipt_amount: 2340, review: 'Уютно' })
    expect(cachedVisit(TASK)?.requirements?.[0]?.is_done).toBe(true)
  })

  it('поля сливаются: ушла одна строка с обоими полями, без лишнего', async () => {
    online(false)
    queueDetails(TASK, { receipt_amount: 100 })
    queueDetails(TASK, { receipt_amount: 2340 })
    queueDetails(TASK, { review: 'Уютно' })
    // Отправки, запущенные самими правками, закончились без сети.
    await sync(TASK)
    online(true)
    await sync(TASK)
    const updates = server.calls.filter((c) => c.table === 'reports')
    expect(updates).toEqual([
      {
        table: 'reports',
        op: 'update',
        values: { receipt_amount: 2340, review: 'Уютно' },
        id: 'r1',
      },
    ])
  })

  it('отметки времени (#43): без сети на телефоне, после перезапуска целы, уходит последний объект', async () => {
    online(false)
    queueDetails(TASK, { time_marks: { seated: '2026-12-24T08:02:00.000Z' } })
    queueDetails(TASK, {
      time_marks: { seated: '2026-12-24T08:02:00.000Z', menu: '2026-12-24T08:09:00.000Z' },
    })
    // Очистили отметку: объект целиком заменяет прежний, ключ пропадает.
    queueDetails(TASK, { time_marks: { menu: '2026-12-24T08:09:00.000Z' } })
    await sync(TASK)
    expect(server.calls).toEqual([])
    await restart()
    expect(withDraft(visit()).report?.time_marks).toEqual({ menu: '2026-12-24T08:09:00.000Z' })

    online(true)
    await sync(TASK)
    expect(server.calls.filter((c) => c.table === 'reports')).toEqual([
      {
        table: 'reports',
        op: 'update',
        values: { time_marks: { menu: '2026-12-24T08:09:00.000Z' } },
        id: 'r1',
      },
    ])
    expect(cachedVisit(TASK)?.report?.time_marks).toEqual({ menu: '2026-12-24T08:09:00.000Z' })
  })

  it('правка начала визита без сети не прячет чек, отзыв и отметки времени', () => {
    online(false)
    const marks = { seated: '2026-12-24T08:02:00.000Z' }
    const base = visit({ report: { ...visit().report!, time_marks: marks } })
    queueVisit(base, {
      waiter_name: 'Новый',
      visit_started_at: null,
      visit_ended_at: null,
      guests: 3,
    })
    expect(withDraft(base).report).toMatchObject({
      id: 'r1',
      waiter_name: 'Новый',
      guests: 3,
      receipt_amount: 1500,
      review: 'Старый отзыв',
      time_marks: marks,
    })
  })

  it('отметки, чек и отзыв без сети: друг друга не затирают, уходят одной записью', async () => {
    online(false)
    queueDetails(TASK, { receipt_amount: 2340 })
    queueDetails(TASK, { time_marks: { seated: '2026-12-24T08:02:00.000Z' } })
    queueDetails(TASK, { review: 'Уютно' })
    queueDetails(TASK, {
      time_marks: { seated: '2026-12-24T08:02:00.000Z', bill: '2026-12-24T09:00:00.000Z' },
    })
    await restart()
    expect(withDraft(visit()).report).toMatchObject({
      receipt_amount: 2340,
      review: 'Уютно',
      receipt_path: OLD,
      time_marks: { seated: '2026-12-24T08:02:00.000Z', bill: '2026-12-24T09:00:00.000Z' },
    })
    online(true)
    await sync(TASK)
    expect(server.calls.filter((c) => c.table === 'reports')).toEqual([
      {
        table: 'reports',
        op: 'update',
        values: {
          receipt_amount: 2340,
          review: 'Уютно',
          time_marks: { seated: '2026-12-24T08:02:00.000Z', bill: '2026-12-24T09:00:00.000Z' },
        },
        id: 'r1',
      },
    ])
  })

  it('отметки уже на сервере: правка чека их не трогает', async () => {
    const marks = { seated: '2026-12-24T08:02:00.000Z' }
    cacheVisit(visit({ report: { ...visit().report!, time_marks: marks } }))
    queueDetails(TASK, { receipt_amount: 999 })
    await sync(TASK)
    const update = server.calls.find((c) => c.table === 'reports')
    expect(update?.values).toEqual({ receipt_amount: 999 })
    expect(cachedVisit(TASK)?.report?.time_marks).toEqual(marks)
  })

  it('обрыв сети на отправке отметок: черновик цел, повтор отправляет последний объект', async () => {
    server.fail = (call) => (call.table === 'reports' ? { error: network } : null)
    queueDetails(TASK, { time_marks: { seated: '2026-12-24T08:02:00.000Z' } })
    await sync(TASK)
    expect(draftOf(TASK).details?.row.time_marks).toEqual({ seated: '2026-12-24T08:02:00.000Z' })
    expect(syncState(TASK)).not.toBe('rejected')
    // Пока сети нет, отметку поправили.
    queueDetails(TASK, {
      time_marks: { seated: '2026-12-24T08:03:00.000Z', menu: '2026-12-24T08:09:00.000Z' },
    })
    await sync(TASK)
    server.fail = null
    server.calls = []
    await sync(TASK)
    expect(server.calls.filter((c) => c.table === 'reports')).toEqual([
      {
        table: 'reports',
        op: 'update',
        values: {
          time_marks: { seated: '2026-12-24T08:03:00.000Z', menu: '2026-12-24T08:09:00.000Z' },
        },
        id: 'r1',
      },
    ])
    expect(pendingCount()).toBe(0)
  })

  it('отметку поставили, пока уходила прежняя: на сервере и в кеше — последний объект', async () => {
    let release!: () => void
    server.gate = new Promise((resolve) => (release = resolve))
    queueDetails(TASK, { time_marks: { seated: '2026-12-24T08:02:00.000Z' } })
    const first = sync(TASK)
    await vi.waitFor(() => expect(server.calls).toHaveLength(1))
    const last = { seated: '2026-12-24T08:02:00.000Z', menu: '2026-12-24T08:09:00.000Z' }
    queueDetails(TASK, { time_marks: last })
    server.gate = null
    release()
    await first
    await sync(TASK)
    expect(server.report.time_marks).toEqual(last)
    expect(cachedVisit(TASK)?.report?.time_marks).toEqual(last)
    expect(pendingCount()).toBe(0)
  })

  it('обрыв на записи суммы: черновик цел, требования ждут; повтор отправляет всё', async () => {
    queueRequirement(TASK, 'req2', true)
    await sync(TASK)
    server.calls = []
    server.fail = (call) => (call.table === 'reports' ? { error: network } : null)
    online(false)
    queueDetails(TASK, { review: 'Уютно' })
    queueRequirement(TASK, 'req1', true)
    // Отправки, запущенные самими правками, закончились без сети.
    await sync(TASK)
    online(true)
    await sync(TASK)
    expect(draftOf(TASK).details?.row).toEqual({ review: 'Уютно' })
    expect(draftOf(TASK).requirements).toHaveProperty('req1')
    expect(server.requirements.get('req1')).toBe(false)
    expect(draftOf(TASK).rejected).toBeUndefined()

    server.fail = null
    await sync(TASK)
    expect(server.report.review).toBe('Уютно')
    expect(server.requirements.get('req1')).toBe(true)
    expect(pendingCount()).toBe(0)
  })

  it('ответ потерялся после записи: повтор пишет то же самое, без ошибок', async () => {
    let once = true
    server.fail = (call) =>
      call.table === 'reports' && once ? ((once = false), { error: network, applied: true }) : null
    online(false)
    queueDetails(TASK, { review: 'Уютно' })
    await sync(TASK)
    online(true)
    await sync(TASK)
    expect(draftOf(TASK).details).toBeDefined()
    await sync(TASK)
    expect(server.report.review).toBe('Уютно')
    expect(draftOf(TASK).details).toBeUndefined()
  })

  it('отзыв поправили, пока уходил прежний: уходит и новый, в кеше — новый', async () => {
    let release!: () => void
    server.gate = new Promise((resolve) => (release = resolve))
    queueDetails(TASK, { review: 'Первый' })
    const first = sync(TASK)
    await vi.waitFor(() => expect(server.calls).toHaveLength(1))
    queueDetails(TASK, { review: 'Второй' })
    server.gate = null
    release()
    await first
    await sync(TASK)
    expect(server.report.review).toBe('Второй')
    expect(cachedVisit(TASK)?.report?.review).toBe('Второй')
    expect(pendingCount()).toBe(0)
  })

  it('снятая отметка требования тоже уходит', async () => {
    server.requirements.set('req1', true)
    queueRequirement(TASK, 'req1', true)
    queueRequirement(TASK, 'req1', false)
    await sync(TASK)
    expect(server.requirements.get('req1')).toBe(false)
    expect(server.calls.filter((c) => c.table === 'assignment_requirements')).toHaveLength(1)
  })

  it('отказ базы (нет прав) — стоп до «Повторить», черновик цел', async () => {
    server.fail = () => ({ error: { code: '42501', message: 'denied' } })
    queueDetails(TASK, { review: 'Уютно' })
    await sync(TASK)
    expect(syncState(TASK)).toBe('rejected')
    expect(draftOf(TASK).details?.row).toEqual({ review: 'Уютно' })
    server.fail = null
    retryRejected(TASK)
    await sync(TASK)
    expect(server.report.review).toBe('Уютно')
    expect(syncState(TASK)).toBe('saved')
  })

  it('загрузка с сервера, начатая до отправки, не затирает отправленное', async () => {
    const mark = loadMark()
    queueDetails(TASK, { review: 'Уютно', receipt_amount: 2340 })
    queueRequirement(TASK, 'req2', true)
    await sync(TASK)
    const stale = freshVisit(visit(), mark)
    expect(stale.report).toMatchObject({ review: 'Уютно', receipt_amount: 2340 })
    expect(stale.requirements?.[1]?.is_done).toBe(true)
  })
})

describe('фото чека (#80, п. 7)', () => {
  it('без сети чек в очереди; пересняли — на телефоне только новый', async () => {
    online(false)
    expect(await queuePhoto(TASK, RECEIPT, image(1))).toBeNull()
    expect(await queuePhoto(TASK, RECEIPT, image(2))).toBeNull()
    const receipts = localPhotosOf(TASK).filter((p) => p.questionId === RECEIPT)
    expect(receipts).toHaveLength(1)
    expect(await (receipts[0]!.blob as Blob).text()).toBe('receipt-2')
    expect((await allLocalPhotos(USER)).map((p) => p.id)).toEqual([receipts[0]!.id])
    expect(pendingCount()).toBe(1)
  })

  it('пересъёмка чека не трогает фото к вопросам', async () => {
    online(false)
    await queuePhoto(TASK, 'q1', image(1))
    await queuePhoto(TASK, RECEIPT, image(2))
    await queuePhoto(TASK, RECEIPT, image(3))
    expect(localPhotosOf(TASK).map((p) => p.questionId)).toEqual(['q1', RECEIPT])
  })

  it('сеть появилась: чек загружен, ссылка в отчёте, прежний файл удалён, строки фото нет', async () => {
    online(false)
    await queuePhoto(TASK, RECEIPT, image(1))
    const id = localPhotosOf(TASK)[0]!.id
    await restart()
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual([id])

    online(true)
    await sync(TASK)
    expect(server.uploads).toEqual([path(id)])
    expect(server.report.receipt_path).toBe(path(id))
    expect(server.removed).toEqual([OLD])
    expect([...server.files]).toEqual([path(id)])
    expect(server.photoRows).toEqual([])
    expect(localPhotosOf(TASK)).toEqual([])
    expect(await allLocalPhotos(USER)).toEqual([])
    expect(cachedVisit(TASK)?.report?.receipt_path).toBe(path(id))
    expect(syncState(TASK)).toBe('saved')
  })

  it('первый чек (прежнего нет) — ничего не удаляется', async () => {
    cacheVisit(visit({ report: { ...visit().report!, receipt_path: null } }))
    await queuePhoto(TASK, RECEIPT, image(1))
    await sync(TASK)
    expect(server.removed).toEqual([])
    expect(server.uploads).toHaveLength(1)
    expect(server.report.receipt_path).toBe(server.uploads[0])
  })

  it('обрыв при записи ссылки: чек остаётся на телефоне, прежний файл цел; повтор доводит', async () => {
    server.fail = (call) =>
      call.table === 'reports' && 'receipt_path' in (call.values ?? {}) ? { error: network } : null
    await queuePhoto(TASK, RECEIPT, image(1))
    const id = localPhotosOf(TASK)[0]!.id
    await sync(TASK)
    expect(localPhotosOf(TASK).map((p) => p.id)).toEqual([id])
    expect(server.report.receipt_path).toBe(OLD)
    expect(server.files.has(OLD)).toBe(true)
    expect(draftOf(TASK).rejected).toBeUndefined()

    server.fail = null
    await sync(TASK)
    expect(server.report.receipt_path).toBe(path(id))
    expect(server.files.has(OLD)).toBe(false)
    expect(localPhotosOf(TASK)).toEqual([])
  })

  it('пересняли, пока прежний снимок загружался: в отчёте новый, оба лишних файла удалены', async () => {
    let release!: () => void
    server.gate = new Promise((resolve) => (release = resolve))
    await queuePhoto(TASK, RECEIPT, image(1))
    const first = localPhotosOf(TASK)[0]!.id
    await vi.waitFor(() => expect(server.uploads).toHaveLength(1))
    await queuePhoto(TASK, RECEIPT, image(2))
    const second = localPhotosOf(TASK)[0]!.id
    server.gate = null
    release()
    await sync(TASK)
    await sync(TASK)
    expect(server.report.receipt_path).toBe(path(second))
    expect([...server.files]).toEqual([path(second)])
    expect(server.removed).toContain(OLD)
    expect(server.removed).toContain(path(first))
    expect(localPhotosOf(TASK)).toEqual([])
  })

  it('прежний файл не удалился из-за сети — удаляется при следующей отправке', async () => {
    server.removeFail = () => network
    await queuePhoto(TASK, RECEIPT, image(1))
    const id = localPhotosOf(TASK)[0]!.id
    await sync(TASK)
    expect(server.report.receipt_path).toBe(path(id))
    server.removeFail = null
    queueDetails(TASK, { review: 'Уютно' })
    await sync(TASK)
    // Решение #80, п. 7: «прежний файл удаляется».
    expect(server.files.has(OLD)).toBe(false)
  })
})
