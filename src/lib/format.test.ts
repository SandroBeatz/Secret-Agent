import { describe, expect, it } from 'vitest'
import {
  formatDate,
  formatDateNumeric,
  formatDateTime,
  formatDelta,
  formatMoney,
  formatPercent,
  formatPeriodShort,
  formatsFor,
} from './format'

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

  it('коротко с годом: день и месяц двумя цифрами, по Бишкеку', () => {
    expect(formatDateNumeric('2026-02-15T18:30:00Z')).toBe('16.02.2026')
    expect(formatsFor('ky').formatDateNumeric('2026-12-01')).toBe('01.12.2026')
  })

  it('не сдвигает дату без времени', () => {
    expect(plain(formatDate('2026-02-15'))).toBe('15 февраля 2026 г.')
  })

  it('показывает местное время', () => {
    expect(plain(formatDateTime('2026-02-15T13:30:00Z'))).toBe('15 февраля в 19:30')
  })
})

describe('дашборд: подписи периода, проценты и изменение (#32)', () => {
  it('подпись периода: 1–15 число — первая половина, 16-е и дальше — вторая', () => {
    expect(formatPeriodShort('2026-12-01')).toBe('дек 1')
    expect(formatPeriodShort('2026-12-15')).toBe('дек 1')
    expect(formatPeriodShort('2026-12-16')).toBe('дек 2')
    expect(formatPeriodShort('2026-12-31')).toBe('дек 2')
    expect(formatPeriodShort('2026-02-16')).toBe('февр 2')
    expect(formatPeriodShort('2026-05-01')).toBe('май 1')
  })

  it('подпись периода не зависит от пояса устройства: 1 января не становится декабрём', () => {
    // Вызов в любом поясе: дата берётся из строки и форматируется по Бишкеку.
    expect(formatPeriodShort('2027-01-01')).toBe('янв 1')
    expect(formatPeriodShort('2026-03-16')).toBe('март 2')
  })

  it('процент округляется до целого, без данных — прочерк', () => {
    expect(formatPercent(78.4)).toBe('78%')
    expect(formatPercent(78.5)).toBe('79%')
    expect(formatPercent(99.6)).toBe('100%')
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(0.4)).toBe('0%')
    expect(formatPercent(null)).toBe('—')
    expect(formatPercent(Number.NaN)).toBe('—')
  })

  it('процент около нуля не показывает «-0%»', () => {
    expect(formatPercent(-0)).toBe('0%')
    expect(formatPercent(-0.4)).toBe('0%')
  })

  it('изменение: плюс у роста, настоящий минус у падения, 0% без знака', () => {
    expect(formatDelta(4)).toBe('+4%')
    expect(formatDelta(4.4)).toBe('+4%')
    expect(formatDelta(-6)).toBe('−6%')
    expect(formatDelta(-6.6)).toBe('−7%')
    expect(formatDelta(-6)).not.toContain('-')
    expect(formatDelta(0)).toBe('0%')
    expect(formatDelta(-0)).toBe('0%')
    expect(formatDelta(0.4)).toBe('0%')
    expect(formatDelta(-0.4)).toBe('0%')
  })
})

describe('кыргызский формат (#44)', () => {
  const ky = formatsFor('ky')

  it('даты по образцу CLDR и по времени Бишкека, в любом браузере', () => {
    expect(ky.formatDate('2026-02-15T18:30:00Z')).toBe('2026-ж., 16-февраль')
    expect(ky.formatDateTime('2026-02-15T13:30:00Z')).toBe('15-февраль 19:30')
    expect(ky.formatDay('2026-12-16')).toBe('16-декабрь')
    expect(ky.formatDayShort('2026-12-16')).toBe('16-дек')
    expect(ky.formatMonth('2026-02-01')).toBe('2026-ж., февраль')
    expect(ky.formatMonthName('2026-02-01')).toBe('февраль')
    expect(formatsFor('ru').formatMonthName('2026-02-01')).toBe('февраль')
    expect(ky.formatPeriod('2026-12-16', '2026-12-31')).toBe('16–31-декабрь')
    expect(ky.formatPeriod('2026-12-16', '2027-01-15')).toBe('16-декабрь – 15-январь')
    expect(ky.formatPeriodYear('2026-12-16', '2026-12-31')).toBe('2026-ж., 16–31-декабрь')
    expect(ky.formatPeriodYear('2026-12-16', '2027-01-15')).toBe(
      '2026-ж., 16-декабрь – 2027-ж., 15-январь',
    )
    expect(ky.formatPeriodShort('2026-12-16')).toBe('дек 2')
    expect(ky.formatTime('2026-02-15T15:02:00Z')).toBe('21:02')
  })

  it('сом и числа как в русском', () => {
    expect(plain(ky.formatMoney(2000))).toBe('2 000 сом')
    expect(ky.formatMoney(2000)).not.toContain(' ')
  })

  it('без выбора языка формат русский', () => {
    expect(plain(formatsFor('ru').formatDate('2026-02-15'))).toBe('15 февраля 2026 г.')
  })
})
