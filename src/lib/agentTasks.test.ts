import { describe, expect, it } from 'vitest'
import {
  agentTasksError,
  daysLeft,
  declineText,
  groupOf,
  groupTasks,
  lastDay,
  type AgentTask,
} from './agentTasks'

function task(patch: Partial<AgentTask>): AgentTask {
  return {
    id: 't',
    status: 'assigned',
    period_starts_on: '2026-12-16',
    period_ends_on: '2026-12-31',
    deadline: '2026-12-31T18:00:00Z',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    city_name: 'Бишкек',
    check_limit: 2000,
    questionnaire_version_id: 'v1',
    questions: 10,
    answered: 0,
    requirements: [],
    curator_name: 'Айгерим',
    return_comment: null,
    updated_at: '2026-12-20T08:00:00Z',
    ...patch,
  }
}

describe('задания агента', () => {
  it('группы по статусу', () => {
    expect(groupOf('assigned')).toBe('new')
    expect(groupOf('accepted')).toBe('current')
    expect(groupOf('in_progress')).toBe('current')
    expect(groupOf('returned')).toBe('current')
    expect(groupOf('curator_review')).toBe('review')
    expect(groupOf('admin_review')).toBe('review')
    expect(groupOf('overdue')).toBe('overdue')
    for (const status of ['planned', 'declined', 'approved', 'cancelled'] as const)
      expect(groupOf(status)).toBeNull()
  })

  it('внутри группы — по сроку, затем по бренду', () => {
    const groups = groupTasks([
      task({ id: 'b', brand_name: 'Скайберри' }),
      task({ id: 'c', deadline: '2026-12-15T18:00:00Z' }),
      task({ id: 'a', brand_name: 'Капито' }),
      task({ id: 'x', status: 'declined' }),
    ])
    expect(groups.new.map((t) => t.id)).toEqual(['c', 'a', 'b'])
    expect(Object.values(groups).flat()).toHaveLength(3)
  })

  it('последний день и дни до срока', () => {
    // Срок 2026-12-31T18:00Z — полночь 1 января по Бишкеку: сдать до 31 декабря.
    expect(lastDay('2026-12-31T18:00:00Z')).toBe('31 декабря')
    const now = new Date('2026-12-23T04:00:00Z').getTime()
    expect(daysLeft('2026-12-31T18:00:00Z', now)).toBe(9)
    expect(daysLeft('2026-12-23T18:00:00Z', now)).toBe(1)
    expect(daysLeft('2026-12-22T18:00:00Z', now)).toBeLessThanOrEqual(0)
  })

  it('текст отказа для куратора', () => {
    expect(declineText('Заболел или уезжаю', 'away', '')).toBe('Заболел или уезжаю')
    expect(declineText('Заболел или уезжаю', 'away', ' до пятницы ')).toBe(
      'Заболел или уезжаю: до пятницы',
    )
    expect(declineText('Другое', 'other', '  ')).toBeNull()
    expect(declineText('Другое', 'other', 'Переезд')).toBe('Другое: Переезд')
  })

  it('ошибки', () => {
    expect(agentTasksError({ code: '42501' })).toBe('forbidden')
    expect(agentTasksError({ message: 'Load failed' })).toBe('network')
    expect(agentTasksError({ code: 'XX000' })).toBe('server')
  })
})

