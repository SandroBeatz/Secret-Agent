import { describe, expect, it } from 'vitest'
import { afterSignIn, homeOf } from '../lib/auth'
import { ROLES, routeRole, SECTIONS } from './nav'

describe('роли и разделы', () => {
  it('админ города работает в разделах админа (#42)', () => {
    expect(routeRole('city_admin')).toBe('admin')
    expect(homeOf('city_admin')).toBe('/admin')
    expect(afterSignIn('city_admin', '/admin/plan')).toBe('/admin/plan')
    expect(afterSignIn('city_admin', '/curator')).toBe('/admin')
  })

  it('у остальных ролей разделы свои', () => {
    for (const role of ROLES) {
      expect(routeRole(role)).toBe(role)
      expect(homeOf(role)).toBe(`/${role}`)
    }
  })

  it('у админа города своего адреса нет: разделов /city_admin не существует', () => {
    expect(Object.keys(SECTIONS)).not.toContain('city_admin')
  })
})
