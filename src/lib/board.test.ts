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

// ─── Дополнительно (tester, #18): граничные статусы, поиск агентов, сроки ─────

describe('действия по каждому статусу', () => {
  // Ожидания — из решений #69 и правил change_assignment: сданное не отменить и не
  // переназначить, требования — пока агент не взялся (в плане или назначено).
  const all: AssignmentStatus[] = [
    'planned',
    'assigned',
    'accepted',
    'declined',
    'in_progress',
    'returned',
    'curator_review',
    'admin_review',
    'approved',
    'overdue',
    'cancelled',
  ]
  const allowed = {
    assign: ['planned', 'assigned', 'accepted', 'declined', 'overdue'],
    unassign: ['assigned', 'accepted', 'declined'],
    reopen: ['overdue'],
    cancel: ['planned', 'assigned', 'accepted', 'in_progress', 'declined', 'overdue'],
    requirements: ['planned', 'assigned'],
  }

  it.each(all)('%s', (status) => {
    const can = actionsOf(task({ status }))
    for (const [action, from] of Object.entries(allowed))
      expect([action, can[action as keyof typeof can]]).toEqual([action, from.includes(status)])
  })
})

describe('выбор агента: края', () => {
  const agents = [
    agent({ id: 'a', full_name: 'Айбек', phone: '+996 (700) 12-34-56', active_tasks: 1 }),
    agent({ id: 'b', full_name: 'Бакыт', phone: null }),
    agent({
      id: 'c',
      full_name: 'Чолпон',
      phone: '+996700000000',
      last_visit_at: '2026-11-03T06:00:00Z',
    }),
  ]

  it('телефон ищется по цифрам независимо от записи', () => {
    expect(pickAgents(agents, '700 1234', 'all').map((a) => a.id)).toEqual(['a'])
    expect(pickAgents(agents, '+996', 'all').map((a) => a.id)).toEqual(['a', 'c'])
  })

  it('запрос без цифр не совпадает со всеми телефонами', () => {
    expect(pickAgents(agents, '+', 'all')).toEqual([])
    expect(pickAgents(agents, '(', 'all')).toEqual([])
  })

  it('пустой и пробельный запрос — все агенты', () => {
    expect(pickAgents(agents, '   ', 'all')).toHaveLength(3)
  })

  it('фильтр и поиск вместе', () => {
    expect(pickAgents(agents, '996', 'free').map((a) => a.id)).toEqual(['c'])
    expect(pickAgents(agents, '996', 'new').map((a) => a.id)).toEqual(['a'])
  })

  it('бывший здесь — в конце, даже если свободен', () => {
    expect(pickAgents(agents, '', 'all').map((a) => a.id)).toEqual(['b', 'a', 'c'])
  })

  it('не меняет исходный список', () => {
    const before = agents.map((a) => a.id)
    pickAgents(agents, '', 'all')
    expect(agents.map((a) => a.id)).toEqual(before)
  })
})

describe('дни до дедлайна: границы', () => {
  // Дедлайн — полночь по Бишкеку (UTC+6) после последнего дня периода.
  const deadline = '2026-12-31T18:00:00Z' // 1 января 00:00 по Бишкеку

  it('за миллисекунду до дедлайна — ещё день, в момент дедлайна — ноль', () => {
    const at = new Date(deadline).getTime()
    expect(daysLeft(deadline, at - 1)).toBe(1)
    expect(daysLeft(deadline, at) === 0).toBe(true)
    expect(daysLeft(deadline, at + 1) <= 0).toBe(true)
    expect(daysLeft(deadline, at + 86_400_000 + 1)).toBe(-1)
  })

  it('полночь по Бишкеку при другом поясе устройства', () => {
    // 31 декабря 00:00 по Бишкеку = 30 декабря 18:00 UTC: ровно сутки до дедлайна.
    expect(daysLeft(deadline, Date.parse('2026-12-30T18:00:00Z'))).toBe(1)
    expect(daysLeft(deadline, Date.parse('2026-12-30T17:59:59Z'))).toBe(2)
  })

  it('февраль: период 16–28 и високосный 16–29', () => {
    // Начало периода, 16 февраля 00:00 по Бишкеку.
    expect(daysLeft('2027-02-28T18:00:00Z', Date.parse('2027-02-15T18:00:00Z'))).toBe(13)
    expect(daysLeft('2028-02-29T18:00:00Z', Date.parse('2028-02-15T18:00:00Z'))).toBe(14)
  })

  it('15-е и 16-е: дедлайн первой половины — 16-е 00:00', () => {
    const first = '2026-12-15T18:00:00Z'
    expect(daysLeft(first, Date.parse('2026-12-15T06:00:00Z'))).toBe(1)
    expect(daysLeft(first, Date.parse('2026-12-15T18:00:00Z')) === 0).toBe(true)
  })
})

describe('балл в процентах: края', () => {
  it('округление и ноль', () => {
    expect(scorePercent(task({ score_points: 2, score_max: 3 }))).toBe(67)
    expect(scorePercent(task({ score_points: 0, score_max: 10 }))).toBe(0)
  })
})
