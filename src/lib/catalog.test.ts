import { describe, expect, it } from 'vitest'
import { catalogError, curatorsOf, isEmail, parseRequirements, type Person } from './catalog'

describe('ошибки базы в справочниках', () => {
  it.each([
    ['23503', 'in_use'],
    ['23505', 'duplicate'],
    ['23514', 'invalid'],
    ['23502', 'invalid'],
    ['22P02', 'invalid'],
    ['42501', 'forbidden'],
    ['XX000', 'server'],
  ])('%s → %s', (code, expected) => {
    expect(catalogError({ code, message: 'x' })).toBe(expected)
  })

  it('нет кода и сеть упала — network, иначе server', () => {
    expect(catalogError({ message: 'TypeError: Failed to fetch' })).toBe('network')
    expect(catalogError({ message: 'что-то ещё' })).toBe('server')
  })
})

describe('поля справочников', () => {
  it('требования: по строке, без пустых и пробелов по краям', () => {
    expect(parseRequirements(' горячее \n\n десерт\n  ')).toEqual(['горячее', 'десерт'])
    expect(parseRequirements('')).toEqual([])
  })

  it('почта управляющего', () => {
    expect(isEmail('boss@navat.kg')).toBe(true)
    expect(isEmail('boss@navat')).toBe(false)
    expect(isEmail('boss navat.kg')).toBe(false)
  })

  it('кураторы города: только активные кураторы этого города', () => {
    const people: Person[] = [
      { id: '1', full_name: 'А', role: 'curator', city_id: 'c1', status: 'active' },
      { id: '2', full_name: 'Б', role: 'curator', city_id: 'c1', status: 'deactivated' },
      { id: '3', full_name: 'В', role: 'agent', city_id: 'c1', status: 'active' },
      { id: '4', full_name: 'Г', role: 'curator', city_id: 'c2', status: 'active' },
    ]
    expect(curatorsOf({ people }, 'c1').map((p) => p.id)).toEqual(['1'])
  })
})
