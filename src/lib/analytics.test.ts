import { describe, expect, it } from 'vitest'
import { delta, fewData, MIN_REPORTS, roundPercent } from './analytics'

describe('показатели аналитики', () => {
  it('изменение к прошлому периоду — в процентных пунктах, без прошлого — нет', () => {
    expect(delta(78, 74)).toBe(4)
    expect(delta(60, 66.5)).toBeCloseTo(-6.5)
    expect(delta(78, null)).toBeNull()
    expect(delta(null, 50)).toBeNull()
  })

  it('мало данных — меньше трёх отчётов', () => {
    expect(MIN_REPORTS).toBe(3)
    expect(fewData(0)).toBe(true)
    expect(fewData(2)).toBe(true)
    expect(fewData(3)).toBe(false)
  })

  it('процент округляется только при показе', () => {
    expect(roundPercent(52.941176)).toBe(53)
    expect(roundPercent(44.5)).toBe(45)
    expect(roundPercent(null)).toBeNull()
    expect(roundPercent(Number.NaN)).toBeNull()
  })
})
