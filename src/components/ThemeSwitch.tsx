import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { THEME_PREFERENCES, setThemePreference, useThemePreference } from '../lib/theme'

/** Выбор темы: «Как в системе», «Светлая», «Тёмная». Запоминается на этом устройстве. */
export function ThemeSwitch() {
  const { t } = useTranslation()
  const preference = useThemePreference()
  const name = useId()

  return (
    <fieldset className="segmented">
      <legend>{t('theme.label')}</legend>
      <div className="segmented-options">
        {THEME_PREFERENCES.map((option) => (
          <label key={option} className="segmented-option">
            <input
              type="radio"
              name={name}
              value={option}
              checked={preference === option}
              onChange={() => setThemePreference(option)}
            />
            <span>{t(`theme.${option}`)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
