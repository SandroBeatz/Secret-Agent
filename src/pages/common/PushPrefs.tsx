import { useTranslation } from 'react-i18next'
import type { PushRole } from '../../lib/pushRules'
import { CheckField } from '../../components/Field'
import { Skeleton } from '../../components/Skeleton'
import { plain } from '../../i18n'
import { PUSH_EVENTS, eventOn, pushOn, withEvent, type NotifyPrefs } from '../../lib/profile'

/** Главный переключатель пушей и переключатели по событиям своей роли. */
export function PushPrefs({
  role,
  prefs,
  disabled,
  onChange,
}: {
  role: PushRole
  prefs: NotifyPrefs
  disabled?: boolean
  onChange: (next: NotifyPrefs) => void
}) {
  const { t } = useTranslation()
  const master = pushOn(prefs)
  return (
    <div className="push-prefs">
      <CheckField
        toggle
        label={t('settings.push')}
        hint={t('settings.pushHint')}
        checked={master}
        disabled={disabled}
        onChange={(event) => onChange({ ...prefs, push: event.target.checked })}
      />
      {PUSH_EVENTS[role].map((kind) => (
        <CheckField
          key={kind}
          toggle
          label={plain(t)(`settings.event.${kind}`)}
          hint={kind === 'deadline_soon' ? t('settings.deadlineHint') : undefined}
          checked={master && eventOn(prefs, kind)}
          disabled={disabled || !master}
          onChange={(event) => onChange(withEvent(prefs, kind, event.target.checked))}
        />
      ))}
    </div>
  )
}

/** Переключатели без данных: столько же строк, сколько в PushPrefs этой роли. */
export function PushPrefsSkeleton({ role }: { role: PushRole }) {
  const rows = [
    { width: 130, hint: true },
    ...PUSH_EVENTS[role].map((kind) => ({ width: 170, hint: kind === 'deadline_soon' })),
  ]
  return (
    <div className="push-prefs">
      {rows.map((row, index) => (
        <div key={index} className="check check-toggle">
          <Skeleton shape="block" width={44} height={26} style={{ borderRadius: 13 }} />
          <span className="check-text">
            <span className="check-label">
              <Skeleton width={row.width} />
            </span>
            {row.hint && (
              <span className="field-hint">
                <Skeleton width={140} />
              </span>
            )}
          </span>
        </div>
      ))}
    </div>
  )
}
