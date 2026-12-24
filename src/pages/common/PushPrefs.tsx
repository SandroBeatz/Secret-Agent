import { useTranslation } from 'react-i18next'
import type { PushRole } from '../../lib/pushRules'
import { CheckField } from '../../components/Field'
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
