/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { agentLoginEmail, formatPhone, normalizePhone } from './phone'

describe('normalizePhone', () => {
  it.each([
    ['+996 555 12 34 56', '+996555123456'],
    ['996555123456', '+996555123456'],
    ['0555 123 456', '+996555123456'],
    ['555-12-34-56', '+996555123456'],
    ['(0555) 12 34 56', '+996555123456'],
    ['+996000000001', '+996000000001'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected)
  })

  // 0555 12 34 5 — местный формат без одной цифры, а не номер без кода страны.
  it.each([
    '0555 12 34 5',
    '012345678',
    '',
    '12345',
    '+7 999 123 45 67',
    '99655512345',
    '05551234567',
    'abc',
  ])('«%s» — не номер', (input) => {
    expect(normalizePhone(input)).toBeNull()
  })
})

describe('normalizePhone: крайние форматы', () => {
  it.each([
    ['+996-555-123-456', '+996555123456'],
    ['+996 (555) 12-34-56', '+996555123456'],
    ['  0555123456  ', '+996555123456'],
    ['0555\u00a0123\u00a0456', '+996555123456'],
    ['0555\t12 34 56', '+996555123456'],
    ['996 555 12 34 56', '+996555123456'],
    ['тел. 0555 12-34-56', '+996555123456'],
    ['+996 700 000 000', '+996700000000'],
  ])('«%s» → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected)
  })

  it.each([
    ['11 цифр с 996', '+996 555 123 45'],
    ['13 цифр с 996', '+996 555 123 4567'],
    ['10 цифр без нуля в начале', '5551234567'],
    ['8 цифр', '55512345'],
    ['российский номер', '+7 555 123 45 67'],
    ['только пробелы и знаки', ' +() - '],
  ])('%s: «%s» — не номер', (_, input) => {
    expect(normalizePhone(input)).toBeNull()
  })

  it('результат всегда +996 и 9 цифр, повторная нормализация ничего не меняет', () => {
    for (const input of ['0555 12 34 56', '555123456', '+996555123456', '996555123456']) {
      const once = normalizePhone(input)
      expect(once).toMatch(/^\+996\d{9}$/)
      expect(normalizePhone(once!)).toBe(once)
    }
  })

  it('разные записи одного номера дают один email для входа', () => {
    const emails = ['0555 12 34 56', '+996 555 123 456', '555-12-34-56'].map((p) =>
      agentLoginEmail(normalizePhone(p)!),
    )
    expect(new Set(emails)).toEqual(new Set(['996555123456@agent.invalid']))
  })
})

it('email агента и запись номера для людей', () => {
  expect(agentLoginEmail('+996555123456')).toBe('996555123456@agent.invalid')
  expect(formatPhone('+996555123456')).toBe('+996 555 12 34 56')
  expect(formatPhone('+7999')).toBe('+7999')
})

it('копия для серверной функции совпадает', () => {
  expect(readFileSync('supabase/functions/_shared/phone.ts', 'utf8')).toBe(
    readFileSync('src/lib/phone.ts', 'utf8'),
  )
})
