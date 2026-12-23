import { describe, expect, it } from 'vitest'
import type { AssignmentStatus } from './assignments'
import {
  actionsOf,
  boardError,
  byColumn,
  columnOf,
  daysLeft,
  pickAgents,
  scorePercent,
  type BoardAgent,
  type BoardTask,
} from './board'

function task(patch: Partial<BoardTask> = {}): BoardTask {
  return {
    id: 't1',
    status: 'planned',
    location_id: 'l1',
    brand_name: 'Нават',
    address: 'Ахунбаева, 129',
    city_name: 'Бишкек',
    curator_id: 'k1',
    agent_id: null,
    agent_name: null,
    reason: null,
    return_comment: null,
    late_until: null,
    check_limit: 2000,
    requirements: [],
    questions: 10,
    answered: 0,
    score_points: null,
    score_max: null,
    receipt_amount: null,
    photos: null,
    updated_at: '2026-12-20T08:00:00Z',
    ...patch,
  }
}

const agent = (patch: Partial<BoardAgent>): BoardAgent => ({
  id: 'a',
  full_name: 'Агент',
  phone: null,
  active_tasks: 0,
  last_visit_at: null,
  ...patch,
})

describe('колонки доски', () => {
  it('каждый статус, кроме отменённого, попадает в колонку', () => {
    const expected: Record<AssignmentStatus, string | null> = {
      planned: 'planned',
      assigned: 'assigned',
      accepted: 'assigned',
      declined: 'assigned',
      in_progress: 'working',
      returned: 'working',
      curator_review: 'review',
      admin_review: 'checked',
      approved: 'checked',
      overdue: 'overdue',
      cancelled: null,
    }
    for (const [status, column] of Object.entries(expected))
      expect(columnOf(status as AssignmentStatus)).toBe(column)
  })

  it('byColumn раскладывает и пропускает отменённые', () => {
    const columns = byColumn([
      task({ id: '1' }),
      task({ id: '2', status: 'declined' }),
      task({ id: '3', status: 'cancelled' }),
    ])
    expect(columns.get('planned')!.map((t) => t.id)).toEqual(['1'])
    expect(columns.get('assigned')!.map((t) => t.id)).toEqual(['2'])
    expect([...columns.values()].flat()).toHaveLength(2)
  })
})

describe('действия куратора', () => {
  it('совпадают с правилами базы', () => {
    expect(actionsOf(task({ status: 'planned' }))).toEqual({
      assign: true,
      unassign: false,
      reopen: false,
      cancel: true,
      requirements: true,
    })
    expect(actionsOf(task({ status: 'accepted' }))).toMatchObject({
      assign: true,
      unassign: true,
      requirements: false,
    })
    expect(actionsOf(task({ status: 'overdue' }))).toMatchObject({
      assign: true,
      reopen: true,
      cancel: true,
    })
    // Сданный отчёт не отменить и не переназначить.
    for (const status of ['curator_review', 'admin_review', 'approved', 'returned'] as const)
      expect(Object.values(actionsOf(task({ status }))).some(Boolean)).toBe(false)
    expect(actionsOf(task({ status: 'in_progress' }))).toEqual({
      assign: false,
      unassign: false,
      reopen: false,
      cancel: true,
      requirements: false,
    })
  })
})

describe('выбор агента', () => {
  const agents = [
    agent({ id: 'b', full_name: 'Бекзат Т.', last_visit_at: '2026-12-02T08:00:00Z' }),
    agent({ id: 'a2', full_name: 'Арсен М.', active_tasks: 2, phone: '+996 555 00-00-03' }),
    agent({ id: 'a1', full_name: 'Алина С.', active_tasks: 1 }),
    agent({ id: 'v', full_name: 'Влад', active_tasks: 0 }),
  ]

  it('сначала не бывшие здесь, затем по загрузке и имени', () => {
    expect(pickAgents(agents, '', 'all').map((a) => a.id)).toEqual(['v', 'a1', 'a2', 'b'])
  })

  it('фильтры «Свободны» и «Не были здесь»', () => {
    expect(pickAgents(agents, '', 'free').map((a) => a.id)).toEqual(['v', 'b'])
    expect(pickAgents(agents, '', 'new').map((a) => a.id)).toEqual(['v', 'a1', 'a2'])
  })

  it('поиск по имени без регистра и по цифрам телефона', () => {
    expect(pickAgents(agents, '  алина ', 'all').map((a) => a.id)).toEqual(['a1'])
    expect(pickAgents(agents, '0003', 'all').map((a) => a.id)).toEqual(['a2'])
    expect(pickAgents(agents, 'нет такого', 'all')).toEqual([])
  })
})

describe('прочее', () => {
  it('daysLeft', () => {
    const now = new Date('2026-12-23T04:00:00Z').getTime()
    expect(daysLeft('2026-12-31T18:00:00Z', now)).toBe(9)
    expect(daysLeft('2026-12-23T18:00:00Z', now)).toBe(1)
    expect(daysLeft('2026-12-22T18:00:00Z', now)).toBe(-0)
  })

  it('scorePercent', () => {
    expect(scorePercent(task({ score_points: 61, score_max: 100 }))).toBe(61)
    expect(scorePercent(task({ score_points: 5, score_max: 0 }))).toBeNull()
    expect(scorePercent(task())).toBeNull()
  })

  it('boardError', () => {
    expect(boardError({ code: '42501' })).toBe('forbidden')
    expect(boardError({ code: 'P0002' })).toBe('not_found')
    expect(boardError({ code: '23514' })).toBe('invalid')
    expect(boardError({ message: 'Failed to fetch' })).toBe('network')
    expect(boardError({ code: 'XX000' })).toBe('server')
  })
})
