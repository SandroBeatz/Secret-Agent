import { describe, expect, it } from 'vitest'
import { formatDate, formatDateTime, formatMoney } from './format'

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

describe('formatMoney', () => {
  it('разделяет тысячи и добавляет валюту', () => {
    expect(plain(formatMoney(2000))).toBe('2 000 сом')
    expect(plain(formatMoney(0))).toBe('0 сом')
  })

  it('не даёт сумме перенестись на другую строку', () => {
    expect(formatMoney(2000)).not.toContain(' ')
  })
})

describe('даты в поясе Бишкека (UTC+6)', () => {
  it('переводит вечер UTC на следующий день', () => {
    expect(plain(formatDate('2026-02-15T18:30:00Z'))).toBe('16 февраля 2026 г.')
    expect(plain(formatDate('2026-02-15T17:59:00Z'))).toBe('15 февраля 2026 г.')
  })

  it('не сдвигает дату без времени', () => {
    expect(plain(formatDate('2026-02-15'))).toBe('15 февраля 2026 г.')
  })

  it('показывает местное время', () => {
    expect(plain(formatDateTime('2026-02-15T13:30:00Z'))).toBe('15 февраля в 19:30')
  })
})
