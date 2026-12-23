import { useTranslation } from 'react-i18next'
import { THEME_PREFERENCES, setThemePreference, useThemePreference } from '../lib/theme'
import { Segmented } from './Segmented'

/** Выбор темы: «Как в системе», «Светлая», «Тёмная». Запоминается на этом устройстве. */
export function ThemeSwitch() {
  const { t } = useTranslation()
  return (
    <Segmented
      label={t('theme.label')}
      value={useThemePreference()}
      options={THEME_PREFERENCES.map((option) => ({ value: option, label: t(`theme.${option}`) }))}
      onChange={setThemePreference}
    />
  )
}
