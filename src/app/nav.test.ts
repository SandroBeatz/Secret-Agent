import { describe, expect, it } from 'vitest'
import { afterSignIn, homeOf } from '../lib/auth'
import { isSubpage, pullRefreshAllowed, ROLES, routeRole, SECTIONS, sectionHref } from './nav'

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

describe('подстраница: нижней панели нет', () => {
  it('разделы меню, в том числе из «Ещё», — не подстраницы', () => {
    for (const role of ROLES) {
      for (const s of SECTIONS[role]) {
        expect(isSubpage(role, sectionHref(role, s.path))).toBe(false)
        expect(isSubpage(role, `${sectionHref(role, s.path)}/`)).toBe(false)
      }
    }
    expect(isSubpage('admin', '/admin/more')).toBe(false)
  })

  it('экраны глубже раздела — подстраницы', () => {
    for (const path of [
      '/admin/review/t1',
      '/admin/locations/l1',
      '/admin/venue-reports/r1',
      '/admin/questionnaires/q1',
      '/admin/questionnaires/q1/edit',
    ])
      expect(isSubpage('admin', path)).toBe(true)
    expect(isSubpage('curator', '/curator/review/t1')).toBe(true)
    expect(isSubpage('manager', '/manager/reports/r1')).toBe(true)
    expect(isSubpage('agent', '/agent/tasks/t1')).toBe(true)
    expect(isSubpage('agent', '/agent/tasks/t1/form/s1')).toBe(true)
  })
})

describe('где работает «потянуть, чтобы обновить»', () => {
  it('везде, кроме экранов визита агента', () => {
    expect(pullRefreshAllowed('agent', '/agent')).toBe(true)
    expect(pullRefreshAllowed('agent', '/agent/tasks/t1')).toBe(true)
    expect(pullRefreshAllowed('admin', '/admin/review/t1')).toBe(true)
    for (const tail of ['visit', 'form', 'form/s1', 'check', 'submitted'])
      expect(pullRefreshAllowed('agent', `/agent/tasks/t1/${tail}`)).toBe(false)
  })
})
