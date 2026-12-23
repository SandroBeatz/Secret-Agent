import { formatPercent } from '../../lib/format'
import type { TFunction } from 'i18next'
import type { BadgeTone } from '../../components/Badge'
import type { TeamAgent } from '../../lib/team'

export type AgentState = 'active' | 'invited' | 'off'

/** Приглашён — ещё ни разу не вошёл по ссылке. */
export function agentState(agent: TeamAgent): AgentState {
  if (agent.status === 'deactivated') return 'off'
  return agent.joined ? 'active' : 'invited'
}

export const STATE_TONE: Record<AgentState, BadgeTone> = {
  active: 'soft',
  invited: 'sand',
  off: 'neutral',
}

/** Свободен — активен, вошёл и без текущего задания. */
export const isFree = (agent: TeamAgent) => agentState(agent) === 'active' && !agent.task_label

/** «Ахунбаева · в работе», «Свободен», «Ещё не вошёл». */
export function agentNow(agent: TeamAgent, t: TFunction): string {
  if (agent.task_label && agent.task_status) {
    return t('team.task', {
      label: agent.task_label,
      status: t(`team.taskStatus.${agent.task_status}`),
    })
  }
  if (agentState(agent) === 'invited') return t('team.notJoined')
  if (agentState(agent) === 'off') return '—'
  return t('team.free')
}

/** Доля сданных отчётов, которые хоть раз возвращались на доработку. */
export function returnShare(agent: TeamAgent): string {
  const stat = agent.stat
  if (!stat || stat.submitted === 0) return '—'
  return formatPercent((stat.returned * 100) / stat.submitted)
}

/** Срывы сроков: просрочки. */
export function overdueCount(agent: TeamAgent): string {
  return agent.stat ? String(agent.stat.overdue) : '—'
}
