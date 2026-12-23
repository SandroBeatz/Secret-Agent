export const LOCALE = 'ru-RU'
export const TIME_ZONE = 'Asia/Bishkek'

const date = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

const dateTime = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
})

const number = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 })

/** «15 февраля 2026 г.» по времени Бишкека, в каком бы поясе ни был телефон. */
export function formatDate(value: Date | string): string {
  return date.format(new Date(value))
}

/** «15 февраля в 19:30» по времени Бишкека. */
export function formatDateTime(value: Date | string): string {
  return dateTime.format(new Date(value))
}

/** Балл со знаком минус, а не дефисом: «−5». */
export function formatPoints(points: number): string {
  return points < 0 ? `\u2212${Math.abs(points)}` : String(points)
}

/** «2 000 сом» с неразрывными пробелами. */
export function formatMoney(som: number): string {
  return `${number.format(som)}\u00a0сом`
}
