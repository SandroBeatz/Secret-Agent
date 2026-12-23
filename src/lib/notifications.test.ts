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
