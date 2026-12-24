import { afterEach, describe, expect, it } from 'vitest'
import i18n, { LANGUAGE_STORAGE_KEY, readLanguage, setLanguage, tRu } from '.'
import { formatDate, formatMoney, formatsFor } from '../lib/format'
import { ky } from './ky'
import { ru } from './ru'

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') out.set(path, value)
    else for (const [k, v] of flatten(value, path)) out.set(k, v)
  }
  return out
}

/** Русские формы _few и _many в кыргызском сводятся к одной _other. */
function toKyKey(key: string): string | null {
  if (key.endsWith('_few')) return null
  return key.endsWith('_many') ? `${key.slice(0, -5)}_other` : key
}

const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]).sort()

const ruFlat = flatten(ru as unknown as Tree)
const kyFlat = flatten(ky as unknown as Tree)

describe('кыргызский словарь (#44)', () => {
  it('содержит те же ключи, что русский, с формами _one и _other', () => {
    const expected = [...ruFlat.keys()].map(toKyKey).filter((k): k is string => k !== null)
    expect([...kyFlat.keys()].sort()).toEqual(expected.sort())
  })

  it('сохраняет плейсхолдеры каждой строки', () => {
    const broken: string[] = []
    for (const [key, text] of ruFlat) {
      const kyKey = toKyKey(key)
      if (!kyKey) continue
      const translated = kyFlat.get(kyKey) ?? ''
      if (placeholders(translated).join() !== placeholders(text).join()) broken.push(key)
    }
    expect(broken).toEqual([])
  })

  it('не оставляет пустых строк там, где в русском текст есть', () => {
    const empty = [...ruFlat]
      .filter(([key, text]) => text.trim() !== '' && kyFlat.get(toKyKey(key) ?? key)?.trim() === '')
      .map(([key]) => key)
    expect(empty).toEqual([])
  })

  it('i18next выбирает форму по числу: 1 — _one, остальное — _other', () => {
    const t = i18n.getFixedT('ky')
    expect(t('catalog.locationsCount', { count: 1 })).toBe(
      ky.catalog.locationsCount_one.replace('{{count}}', '1'),
    )
    expect(t('catalog.locationsCount', { count: 5 })).toBe(
      ky.catalog.locationsCount_other.replace('{{count}}', '5'),
    )
  })
})

describe('выбор языка', () => {
  afterEach(() => setLanguage('ru'))

  it('по умолчанию русский', () => {
    localStorage.removeItem(LANGUAGE_STORAGE_KEY)
    expect(readLanguage()).toBe('ru')
    expect(i18n.language).toBe('ru')
  })

  it('кыргызский применяется сразу, запоминается и меняет lang страницы и формат дат', () => {
    setLanguage('ky')
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('ky')
    expect(readLanguage()).toBe('ky')
    expect(i18n.t('nav.settings')).toBe(ky.nav.settings)
    expect(document.documentElement.lang).toBe('ky')
    expect(formatDate('2026-02-15')).toBe(formatsFor('ky').formatDate('2026-02-15'))
    expect(formatDate('2026-02-15')).not.toContain('февраля')
    // Сом и пояс Бишкека те же.
    expect(formatMoney(2000).replace(/[\u00a0\u202f]/g, ' ')).toBe('2 000 сом')
    expect(formatsFor('ky').formatDateTime('2026-02-15T13:30:00Z')).toContain('19:30')
  })

  it('отчёт заведению остаётся на русском при кыргызском интерфейсе', () => {
    setLanguage('ky')
    expect(tRu('venuePreview.summary')).toBe(ru.venuePreview.summary)
    expect(formatsFor('ru').formatMonth('2026-02-01')).toBe('февраль 2026')
  })

  it('мусор в хранилище — русский', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en')
    expect(readLanguage()).toBe('ru')
  })

  it('возврат на русский убирает выбор с устройства', () => {
    setLanguage('ky')
    setLanguage('ru')
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull()
    expect(document.documentElement.lang).toBe('ru')
    expect(formatDate('2026-02-15').replace(/[\u00a0\u202f]/g, ' ')).toBe('15 февраля 2026 г.')
  })
})
