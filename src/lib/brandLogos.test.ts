import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOGO_MAX_BYTES, loadVenueLogo, prepareLogo } from './brandLogos'
import { deleteBrand, saveBrand } from './catalog'

// Логотип бренда (SPEC, раздел 9): подготовка файла, порядок загрузки и записи бренда,
// логотип отчёта заведению.
const db = vi.hoisted(() => ({
  calls: [] as { op: string; args: unknown[] }[],
  brands: { data: [{ id: 'x' }], error: null } as { data: unknown; error: unknown },
  upload: { error: null } as { error: unknown },
  rpc: { data: null, error: null } as { data: unknown; error: unknown },
  download: { data: null, error: null } as { data: unknown; error: unknown },
}))

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    from(table: string) {
      const chain = (op: string, args: unknown[]) => {
        db.calls.push({ op: `${table}.${op}`, args })
        return Object.assign(Promise.resolve(db.brands), {
          eq: (...a: unknown[]) => chain(`${op}.eq`, a),
          select: (...a: unknown[]) => chain(`${op}.select`, a),
        })
      }
      return {
        insert: (...a: unknown[]) => chain('insert', a),
        update: (...a: unknown[]) => chain('update', a),
        delete: (...a: unknown[]) => chain('delete', a),
      }
    },
    storage: {
      from: (bucket: string) => ({
        upload: (...a: unknown[]) => {
          db.calls.push({ op: `${bucket}.upload`, args: a })
          return Promise.resolve(db.upload)
        },
        remove: (...a: unknown[]) => {
          db.calls.push({ op: `${bucket}.remove`, args: a })
          return Promise.resolve({ error: null })
        },
        download: (...a: unknown[]) => {
          db.calls.push({ op: `${bucket}.download`, args: a })
          return Promise.resolve(db.download)
        },
      }),
    },
    rpc: (...a: unknown[]) => {
      db.calls.push({ op: 'rpc', args: a })
      return Promise.resolve(db.rpc)
    },
  }),
}))

beforeEach(() => {
  db.calls = []
  db.brands = { data: [{ id: 'x' }], error: null }
  db.upload = { error: null }
  db.rpc = { data: null, error: null }
  db.download = { data: null, error: null }
})

const ops = () => db.calls.map((c) => c.op)
const values = { name: 'Капито', questionnaire_id: null, check_limit: 2000, visit_requirements: [] }
const png = { blob: new Blob(['png'], { type: 'image/png' }), ext: 'png' as const }
const HEADERS: Record<string, number[]> = {
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
}
function signed(type: string, size: number) {
  const bytes = new Uint8Array(size)
  bytes.set((HEADERS[type] ?? []).slice(0, size))
  return bytes
}

describe('подготовка логотипа', () => {
  /** Файл с настоящей сигнатурой PNG или JPEG по типу: формат сверяется по байтам. */
  const file = (name: string, type: string, size = 10) =>
    new File([signed(type, size)], name, { type })
  const never = () => Promise.reject(new Error('не должен вызываться'))

  it('PNG и JPEG — как есть', async () => {
    const p = file('a.png', 'image/png')
    expect(await prepareLogo(p, never)).toEqual({ file: { blob: p, ext: 'png' }, problem: null })
    const j = file('a.jpeg', 'image/jpeg')
    expect(await prepareLogo(j, never)).toEqual({ file: { blob: j, ext: 'jpg' }, problem: null })
  })

  it('SVG переводится в PNG: PDF встраивает только PNG и JPEG', async () => {
    const out = new Blob([signed('image/png', 10)], { type: 'image/png' })
    const rasterize = vi.fn().mockResolvedValue(out)
    const svg = file('a.svg', 'image/svg+xml')
    expect(await prepareLogo(svg, rasterize)).toEqual({
      file: { blob: out, ext: 'png' },
      problem: null,
    })
    expect(rasterize).toHaveBeenCalledWith(svg)
  })

  it('битый SVG, другой тип и больше 1 МБ — отказ с причиной', async () => {
    const svg = file('a.svg', 'image/svg+xml')
    expect((await prepareLogo(svg, never)).problem).toBe('broken')
    expect((await prepareLogo(file('a.gif', 'image/gif'), never)).problem).toBe('type')
    expect((await prepareLogo(file('a.webp', 'image/webp'), never)).problem).toBe('type')
    const big = file('a.png', 'image/png', LOGO_MAX_BYTES + 1)
    expect((await prepareLogo(big, never)).problem).toBe('size')
    expect((await prepareLogo(file('a.png', 'image/png', LOGO_MAX_BYTES), never)).problem).toBe(
      null,
    )
    // PNG из SVG тоже не больше 1 МБ.
    const huge = new Blob([new Uint8Array(LOGO_MAX_BYTES + 1)], { type: 'image/png' })
    expect((await prepareLogo(svg, () => Promise.resolve(huge))).problem).toBe('size')
  })

  it('формат сверяется по содержимому: WebP под именем .png — отказ', async () => {
    const webp = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0])], 'a.png', {
      type: 'image/png',
    })
    expect((await prepareLogo(webp, never)).problem).toBe('type')
    // JPEG под именем .png тоже не годится: путь получил бы не то расширение.
    expect((await prepareLogo(file('a.png', 'image/jpeg'), never)).problem).toBe(null)
    const jpegAsPng = new File([signed('image/jpeg', 10)], 'a.png', { type: 'image/png' })
    expect((await prepareLogo(jpegAsPng, never)).problem).toBe('type')
  })
})

