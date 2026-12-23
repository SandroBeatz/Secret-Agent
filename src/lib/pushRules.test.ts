import { describe, expect, it } from 'vitest'
import { PUSH_EVENTS, shouldPush, toggleOf } from './pushRules'

describe('пуш по событию', () => {
  it('просрочка агента — тот же переключатель, что и отказ', () => {
    expect(toggleOf('curator', 'task_overdue')).toBe('agent_declined')
    expect(shouldPush('curator', { events: { agent_declined: false } }, 'task_overdue')).toBe(false)
  })

  it('события только для колокольчика пуш не шлют', () => {
    expect(shouldPush('agent', {}, 'report_approved')).toBe(false)
    expect(shouldPush('curator', {}, 'invite_expired')).toBe(false)
  })

  it('чужое для роли событие пуш не шлёт', () => {
    expect(shouldPush('agent', {}, 'report_submitted')).toBe(false)
    expect(shouldPush('admin', {}, 'task_assigned')).toBe(false)
  })

  it('главный переключатель выключает всё, без настроек — всё включено', () => {
    for (const role of ['admin', 'curator', 'agent'] as const) {
      for (const kind of PUSH_EVENTS[role]) {
        expect(shouldPush(role, null, kind)).toBe(true)
        expect(shouldPush(role, { push: false }, kind)).toBe(false)
      }
    }
  })
})
