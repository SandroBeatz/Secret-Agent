import { useTranslation } from 'react-i18next'
import { Badge } from '../../components/Badge'
import { formatPercent } from '../../lib/format'
import type { TeamAgent } from '../../lib/team'

/**
 * Средний балл агента с меткой «щедрый» или «строгий» (#34): агент ставит заметно выше
 * или ниже других агентов в тех же локациях. Метку видят только админ и куратор.
 */
export function AgentScore({ agent }: { agent: TeamAgent }) {
  const { t } = useTranslation()
  const stat = agent.stat
  if (!stat || stat.percent === null) return <>—</>
  return (
    <span className="agent-score">
      {formatPercent(stat.percent)}
      {stat.label && stat.bias !== null && (
        <span title={t(`team.labelHint.${stat.label}`, { delta: Math.round(Math.abs(stat.bias)) })}>
          <Badge tone="sand">{t(`team.label.${stat.label}`)}</Badge>
          <span className="visually-hidden">
            {t(`team.labelHint.${stat.label}`, { delta: Math.round(Math.abs(stat.bias)) })}
          </span>
        </span>
      )}
    </span>
  )
}
