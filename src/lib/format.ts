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

const isoDay = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE })
const dayMonth = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  day: 'numeric',
  month: 'long',
})
const dayShort = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  day: 'numeric',
  month: 'short',
})

/** День по календарю Бишкека: «2026-12-16». */
export function bishkekDay(value: Date | string): string {
  return isoDay.format(new Date(value))
}

/** Дата без года из «2026-12-16»: «16 декабря». */
export function formatDay(day: string): string {
  return dayMonth.format(new Date(`${day}T12:00:00+06:00`))
}

/** Коротко: «16 дек.». */
export function formatDayShort(day: string): string {
  return dayShort.format(new Date(`${day}T12:00:00+06:00`)).replace(/\.$/, '')
}

/** Период из дат «2026-12-16» и «2026-12-31»: «16–31 декабря»; через месяц — «16 декабря – 15 января». */
export function formatPeriod(startsOn: string, endsOn: string): string {
  if (startsOn.slice(0, 7) === endsOn.slice(0, 7)) {
    return `${Number(startsOn.slice(8))}\u2013${formatDay(endsOn)}`
  }
  return `${formatDay(startsOn)} \u2013 ${formatDay(endsOn)}`
}

/** Число с неразрывными пробелами: «6 500». */
export function formatNumber(value: number): string {
  return number.format(value)
}

const time = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
})

/** «21:02» по времени Бишкека. */
export function formatTime(value: Date | string): string {
  return time.format(new Date(value))
}

const monthShort = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, month: 'short' })

/** Подпись периода на графике: «дек 1» — первая половина декабря, «дек 2» — вторая. */
export function formatPeriodShort(startsOn: string): string {
  const month = monthShort.format(new Date(`${startsOn}T12:00:00+06:00`)).replace(/\.$/, '')
  return `${month} ${Number(startsOn.slice(8)) <= 15 ? 1 : 2}`
}

/** Процент для показа: «78%», без данных — прочерк. Округляется только здесь. */
export function formatPercent(value: number | null): string {
  return value === null || Number.isNaN(value) ? '—' : `${Math.round(value)}%`
}

/** Изменение в процентных пунктах: «+4%», «−6%», «0%». */
export function formatDelta(value: number): string {
  const rounded = Math.round(value)
  if (rounded > 0) return `+${rounded}%`
  if (rounded < 0) return `−${Math.abs(rounded)}%`
  return '0%'
}

/** Период с годом: «1–15 февраля 2026»; через год — «16 декабря 2026 – 15 января 2027». */
export function formatPeriodYear(startsOn: string, endsOn: string): string {
  if (startsOn.slice(0, 4) === endsOn.slice(0, 4)) {
    return `${formatPeriod(startsOn, endsOn)} ${startsOn.slice(0, 4)}`
  }
  return `${formatDay(startsOn)} ${startsOn.slice(0, 4)} \u2013 ${formatDay(endsOn)} ${endsOn.slice(0, 4)}`
}

/**
 * Серийный номер даты Excel по времени Бишкека (UTC+6, без перехода на летнее время):
 * в таблице видно то же время, что и на экране, в каком бы поясе ни открыли файл.
 */
export function excelDate(value: Date | string): number {
  const ms = new Date(value).getTime() + 6 * 3600 * 1000
  return ms / 86_400_000 + 25569
}

const monthYear = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  month: 'long',
  year: 'numeric',
})

/** Месяц по первому числу «2026-02-01»: «февраль 2026». */
export function formatMonth(month: string): string {
  return monthYear.format(new Date(`${month.slice(0, 10)}T12:00:00+06:00`)).replace(/\s*г\.$/, '')
}
