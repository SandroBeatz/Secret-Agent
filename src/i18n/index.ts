import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { ru } from './ru'

void i18n.use(initReactI18next).init({
  lng: 'ru',
  fallbackLng: 'ru',
  resources: { ru: { translation: ru } },
  interpolation: { escapeValue: false },
})

export default i18n

/**
 * Перевод для вспомогательных функций вне компонентов. Точный тип t с ключами всего
 * словаря TypeScript в таких функциях не осиливает (слишком глубокий), а ключи
 * проверяются там, где строки лежат: в ru.ts.
 */
export type Translate = (key: string, options?: Record<string, unknown>) => string

/** t из useTranslation как Translate — для вспомогательных функций. */
export const plain = (t: unknown) => t as Translate
