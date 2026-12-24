/** Языки интерфейса. Даты и числа пишутся по правилам выбранного языка. */
export type FormatLanguage = 'ru' | 'ky'

export const LOCALES: Record<FormatLanguage, string> = { ru: 'ru-RU', ky: 'ky-KG' }
export const TIME_ZONE = 'Asia/Bishkek'

let current: FormatLanguage = 'ru'

/** Вызывается при смене языка (src/i18n). Формат по умолчанию — русский. */
export function setFormatLanguage(language: FormatLanguage): void {
  current = language
}

/** Названия месяцев по-кыргызски (как в CLDR): «15-февраль», коротко «15-фев». */
const KY_MONTHS = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
]
const KY_MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
]

/** Части даты по времени Бишкека: год, месяц (0–11), день, часы и минуты. */
const bishkekParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function partsOf(value: Date) {
  const parts = bishkekParts.formatToParts(value)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? ''
  return {
    year: part('year'),
    month: Number(part('month')) - 1,
    day: Number(part('day')),
    time: `${part('hour')}:${part('minute')}`,
  }
}

/** Полдень по Бишкеку для даты «2026-12-16»: пояс устройства не сдвигает день. */
const noon = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00+06:00`)

/** Даты по-русски: через Intl. */
function buildRu() {
  const locale = LOCALES.ru
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  const dateTime = new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  })
  const dayMonth = new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'long',
  })
  const dayShort = new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'short',
  })
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
  })
  const monthShort = new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, month: 'short' })
  const monthYear = new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    month: 'long',
    year: 'numeric',
  })
  return {
    date: (value: Date) => date.format(value),
    dateTime: (value: Date) => dateTime.format(value),
    dayMonth: (value: Date) => dayMonth.format(value),
    dayShort: (value: Date) => dayShort.format(value).replace(/\.$/, ''),
    time: (value: Date) => time.format(value),
    monthShort: (value: Date) => monthShort.format(value).replace(/\.$/, ''),
    monthYear: (value: Date) => monthYear.format(value).replace(/\s*г\.$/, ''),
    monthName: (value: Date) => monthYear.format(value).split(' ')[0]!,
  }
}

/**
 * Даты по-кыргызски собираем сами по образцу CLDR («2026-ж., 15-февраль»): в Chrome нет
 * данных Intl для ky, и он молча подставил бы язык браузера. Так даты одинаковы везде.
 */
function buildKy() {
  return {
    date: (value: Date) => {
      const p = partsOf(value)
      return `${p.year}-ж., ${p.day}-${KY_MONTHS[p.month]}`
    },
    dateTime: (value: Date) => {
      const p = partsOf(value)
      return `${p.day}-${KY_MONTHS[p.month]} ${p.time}`
    },
    dayMonth: (value: Date) => {
      const p = partsOf(value)
      return `${p.day}-${KY_MONTHS[p.month]}`
    },
    dayShort: (value: Date) => {
      const p = partsOf(value)
      return `${p.day}-${KY_MONTHS_SHORT[p.month]}`
    },
    time: (value: Date) => partsOf(value).time,
    monthShort: (value: Date) => KY_MONTHS_SHORT[partsOf(value).month]!,
    monthName: (value: Date) => KY_MONTHS[partsOf(value).month]!,
    monthYear: (value: Date) => {
      const p = partsOf(value)
      return `${p.year}-ж., ${KY_MONTHS[p.month]}`
    },
  }
}

/** Форматы одного языка. Intl-объекты создаются один раз на язык. */
function build(language: FormatLanguage) {
  const d = language === 'ky' ? buildKy() : buildRu()
  // Числа у ky и ru пишутся одинаково («6 500,5»); где Intl не знает ky — по-русски.
  const number = new Intl.NumberFormat([LOCALES[language], LOCALES.ru], {
    maximumFractionDigits: 2,
  })

  const f = {
    /** «15 февраля 2026 г.» по времени Бишкека, в каком бы поясе ни был телефон. */
    formatDate: (value: Date | string) => d.date(new Date(value)),
    /** «15 февраля в 19:30» по времени Бишкека. */
    formatDateTime: (value: Date | string) => d.dateTime(new Date(value)),
    /** Коротко с годом, где места мало: «01.12.2026» по времени Бишкека. */
    formatDateNumeric: (value: Date | string) => {
      const p = partsOf(new Date(value))
      const two = (n: number) => String(n).padStart(2, '0')
      return `${two(p.day)}.${two(p.month + 1)}.${p.year}`
    },
    /** «2 000 сом» с неразрывными пробелами. */
    formatMoney: (som: number) => `${number.format(som)}\u00a0сом`,
    /** Число с неразрывными пробелами: «6 500». */
    formatNumber: (value: number) => number.format(value),
    /** Дата без года из «2026-12-16»: «16 декабря». */
    formatDay: (day: string) => d.dayMonth(noon(day)),
    /** Коротко: «16 дек.». */
    formatDayShort: (day: string) => d.dayShort(noon(day)),
    /** «21:02» по времени Бишкека. */
    formatTime: (value: Date | string) => d.time(new Date(value)),
    /** Подпись периода на графике: «дек 1» — первая половина декабря, «дек 2» — вторая. */
    formatPeriodShort: (startsOn: string) =>
      `${d.monthShort(noon(startsOn))} ${Number(startsOn.slice(8)) <= 15 ? 1 : 2}`,
    /** Месяц по первому числу «2026-02-01»: «февраль 2026». */
    formatMonth: (month: string) => d.monthYear(noon(month)),
    /** Месяц без года: «февраль». */
    formatMonthName: (month: string) => d.monthName(noon(month)),
    /** Период из дат «2026-12-16» и «2026-12-31»: «16–31 декабря»; через месяц — «16 декабря – 15 января». */
    formatPeriod: (startsOn: string, endsOn: string) => {
      if (startsOn.slice(0, 7) === endsOn.slice(0, 7)) {
        return `${Number(startsOn.slice(8))}\u2013${f.formatDay(endsOn)}`
      }
      return `${f.formatDay(startsOn)} \u2013 ${f.formatDay(endsOn)}`
    },
    /** Период с годом: «1–15 февраля 2026»; через год — «16 декабря 2026 – 15 января 2027». */
    formatPeriodYear: (startsOn: string, endsOn: string) => {
      // По-кыргызски год впереди, как у остальных дат: «2026-ж., 16–31-декабрь».
      if (language === 'ky') {
        if (startsOn.slice(0, 4) === endsOn.slice(0, 4))
          return `${startsOn.slice(0, 4)}-ж., ${f.formatPeriod(startsOn, endsOn)}`
        return `${startsOn.slice(0, 4)}-ж., ${f.formatDay(startsOn)} \u2013 ${endsOn.slice(0, 4)}-ж., ${f.formatDay(endsOn)}`
      }
      if (startsOn.slice(0, 4) === endsOn.slice(0, 4)) {
        return `${f.formatPeriod(startsOn, endsOn)} ${startsOn.slice(0, 4)}`
      }
      return `${f.formatDay(startsOn)} ${startsOn.slice(0, 4)} \u2013 ${f.formatDay(endsOn)} ${endsOn.slice(0, 4)}`
    },
  }
  return f
}

export type Formats = ReturnType<typeof build>

const built = new Map<FormatLanguage, Formats>()

/**
 * Форматы заданного языка. Без аргумента — текущего языка интерфейса.
 * Отчёты заведениям (PDF, превью) всегда берут formatsFor('ru').
 */
export function formatsFor(language: FormatLanguage = current): Formats {
  let f = built.get(language)
  if (!f) {
    f = build(language)
    built.set(language, f)
  }
  return f
}

/** «15 февраля 2026 г.» по времени Бишкека, в каком бы поясе ни был телефон. */
export function formatDate(value: Date | string): string {
  return formatsFor().formatDate(value)
}

/** Коротко с годом, где места мало: «01.12.2026» по времени Бишкека. */
export function formatDateNumeric(value: Date | string): string {
  return formatsFor().formatDateNumeric(value)
}

/** «15 февраля в 19:30» по времени Бишкека. */
export function formatDateTime(value: Date | string): string {
  return formatsFor().formatDateTime(value)
}

/** Балл со знаком минус, а не дефисом: «−5». */
export function formatPoints(points: number): string {
  return points < 0 ? `\u2212${Math.abs(points)}` : String(points)
}

/** «2 000 сом» с неразрывными пробелами. */
export function formatMoney(som: number): string {
  return formatsFor().formatMoney(som)
}

const isoDay = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE })

/** День по календарю Бишкека: «2026-12-16». */
export function bishkekDay(value: Date | string): string {
  return isoDay.format(new Date(value))
}

/** Дата без года из «2026-12-16»: «16 декабря». */
export function formatDay(day: string): string {
  return formatsFor().formatDay(day)
}

/** Коротко: «16 дек.». */
export function formatDayShort(day: string): string {
  return formatsFor().formatDayShort(day)
}

/** Период из дат «2026-12-16» и «2026-12-31»: «16–31 декабря»; через месяц — «16 декабря – 15 января». */
export function formatPeriod(startsOn: string, endsOn: string): string {
  return formatsFor().formatPeriod(startsOn, endsOn)
}

/** Число с неразрывными пробелами: «6 500». */
export function formatNumber(value: number): string {
  return formatsFor().formatNumber(value)
}

/** «21:02» по времени Бишкека. */
export function formatTime(value: Date | string): string {
  return formatsFor().formatTime(value)
}

/** Подпись периода на графике: «дек 1» — первая половина декабря, «дек 2» — вторая. */
export function formatPeriodShort(startsOn: string): string {
  return formatsFor().formatPeriodShort(startsOn)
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
  return formatsFor().formatPeriodYear(startsOn, endsOn)
}

/**
 * Серийный номер даты Excel по времени Бишкека (UTC+6, без перехода на летнее время):
 * в таблице видно то же время, что и на экране, в каком бы поясе ни открыли файл.
 */
export function excelDate(value: Date | string): number {
  const ms = new Date(value).getTime() + 6 * 3600 * 1000
  return ms / 86_400_000 + 25569
}

/** Месяц по первому числу «2026-02-01»: «февраль 2026». */
export function formatMonth(month: string): string {
  return formatsFor().formatMonth(month)
}

export function formatMonthName(month: string): string {
  return formatsFor().formatMonthName(month)
}
