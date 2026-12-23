import type { TFunction } from 'i18next'
import {
  delta,
  loadLocationScores,
  type AnalyticsError,
  type AnalyticsFilter,
  type CategoryAverage,
  type LocationScore,
} from './analytics'
import { excelDate } from './format'
import { getSupabase } from './supabase'
import { buildXlsx, type Cell, type Sheet } from './xlsx'

// Выгрузка аналитики в Excel (#35): рейтинг локаций с категориями и ответы по отчётам
// за период, с фильтрами города и бренда. Считает база, как и на экране.

export interface ExportAnswer {
  visited_at: string | null
  city_name: string
  brand_name: string
  address: string
  section_title: string
  category_code: string | null
  question_text: string
  points: number
  maximum: number
  percent: number | string | null
  note: string | null
}

type Result<T> = { data: T; error: null } | { data: null; error: AnalyticsError }

const share = (percent: number | null): Cell =>
  percent === null ? null : { percent: percent / 100 }

/** Листы книги: рейтинг и ответы. Отдельно от загрузки — чтобы проверять без базы. */
export function analyticsSheets(
  t: TFunction,
  locations: LocationScore[],
  categories: Pick<CategoryAverage, 'id' | 'code'>[],
  answers: ExportAnswer[],
): Sheet[] {
  const rating: Sheet = {
    name: t('analyticsExport.rating'),
    columns: [
      { header: t('analyticsExport.col.place'), width: 8 },
      { header: t('analyticsExport.col.city'), width: 14 },
      { header: t('analyticsExport.col.brand'), width: 16 },
      { header: t('analyticsExport.col.address'), width: 28 },
      { header: t('analyticsExport.col.total'), width: 10 },
      ...categories.map((c) => ({ header: c.code, width: 9 })),
      { header: t('analyticsExport.col.previous'), width: 12 },
      { header: t('analyticsExport.col.change'), width: 12 },
      { header: t('analyticsExport.col.points'), width: 10 },
      { header: t('analyticsExport.col.maximum'), width: 10 },
      { header: t('analyticsExport.col.reports'), width: 10 },
    ],
    rows: locations.map((l) => {
      const change = delta(l.percent, l.previous)
      return [
        l.place,
        l.city_name,
        l.brand_name,
        l.address,
        share(l.percent),
        ...categories.map((c) => share(l.categories[c.id] ?? null)),
        share(l.previous),
        // Изменение — в процентных пунктах, как на экране: целое число.
        change,
        l.points === null ? null : Math.round(l.points * 10) / 10,
        l.maximum === null ? null : Math.round(l.maximum * 10) / 10,
        l.reports,
      ]
    }),
  }
  const replies: Sheet = {
    name: t('analyticsExport.answers'),
    columns: [
      { header: t('analyticsExport.col.visit'), width: 17 },
      { header: t('analyticsExport.col.city'), width: 14 },
      { header: t('analyticsExport.col.brand'), width: 16 },
      { header: t('analyticsExport.col.address'), width: 28 },
      { header: t('analyticsExport.col.section'), width: 22 },
      { header: t('analyticsExport.col.category'), width: 9 },
      { header: t('analyticsExport.col.question'), width: 48 },
      { header: t('analyticsExport.col.score'), width: 8 },
      { header: t('analyticsExport.col.maximum'), width: 10 },
      { header: t('analyticsExport.col.percent'), width: 10 },
      { header: t('analyticsExport.col.note'), width: 48 },
    ],
    rows: answers.map((a) => [
      a.visited_at ? { date: excelDate(a.visited_at) } : null,
      a.city_name,
      a.brand_name,
      a.address,
      a.section_title,
      a.category_code,
      a.question_text,
      a.points,
      a.maximum,
      share(a.percent === null ? null : Number(a.percent)),
      a.note,
    ]),
  }
  return [rating, replies]
}

/** Книга за период с фильтрами. */
export async function exportAnalytics(
  t: TFunction,
  filter: AnalyticsFilter,
  categories: Pick<CategoryAverage, 'id' | 'code'>[],
): Promise<Result<Uint8Array>> {
  try {
    const [locations, answers] = await Promise.all([
      loadLocationScores(filter),
      getSupabase().rpc('analytics_export_answers', {
        period: filter.period,
        city: filter.city ?? undefined,
        brand: filter.brand ?? undefined,
      }),
    ])
    if (locations.error) return { data: null, error: locations.error }
    if (answers.error)
      return { data: null, error: answers.error.code === '42501' ? 'forbidden' : 'server' }
    const sheets = analyticsSheets(
      t,
      locations.data,
      categories,
      (answers.data ?? []) as ExportAnswer[],
    )
    return { data: buildXlsx(sheets), error: null }
  } catch {
    return { data: null, error: 'network' }
  }
}
