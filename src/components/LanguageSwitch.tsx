import { useTranslation } from 'react-i18next'
import { LANGUAGES, setLanguage, useLanguage } from '../i18n'
import { Segmented } from './Segmented'

/**
 * Выбор языка: «Русский», «Кыргызча». Запоминается на этом устройстве и меняется сразу.
 * Названия языков пишутся на самих языках, чтобы их узнал тот, кто не читает текущий.
 */
export function LanguageSwitch() {
  const { t } = useTranslation()
  return (
    <div className="stack-tight">
      <Segmented
        label={t('language.label')}
        value={useLanguage()}
        options={LANGUAGES.map((option) => ({
          value: option,
          label: t(`language.${option}`),
          lang: option,
        }))}
        onChange={setLanguage}
      />
      <p className="muted">{t('language.draft')}</p>
    </div>
  )
}
