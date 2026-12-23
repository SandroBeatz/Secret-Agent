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
    expect(declineText('Другое', 'other', 'Переезд')).toBe('Переезд')
  })

  it('ошибки', () => {
    expect(agentTasksError({ code: '42501' })).toBe('forbidden')
    expect(agentTasksError({ message: 'Load failed' })).toBe('network')
    expect(agentTasksError({ code: 'XX000' })).toBe('server')
  })
})
