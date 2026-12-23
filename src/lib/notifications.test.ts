import { describe, expect, it } from 'vitest'
import {
  contentKey,
  notificationHref,
  placeOf,
  recentDay,
  type AppNotification,
} from './notifications'

const note = (type: string, payload: AppNotification['payload'] = {}): AppNotification => ({
  id: 'n',
  type,
  payload,
  read_at: null,
  created_at: '2026-12-20T05:00:00Z',
})

describe('текст уведомления', () => {
  it('сдан или исправлен', () => {
    expect(contentKey(note('report_submitted')).key).toBe('report_submitted')
    expect(contentKey(note('report_submitted', { resubmitted: true })).key).toBe(
      'report_resubmitted',
    )
  })

  it('решение админа', () => {
    expect(contentKey(note('admin_decision', { decision: 'approved' })).key).toBe('admin_approved')
    expect(contentKey(note('admin_decision', { decision: 'returned' })).key).toBe('admin_returned')
  })

  it('возврат с комментарием и без', () => {
    expect(contentKey(note('report_returned', { comment: 'x' })).key).toBe('report_returned')
    expect(contentKey(note('report_returned')).key).toBe('report_returned_plain')
  })

  it('дедлайн — с числом дней', () => {
    expect(contentKey(note('deadline_soon', { days: 3 }))).toEqual({
      key: 'deadline_soon',
      count: 3,
    })
  })

  it('неизвестный тип не ломает список', () => {
    expect(contentKey(note('something_new')).key).toBe('unknown')
  })

  it('место: бренд и адрес, пустое пропускается', () => {
    expect(placeOf({ brandName: 'Нават', address: 'Советская 7' })).toBe('Нават, Советская 7')
    expect(placeOf({ address: 'Советская 7' })).toBe('Советская 7')
  })
})

describe('куда ведёт уведомление', () => {
  it('куратору и админу — отчёт на проверке', () => {
    expect(notificationHref('curator', note('report_submitted', { assignmentId: 't' }))).toBe(
      '/curator/review/t',
    )
    expect(notificationHref('admin', note('curator_approved', { assignmentId: 't' }))).toBe(
      '/admin/review/t',
    )
  })

  it('агенту — задание или история', () => {
    expect(notificationHref('agent', note('task_assigned', { assignmentId: 't' }))).toBe(
      '/agent/tasks/t',
    )
    expect(notificationHref('agent', note('report_returned', { assignmentId: 't' }))).toBe(
      '/agent/tasks/t',
    )
    expect(notificationHref('agent', note('payout_sent'))).toBe('/agent/history')
  })

  it('без задания — на главную роли', () => {
    expect(notificationHref('curator', note('plan_sent'))).toBe('/curator')
    expect(notificationHref('agent', note('task_assigned'))).toBe('/agent')
  })

  it('выплата подтверждена — реестр, вкладка «Получено»', () => {
    expect(notificationHref('admin', note('payout_received'))).toBe(
      '/admin/payouts?status=received',
    )
  })
})

describe('сегодня и вчера по Бишкеку', () => {
  const now = new Date('2026-12-20T20:00:00Z') // 21 декабря, 02:00 в Бишкеке
  it('после полуночи по Бишкеку — уже другой день', () => {
    expect(recentDay('2026-12-20T19:00:00Z', now)).toBe('today')
    expect(recentDay('2026-12-20T17:00:00Z', now)).toBe('yesterday')
    expect(recentDay('2026-12-19T12:00:00Z', now)).toBeNull()
  })
})

describe('куда ведёт уведомление: остальные события (#27)', () => {
  it('админ вернул — к отчёту на проверке у куратора', () => {
    expect(
      notificationHref(
        'curator',
        note('admin_decision', { assignmentId: 't', decision: 'returned' }),
      ),
    ).toBe('/curator/review/t')
  })

  // Принятый отчёт уходит из очереди проверки (review_queue: у куратора, у админа, на доработке):
  // ссылка на экран проверки открыла бы «не найдено».
  it('админ принял — не на экран проверки', () => {
    expect(
      notificationHref(
        'curator',
        note('admin_decision', { assignmentId: 't', decision: 'approved' }),
      ),
    ).not.toMatch(/\/review\//)
  })

  it('агенту: отчёт принят — история визитов', () => {
    expect(notificationHref('agent', note('report_approved', { assignmentId: 't' }))).toBe(
      '/agent/history',
    )
  })

  it('напоминание о дедлайне — к заданию', () => {
    expect(notificationHref('agent', note('deadline_soon', { assignmentId: 't', days: 1 }))).toBe(
      '/agent/tasks/t',
    )
  })

  it('ссылка истекла — к агентам куратора', () => {
    expect(notificationHref('curator', note('invite_expired', { agentId: 'a' }))).toBe(
      '/curator/agents',
    )
  })

  it('события куратора не уводят в разделы чужой роли', () => {
    for (const kind of ['agent_declined', 'task_overdue', 'plan_sent', 'invite_expired']) {
      expect(notificationHref('curator', note(kind, { assignmentId: 't' }))).toMatch(/^\/curator/)
    }
  })
})

describe('сегодня и вчера: полночь по Бишкеку', () => {
  // 2026-12-20T18:00:00Z — ровно полночь 21 декабря в Бишкеке.
  const midnight = new Date('2026-12-20T18:00:00Z')
  it('секунда до полуночи — вчера, полночь — сегодня', () => {
    expect(recentDay('2026-12-20T17:59:59Z', midnight)).toBe('yesterday')
    expect(recentDay('2026-12-20T18:00:00Z', midnight)).toBe('today')
  })

  it('первое марта: вчера — 28 февраля', () => {
    const march = new Date('2027-03-01T03:00:00Z') // 1 марта, 09:00 в Бишкеке
    expect(recentDay('2027-02-28T17:00:00Z', march)).toBe('yesterday') // 28 фев., 23:00
    expect(recentDay('2027-02-27T17:00:00Z', march)).toBeNull()
  })
})
