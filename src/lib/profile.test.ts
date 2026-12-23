import { describe, expect, it } from 'vitest'
import { eventOn, initialsOf, profileError, pushOn, withEvent } from './profile'

describe('настройки пушей', () => {
  it('нет ключа — включено', () => {
    expect(pushOn({})).toBe(true)
    expect(eventOn({}, 'report_submitted')).toBe(true)
  })

  it('выключенное событие не трогает остальные', () => {
    const prefs = withEvent({ push: true }, 'plan_sent', false)
    expect(eventOn(prefs, 'plan_sent')).toBe(false)
    expect(eventOn(prefs, 'report_submitted')).toBe(true)
    expect(pushOn(prefs)).toBe(true)
  })
})

describe('ошибки профиля', () => {
  it('по кодам базы', () => {
    expect(profileError({ code: '28P01' })).toBe('wrong_password')
    expect(profileError({ code: '23505' })).toBe('phone_taken')
    expect(profileError({ code: '23514', hint: 'weak_password' })).toBe('weak_password')
    expect(profileError({ code: '23514', hint: 'same_password' })).toBe('same_password')
    expect(profileError({ code: '23514', hint: 'name_required' })).toBe('name_required')
    expect(
      profileError({ code: '23514', message: 'violates check constraint "profiles_phone_check"' }),
    ).toBe('phone_invalid')
    expect(profileError({ code: '42501' })).toBe('forbidden')
    expect(profileError({ message: 'Failed to fetch' })).toBe('network')
    expect(profileError({ code: 'XX000' })).toBe('server')
  })
})

describe('инициалы', () => {
  it('две буквы из имени и фамилии', () => {
    expect(initialsOf('Арсен Маматов')).toBe('АМ')
    expect(initialsOf('  айгерим  ')).toBe('А')
    expect(initialsOf('Анна Мария Иванова')).toBe('АМ')
  })
})
