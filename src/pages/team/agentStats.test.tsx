import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ru } from '../../i18n/ru'
import type { AgentStat, TeamAgent } from '../../lib/team'
import { AgentScore } from './AgentStats'
import { overdueCount, returnShare } from './agentView'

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
  visits: 4,
}

const stat = (over: Partial<AgentStat>): AgentStat => ({
  overdue: 1,
  declined: 0,
  submitted: 4,
  returned: 1,
  percent: 90,
  compared: 4,
  bias: 25,
  label: null,
  ...over,
})

describe('статистика агента', () => {
  it('щедрый: метка и пояснение для диктора', () => {
    render(<AgentScore agent={{ ...base, stat: stat({ label: 'generous', bias: 24.6 }) }} />)
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(screen.getByText(ru.team.label.generous)).toBeInTheDocument()
    expect(
      screen.getByText('Ставит в среднем на 25 п. выше других агентов в тех же локациях'),
    ).toBeInTheDocument()
  })

  it('строгий — разница по модулю', () => {
    render(<AgentScore agent={{ ...base, stat: stat({ label: 'strict', bias: -12 }) }} />)
    expect(screen.getByText(ru.team.label.strict)).toBeInTheDocument()
    expect(screen.getByText(/на 12 п\. ниже/)).toBeInTheDocument()
  })

  it('без метки и без статистики', () => {
    const { rerender } = render(<AgentScore agent={{ ...base, stat: stat({}) }} />)
    expect(screen.queryByText(ru.team.label.generous)).not.toBeInTheDocument()
    rerender(<AgentScore agent={base} />)
    expect(screen.getByText('—')).toBeInTheDocument()
    rerender(<AgentScore agent={{ ...base, stat: stat({ percent: null }) }} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('доля возвратов и срывы', () => {
    expect(returnShare({ ...base, stat: stat({ submitted: 7, returned: 2 }) })).toBe('29%')
    expect(returnShare({ ...base, stat: stat({ submitted: 0, returned: 0 }) })).toBe('—')
    expect(returnShare(base)).toBe('—')
    expect(overdueCount({ ...base, stat: stat({ overdue: 2 }) })).toBe('2')
    expect(overdueCount(base)).toBe('—')
  })
})
