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

// Кому какое событие уходит пушем: раздел 10 спецификации, список событий #27, переключатели #29.
// Пары записаны явно, а не выведены из PUSH_EVENTS: так тест поймает лишнее или пропавшее событие.
// Админ и «Отчёт проверен куратором» не проверяются: в разделе 10 это «В приложении», а
// в настройках #29 у админа есть переключатель пуша (расхождение описано в отчёте тестировщика).
const KINDS = [
  'plan_sent',
  'report_submitted',
  'agent_declined',
  'task_overdue',
  'admin_decision',
  'invite_expired',
  'task_assigned',
  'deadline_soon',
  'report_returned',
  'report_approved',
  'payout_sent',
  'curator_approved',
  'payout_received',
] as const

const PUSHED: Record<'admin' | 'curator' | 'agent', readonly string[]> = {
  admin: ['payout_received'],
  curator: ['plan_sent', 'report_submitted', 'agent_declined', 'task_overdue', 'admin_decision'],
  agent: ['task_assigned', 'deadline_soon', 'report_returned', 'payout_sent'],
}

describe('пуш: все пары роль × событие', () => {
  for (const role of ['admin', 'curator', 'agent'] as const) {
    for (const kind of KINDS) {
      if (role === 'admin' && kind === 'curator_approved') continue
      const expected = PUSHED[role].includes(kind)
      it(`${role} × ${kind}: ${expected ? 'пуш' : 'только колокольчик'}`, () => {
        expect(shouldPush(role, {}, kind)).toBe(expected)
        expect(shouldPush(role, null, kind)).toBe(expected)
        // Выключенный главный переключатель гасит любое событие.
        expect(shouldPush(role, { push: false }, kind)).toBe(false)
      })
    }
  }

  it('переключатель события выключает только своё событие', () => {
    for (const role of ['admin', 'curator', 'agent'] as const) {
      for (const kind of PUSH_EVENTS[role]) {
        const off = { events: { [kind]: false } }
        expect(shouldPush(role, off, kind)).toBe(false)
        for (const other of PUSH_EVENTS[role].filter((k) => k !== kind)) {
          expect(shouldPush(role, off, other)).toBe(true)
        }
      }
    }
  })

  it('выключенный отказ агента гасит и просрочку, но не другие события куратора', () => {
    const prefs = { events: { agent_declined: false } }
    expect(shouldPush('curator', prefs, 'agent_declined')).toBe(false)
    expect(shouldPush('curator', prefs, 'task_overdue')).toBe(false)
    expect(shouldPush('curator', prefs, 'report_submitted')).toBe(true)
    // У агента такого переключателя нет: его просрочка в пуш не уходит вовсе.
    expect(toggleOf('agent', 'task_overdue')).toBe(null)
  })

  it('событие другой роли в настройках не гасит событие этой роли', () => {
    expect(shouldPush('agent', { events: { report_submitted: false } }, 'task_assigned')).toBe(true)
  })

  it('неизвестный и пустой тип пуш не шлют', () => {
    for (const role of ['admin', 'curator', 'agent'] as const) {
      expect(shouldPush(role, {}, '')).toBe(false)
      expect(shouldPush(role, {}, 'toString')).toBe(false)
      expect(shouldPush(role, {}, 'constructor')).toBe(false)
    }
  })
})

describe('пуш: настройки с мусором', () => {
  // Спецификация не говорит, что делать с повреждёнными настройками. Проверяем, что расчёт
  // не падает, а явное false по-прежнему выключает.
  const junk: unknown[] = [
    'yes',
    42,
    [],
    { push: 'yes' },
    { push: null },
    { push: 0 },
    { events: 'all' },
    { events: null },
    { events: [] },
    { events: { task_assigned: 'no' } },
  ]
  for (const prefs of junk) {
    it(`не падает: ${JSON.stringify(prefs)}`, () => {
      expect(() => shouldPush('agent', prefs as never, 'task_assigned')).not.toThrow()
      expect(typeof shouldPush('agent', prefs as never, 'task_assigned')).toBe('boolean')
    })
  }

  it('явное false выключает и рядом с мусором', () => {
    expect(shouldPush('agent', { push: false, events: 'x' } as never, 'task_assigned')).toBe(false)
    expect(
      shouldPush(
        'agent',
        { push: 'yes', events: { task_assigned: false } } as never,
        'task_assigned',
      ),
    ).toBe(false)
  })
})