describe('сохранение бренда с логотипом', () => {
  it('замена: новый файл в папке бренда, запись с новым путём, старый файл удалён', async () => {
    expect(
      await saveBrand({ id: 'b1', logo_path: 'b1/old.png' }, values, {
        kind: 'replace',
        file: png,
      }),
    ).toBeNull()
    expect(ops()).toEqual([
      'brand-logos.upload',
      'brands.update',
      'brands.update.eq',
      'brands.update.eq.select',
      'brand-logos.remove',
    ])
    const path = db.calls[0]!.args[0] as string
    expect(path).toMatch(/^b1\/[0-9a-f-]{36}\.png$/)
    expect(db.calls[0]!.args[2]).toEqual({ contentType: 'image/png', upsert: false })
    expect(db.calls[1]!.args[0]).toEqual({ ...values, logo_path: path })
    expect(db.calls[4]!.args[0]).toEqual(['b1/old.png'])
  })

  it('новый бренд: id задаётся сразу, файл лежит в его папке', async () => {
    expect(await saveBrand(null, values, { kind: 'replace', file: png })).toBeNull()
    const path = db.calls[0]!.args[0] as string
    const row = db.calls.find((c) => c.op === 'brands.insert')!.args[0] as Record<string, unknown>
    expect(row.logo_path).toBe(path)
    expect(path.startsWith(`${String(row.id)}/`)).toBe(true)
    expect(ops()).not.toContain('brand-logos.remove')
  })

  it('запись не сохранилась — только что загруженный файл удаляется, старый остаётся', async () => {
    db.brands = { data: null, error: { code: '42501', message: 'row-level security' } }
    expect(
      await saveBrand({ id: 'b1', logo_path: 'b1/old.png' }, values, {
        kind: 'replace',
        file: png,
      }),
    ).toBe('forbidden')
    const removed = db.calls.filter((c) => c.op === 'brand-logos.remove').map((c) => c.args[0])
    expect(removed).toEqual([[db.calls[0]!.args[0]]])
  })

  it('файл не загрузился — бренд не трогаем', async () => {
    db.upload = { error: { message: 'mime type not supported' } }
    expect(
      await saveBrand({ id: 'b1', logo_path: null }, values, { kind: 'replace', file: png }),
    ).toBe('server')
    expect(ops()).toEqual(['brand-logos.upload'])
  })

  it('удалить логотип: в записи null, файл удалён; без изменений файл не трогаем', async () => {
    await saveBrand({ id: 'b1', logo_path: 'b1/old.png' }, values, { kind: 'remove' })
    expect(db.calls[0]!.args[0]).toEqual({ ...values, logo_path: null })
    expect(db.calls.at(-1)).toEqual({ op: 'brand-logos.remove', args: [['b1/old.png']] })
    db.calls = []
    await saveBrand({ id: 'b1', logo_path: 'b1/old.png' }, values, { kind: 'keep' })
    // Путь не пишем: в открытом справочнике он мог устареть (другой админ сменил логотип).
    expect(db.calls[0]!.args[0]).toEqual(values)
    expect(ops()).not.toContain('brand-logos.remove')
  })

  it('новый бренд не сохранился — загруженный для него файл удаляется', async () => {
    db.brands = { data: null, error: { code: '23505', message: 'duplicate key' } }
    expect(await saveBrand(null, values, { kind: 'replace', file: png })).toBe('duplicate')
    const uploaded = db.calls[0]!.args[0]
    const removed = db.calls.filter((c) => c.op === 'brand-logos.remove').map((c) => c.args[0])
    expect(removed).toEqual([[uploaded]])
  })

  it('удалить логотип, но запись не сохранилась — файл остаётся: бренд всё ещё на него ссылается', async () => {
    db.brands = { data: null, error: { code: '42501', message: 'row-level security' } }
    expect(await saveBrand({ id: 'b1', logo_path: 'b1/old.png' }, values, { kind: 'remove' })).toBe(
      'forbidden',
    )
    expect(ops()).not.toContain('brand-logos.remove')
  })

  it('запись пропала до сохранения (0 строк) — новый файл удаляется, старый остаётся', async () => {
    db.brands = { data: [], error: null }
    const result = await saveBrand({ id: 'b1', logo_path: 'b1/old.png' }, values, {
      kind: 'replace',
      file: png,
    })
    expect(result).not.toBeNull()
    const removed = db.calls.filter((c) => c.op === 'brand-logos.remove').map((c) => c.args[0])
    expect(removed).toEqual([[db.calls[0]!.args[0]]])
  })

  it('JPEG — путь .jpg и тип image/jpeg', async () => {
    const jpg = { blob: new Blob(['jpg'], { type: 'image/jpeg' }), ext: 'jpg' as const }
    await saveBrand({ id: 'b1', logo_path: null }, values, { kind: 'replace', file: jpg })
    expect(db.calls[0]!.args[0]).toMatch(/^b1\/[0-9a-f-]{36}\.jpg$/)
    expect(db.calls[0]!.args[2]).toEqual({ contentType: 'image/jpeg', upsert: false })
  })

  it('две замены подряд — два разных пути: старый кэш браузера не мешает', async () => {
    await saveBrand({ id: 'b1', logo_path: null }, values, { kind: 'replace', file: png })
    await saveBrand({ id: 'b1', logo_path: null }, values, { kind: 'replace', file: png })
    const paths = db.calls.filter((c) => c.op === 'brand-logos.upload').map((c) => c.args[0])
    expect(new Set(paths).size).toBe(2)
  })

  it('удалить бренд: и файл логотипа; бренд не удалился — файл остаётся', async () => {
    expect(await deleteBrand({ id: 'b1', logo_path: 'b1/old.png' })).toBeNull()
    expect(db.calls.at(-1)).toEqual({ op: 'brand-logos.remove', args: [['b1/old.png']] })
    db.calls = []
    db.brands = { data: null, error: { code: '23503', message: 'fk' } }
    expect(await deleteBrand({ id: 'b1', logo_path: 'b1/old.png' })).toBe('in_use')
    expect(ops()).not.toContain('brand-logos.remove')
  })
})

describe('логотип отчёта заведению', () => {
  it('у бренда нет логотипа — null, файл не качается', async () => {
    expect(await loadVenueLogo('vr1')).toEqual({ data: null, error: null })
    expect(db.calls).toEqual([{ op: 'rpc', args: ['venue_report_logo', { report: 'vr1' }] }])
  })

  it('есть логотип — файл из хранилища brand-logos', async () => {
    const blob = new Blob(['png'])
    db.rpc = { data: 'b2/logo.png', error: null }
    db.download = { data: blob, error: null }
    expect(await loadVenueLogo('vr1')).toEqual({
      data: { path: 'b2/logo.png', blob },
      error: null,
    })
    expect(db.calls.at(-1)).toEqual({ op: 'brand-logos.download', args: ['b2/logo.png'] })
  })

  it('сбой базы или хранилища — ошибка, а не «логотипа нет»', async () => {
    db.rpc = { data: null, error: { message: 'boom' } }
    expect((await loadVenueLogo('vr1')).error).toBe('server')
    db.rpc = { data: 'b2/logo.png', error: null }
    db.download = { data: null, error: { message: 'not found' } }
    expect((await loadVenueLogo('vr1')).error).toBe('server')
  })
})
