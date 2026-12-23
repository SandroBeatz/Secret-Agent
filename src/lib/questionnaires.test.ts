import { describe, expect, it } from 'vitest'
import { effectiveFrom, nextPeriodStart, questionnaireError, type Version } from './questionnaires'

// Даты в Бишкеке (UTC+6): полночь 16 февраля по Бишкеку = 15 февраля 18:00 UTC.
describe('nextPeriodStart: начало следующего полумесяца по Бишкеку', () => {
  it.each([
    ['2027-02-03T10:00:00Z', '2027-02-15T18:00:00.000Z'],
    // 15 февраля 20:00 UTC — это уже 16 февраля в Бишкеке: следующий период с 1 марта.
    ['2027-02-15T20:00:00Z', '2027-02-28T18:00:00.000Z'],
    ['2027-02-15T17:59:00Z', '2027-02-15T18:00:00.000Z'],
    ['2027-12-20T05:00:00Z', '2027-12-31T18:00:00.000Z'],
    // 31 декабря 19:00 UTC — 1 января в Бишкеке.
    ['2027-12-31T19:00:00Z', '2028-01-15T18:00:00.000Z'],
  ])('%s → %s', (published, start) => {
    expect(nextPeriodStart(published).toISOString()).toBe(start)
  })
})

describe('effectiveFrom', () => {
  const version: Version = {
    id: 'v',
    questionnaire_id: 'q',
    number: 2,
    status: 'published',
    published_at: '2027-02-03T10:00:00Z',
  }

  it('первая опубликованная версия действует сразу', () => {
    expect(effectiveFrom(version, true)?.toISOString()).toBe('2027-02-03T10:00:00.000Z')
  })

  it('следующие — со следующего периода', () => {
    expect(effectiveFrom(version, false)?.toISOString()).toBe('2027-02-15T18:00:00.000Z')
  })

  it('черновик ещё не действует', () => {
    expect(effectiveFrom({ ...version, status: 'draft', published_at: null }, false)).toBeNull()
  })
})

describe('questionnaireError', () => {
  it.each([
    [{ code: '23514', hint: 'name_required' }, 'name_required'],
    [{ code: '23514' }, 'server'],
    [{ code: '42501' }, 'forbidden'],
    [{ code: 'P0002' }, 'not_found'],
    [{ message: 'TypeError: Failed to fetch' }, 'network'],
    [{ code: '500' }, 'server'],
  ])('%o → %s', (error, expected) => {
    expect(questionnaireError(error)).toBe(expected)
  })
})
