import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/Button'
import { Icon } from '../../../components/Icon'
import type { CategoryRef } from '../../../lib/questionnaires'

/** Правая колонка: максимумы по категориям и общий, пересчитываются при каждой правке. */
export function Totals({
  categories,
  byCategory,
  total,
  penaltyOnly,
  onPreview,
}: {
  categories: CategoryRef[]
  byCategory: Record<string, number>
  total: number
  penaltyOnly: string[]
  onPreview: () => void
}) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'
  const used = categories.filter((c) => c.id in byCategory)
  return (
    <aside className="card stack builder-totals" aria-labelledby="builder-totals">
      <h2 id="builder-totals">{t(`${b}.totals`)}</h2>
      {used.length > 0 && (
        <dl className="totals-list" aria-label={t(`${b}.totalsLabel`)}>
          {used.map((c) => (
            <div key={c.id}>
              <dt>
                <strong>{c.code}</strong>{' '}
                {c.name !== c.code && <span className="muted">{c.name}</span>}
              </dt>
              <dd>{byCategory[c.id]}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="totals-sum" aria-live="polite">
        <span className="muted">{t(`${b}.maximum`)}</span>
        <strong>{total}</strong>
      </div>
      {penaltyOnly.map((id) => (
        <p key={id} className="auth-notice auth-notice-warn" role="status">
          {t(`${b}.penaltyOnly`, { code: categories.find((c) => c.id === id)?.code ?? '' })}
        </p>
      ))}
      <p className="muted small">{t(`${b}.totalsNote`)}</p>
      <Button id="builder-preview" variant="secondary" block onClick={onPreview}>
        {t(`${b}.preview`)} <Icon name="phone" size={16} />
      </Button>
    </aside>
  )
}