describe('задания агента: границы (tester)', () => {
  const at = (iso: string) => new Date(iso).getTime()

  it('дедлайн периода — полночь по Бишкеку: 15-е, конец месяца, февраль', () => {
    // Период 01–15: дедлайн 16-го 00:00 по Бишкеку = 15-го 18:00 UTC.
    expect(lastDay('2027-01-15T18:00:00Z')).toBe('15 января')
    // Период 16–конец: 31 декабря, 28 февраля, 29 февраля в високосный год.
    expect(lastDay('2026-12-31T18:00:00Z')).toBe('31 декабря')
    expect(lastDay('2027-02-28T18:00:00Z')).toBe('28 февраля')
    expect(lastDay('2028-02-29T18:00:00Z')).toBe('29 февраля')
  })

  it('дни до срока у полуночи по Бишкеку', () => {
    const deadline = '2026-12-31T18:00:00Z' // 1 января 00:00 по Бишкеку
    expect(daysLeft(deadline, at('2026-12-31T17:59:59Z'))).toBe(1) // 31-го 23:59 — сдать сегодня
    expect(daysLeft(deadline, at('2026-12-30T18:00:00Z'))).toBe(1) // 31-го 00:00 — сегодня
    expect(daysLeft(deadline, at('2026-12-30T17:59:59Z'))).toBe(2) // 30-го 23:59 — ещё завтра
    expect(daysLeft(deadline, at('2026-12-31T18:00:00Z'))).toBeLessThanOrEqual(0) // ровно в срок — прошёл
    expect(daysLeft(deadline, at('2027-01-05T00:00:00Z'))).toBeLessThanOrEqual(0)
  })

  it('продление на 48 часов кончается посреди дня: считаем календарные дни Бишкека', () => {
    const late = '2026-12-25T08:37:00Z' // 25 декабря 14:37 по Бишкеку
    // 25 декабря 02:00 по Бишкеку: срок сегодня, хотя до него больше 12 часов.
    expect(daysLeft(late, at('2026-12-24T20:00:00Z'))).toBe(1)
    // 23 декабря 23:59 по Бишкеку: сегодня 23-е, срок 25-го — три дня с сегодняшним.
    expect(daysLeft(late, at('2026-12-23T17:59:00Z'))).toBe(3)
    expect(daysLeft(late, at('2026-12-25T08:37:00Z'))).toBeLessThanOrEqual(0)
    const text = lastDay(late)
    expect(text).toContain('25 декабря')
    expect(text).toContain('14:37')
  })

  it('пояс устройства не влияет на дату и дни', () => {
    const tz = process.env.TZ
    try {
      for (const zone of ['America/Los_Angeles', 'Pacific/Kiritimati', 'UTC']) {
        process.env.TZ = zone
        expect(lastDay('2026-12-31T18:00:00Z')).toBe('31 декабря')
        expect(daysLeft('2026-12-31T18:00:00Z', at('2026-12-30T18:00:00Z'))).toBe(1)
      }
    } finally {
      process.env.TZ = tz
    }
  })

  it('группы: каждое видимое задание ровно в одной группе', () => {
    const statuses = [
      'assigned',
      'accepted',
      'in_progress',
      'returned',
      'curator_review',
      'admin_review',
      'overdue',
      'planned',
      'declined',
      'approved',
      'cancelled',
    ] as const
    const groups = groupTasks(statuses.map((status) => task({ id: status, status })))
    expect(groups.current.map((t) => t.id).sort()).toEqual(['accepted', 'in_progress', 'returned'])
    expect(groups.new.map((t) => t.id)).toEqual(['assigned'])
    expect(groups.review.map((t) => t.id).sort()).toEqual(['admin_review', 'curator_review'])
    expect(groups.overdue.map((t) => t.id)).toEqual(['overdue'])
  })

  it('текст отказа: «Причина: комментарий» для каждой причины из списка', () => {
    for (const reason of ['deadline', 'known', 'away'] as const)
      expect(declineText('Причина', reason, '  текст  ')).toBe('Причина: текст')
    expect(declineText('Другое', 'other', '')).toBeNull()
  })

  it('ошибки сети браузеров и не сеть', () => {
    expect(agentTasksError({ message: 'TypeError: Failed to fetch' })).toBe('network')
    expect(agentTasksError({ message: 'NetworkError when attempting to fetch resource.' })).toBe(
      'network',
    )
    // Ошибка базы с кодом — не сеть, даже если в тексте есть «fetch».
    expect(agentTasksError({ code: 'P0001', message: 'fetch failed' })).toBe('server')
    expect(agentTasksError({})).toBe('server')
  })
})
