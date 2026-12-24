import i18n from 'i18next'
import { initReactI18next, useTranslation } from 'react-i18next'
import { setFormatLanguage } from '../lib/format'
import { ky } from './ky'
import { ru } from './ru'

/** Языки интерфейса. Кыргызский пока черновой: его вычитает носитель (#44, #102). */
export type Language = 'ru' | 'ky'

export const LANGUAGES: readonly Language[] = ['ru', 'ky']

/** Ключ в localStorage: язык выбирают на устройстве, без сети. */
export const LANGUAGE_STORAGE_KEY = 'lang'

function isLanguage(value: unknown): value is Language {
  return LANGUAGES.includes(value as Language)
}

export function readLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return isLanguage(stored) ? stored : 'ru'
  } catch {
    // Хранилище недоступно (приватный режим): по умолчанию русский.
    return 'ru'
  }
}

/** Язык страницы для экранных дикторов и переносов, формат дат и чисел. */
function applyLanguage(language: Language): void {
  setFormatLanguage(language)
  if (typeof document !== 'undefined') document.documentElement.lang = language
}

const initial = readLanguage()
applyLanguage(initial)

void i18n.use(initReactI18next).init({
  lng: initial,
  fallbackLng: 'ru',
  supportedLngs: LANGUAGES,
  resources: { ru: { translation: ru }, ky: { translation: ky } },
  interpolation: { escapeValue: false },
})

// Формат дат меняется раньше, чем перерисуются экраны.
i18n.on('languageChanged', (language) => applyLanguage(isLanguage(language) ? language : 'ru'))

// Выбор в другой вкладке применяется и здесь.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== LANGUAGE_STORAGE_KEY && event.key !== null) return
    const language = readLanguage()
    if (language !== i18n.language) void i18n.changeLanguage(language)
  })
}

/** Сменить язык сразу, без перезагрузки, и запомнить на этом устройстве. */
export function setLanguage(language: Language): void {
  try {
    if (language === 'ru') localStorage.removeItem(LANGUAGE_STORAGE_KEY)
    else localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    // Не сохранилось — язык всё равно сменится до перезагрузки.
  }
  void i18n.changeLanguage(language)
}

/** Текущий язык; компонент перерисуется при смене. */
export function useLanguage(): Language {
  const { i18n: instance } = useTranslation()
  return isLanguage(instance.language) ? instance.language : 'ru'
}

/** Перевод на русском, какой бы язык ни выбран: отчёты заведениям не переводятся. */
export const tRu = i18n.getFixedT('ru')

export default i18n

/**
 * Перевод для вспомогательных функций вне компонентов. Точный тип t с ключами всего
 * словаря TypeScript в таких функциях не осиливает (слишком глубокий), а ключи
 * проверяются там, где строки лежат: в ru.ts.
 */
export type Translate = (key: string, options?: Record<string, unknown>) => string

/** t из useTranslation как Translate — для вспомогательных функций. */
export const plain = (t: unknown) => t as Translate
