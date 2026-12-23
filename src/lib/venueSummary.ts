// Черновик резюме и рекомендаций от ИИ (#39). Функция venue-summary только возвращает текст:
// админ правит его и отмечает «Текст проверен», сохраняет экран.
import { FunctionsHttpError } from '@supabase/supabase-js'
import { getSupabase } from './supabase'

export type SummaryError =
  | 'not_configured'
  | 'limit'
  | 'ai_failed'
  | 'sent'
  | 'forbidden'
  | 'not_found'
  | 'unauthorized'
  | 'network'
  | 'server'

const KNOWN: SummaryError[] = [
  'not_configured',
  'limit',
  'ai_failed',
  'sent',
  'forbidden',
  'not_found',
  'unauthorized',
]

export type SummaryResult =
  { summary: string; recommendations: string; error: null } | { error: SummaryError }

export async function generateVenueSummary(report: string): Promise<SummaryResult> {
  const { data, error } = await getSupabase().functions.invoke<{
    summary: string
    recommendations: string
  }>('venue-summary', { body: { report } })
  if (!error && data) return { ...data, error: null }
  if (error instanceof FunctionsHttpError) {
    const answer = (await (error.context as Response).json().catch(() => null)) as {
      error?: string
    } | null
    return { error: KNOWN.find((k) => k === answer?.error) ?? 'server' }
  }
  return { error: error ? 'network' : 'server' }
}
