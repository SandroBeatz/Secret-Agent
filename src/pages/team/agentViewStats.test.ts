import { describe, expect, it } from 'vitest'
import type { AgentStat, TeamAgent } from '../../lib/team'
import { overdueCount, returnShare } from './agentView'

// Доля возвратов (#34, раздел 8): сданные отчёты, которые хоть раз возвращались.
// Показывается целым процентом.

const base: TeamAgent = {
  id: 'a1',
  full_name: 'Агент',
  phone: '+996000000001',
  city_id: 'c1',
  curator_id: 'k1',
  status: 'active',
  joined: true,
  invite_expires_at: null,
  task_label: null,
  task_status: null,
  visits: 0,
}

const withStat = (submitted: number, returned: number, overdue = 0): TeamAgent => ({
  ...base,
  stat: {
    overdue,
    declined: 0,
    submitted,
    returned,
    percent: null,
    compared: 0,
    bias: null,
    label: null,
  } satisfies AgentStat,
})

describe('доля возвратов: округление', () => {
  it.each([
    [8, 1, '13%'], // 12,5 — половина вверх
    [3, 2, '67%'], // 66,67
    [3, 1, '33%'], // 33,33
    [200, 1, '1%'], // 0,5
    [201, 1, '0%'], // 0,497 — меньше половины
    [6, 6, '100%'],
    [5, 0, '0%'],
  ])('сдано %i, возвращено %i — %s', (submitted, returned, expected) => {
    expect(returnShare(withStat(submitted, returned))).toBe(expected)
  })

  it('нет сданных — прочерк, а не 0% и не NaN', () => {
    expect(returnShare(withStat(0, 0))).toBe('—')
  })

  it('просрочки: ноль показывается нулём', () => {
    expect(overdueCount(withStat(0, 0, 0))).toBe('0')
  })
})
