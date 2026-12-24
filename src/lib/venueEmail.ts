// Письмо с отчётом заведению (#40). PDF собирается в браузере тем же модулем, что и для
// скачивания, кладётся в хранилище venue-pdfs, а функция send-venue-report отправляет его
// управляющему через Resend. Один запрос — одно письмо: повтор с тем же request безопасен.
import { FunctionsHttpError } from '@supabase/supabase-js'
import type { TFunction } from 'i18next'
import { getSupabase } from './supabase'
import type { VenueReport } from './venueReports'

export type EmailError =
  | 'not_configured'
  | 'send_failed'
  | 'sending'
  | 'not_ready'
  | 'no_email'
  | 'no_pdf'
  | 'pdf'
  | 'photos'
  | 'forbidden'
  | 'not_found'
  | 'unauthorized'
  | 'network'
  | 'server'

const KNOWN: EmailError[] = [
  'not_configured',
  'send_failed',
  'sending',
  'not_ready',
  'no_email',
  'no_pdf',
  'forbidden',
  'not_found',
  'unauthorized',
]

export type EmailStatus = 'sending' | 'sent' | 'delivered' | 'bounced' | 'failed'

export interface VenueEmail {
  id: string
  to_email: string
  status: EmailStatus
  error: string | null
  created_at: string
}

/** Собрать PDF, положить в хранилище и отправить письмо. */
export async function sendVenueEmail(
  t: TFunction,
  report: VenueReport,
): Promise<{ error: EmailError | null }> {
  const request = crypto.randomUUID()
  const pdf = await import('./venuePdfAssets')
    .then(({ makeVenuePdf }) => makeVenuePdf(t, report))
    .catch(() => ({ error: 'network' as const }))
  if ('error' in pdf) return { error: 'pdf' }
  // Отчёт без части фото управляющему не отправляем: лучше повторить.
  if (pdf.missed > 0) return { error: 'photos' }
  try {
    const upload = await getSupabase()
      .storage.from('venue-pdfs')
      .upload(`${report.id}/${request}.pdf`, pdf.blob, { contentType: 'application/pdf' })
    if (upload.error) return { error: 'network' }
    const { error } = await getSupabase().functions.invoke('send-venue-report', {
      body: { report: report.id, request },
    })
    if (!error) return { error: null }
    if (error instanceof FunctionsHttpError) {
      const answer = (await (error.context as Response).json().catch(() => null)) as {
        error?: string
      } | null
      return { error: KNOWN.find((k) => k === answer?.error) ?? 'server' }
    }
    return { error: 'network' }
  } catch {
    return { error: 'network' }
  }
}

/** Письма отчёта, новые сверху. */
export async function loadVenueEmails(report: string): Promise<VenueEmail[]> {
  try {
    const { data, error } = await getSupabase()
      .from('venue_report_emails')
      .select('id, to_email, status, error, created_at')
      .eq('report_id', report)
      .order('created_at', { ascending: false })
    return error ? [] : (data as VenueEmail[])
  } catch {
    return []
  }
}
