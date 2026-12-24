import type { ru } from './ru'

/**
 * Словарь другого языка по образцу ru.ts: те же ключи, но свои формы множественного числа.
 * В русском у i18next формы _one, _few, _many; в кыргызском — _one и _other.
 * Опечатку в ключе или пропущенную строку ловит tsc.
 */
type OneOther<T> = {
  [
    K in keyof T as K extends `${string}_few`
      ? never
      : K extends `${infer Base}_many`
        ? `${Base}_other`
        : K
  ]: T[K] extends string ? string : OneOther<T[K]>
}

export type KyDictionary = OneOther<typeof ru>
