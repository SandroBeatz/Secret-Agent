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

  it.each(['', '12345', '+7 999 123 45 67', '99655512345', '05551234567', 'abc'])(
    '«%s» — не номер',
    (input) => {
      expect(normalizePhone(input)).toBeNull()
    },
  )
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
