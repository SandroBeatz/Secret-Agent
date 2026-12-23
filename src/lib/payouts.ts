import { assignmentError } from './assignments'
import type { AssignmentStatus } from './assignments'
import { getSupabase } from './supabase'

// Реестр выплат и история агента (#26). Система ведёт учёт, деньги переводят вручную.
// Права проверяет база: payouts_register и отметки «Отправлено» — только у админа,
// «Получил» — только агент и только свои.

export type PayoutStatus = 'pending' | 'sent' | 'received'

export interface PayoutRow {
  id: string
  assignment_id: string
  agent_id: string
  agent_name: string | null
  brand_name: string
  address: string
  city_name: string
  visit_at: string | null
  receipt_amount: number | null
  check_limit: number
  amount: number
  status: PayoutStatus
  sent_at: string | null
  received_at: string | null
}

export interface HistoryVisit {
  id: string
  status: AssignmentStatus
  brand_name: string
  address: string
  period_starts_on: string
  period_ends_on: string
  submitted_at: string | null
  score_points: number | null
  score_max: number | null
  receipt_amount: number | null
  check_limit: number
  payout_id: string | null
  payout_amount: number | null
  payout_status: PayoutStatus | null
  sent_at: string | null
  received_at: string | null
}

export type PayoutsError = 'forbidden' | 'network' | 'server'
type Result<T> = { data: T; error: null } | { data: null; error: PayoutsError }

function payoutsError(error: { code?: string; message?: string }): PayoutsError {
  const kind = assignmentError(error)
  return kind === 'forbidden' || kind === 'network' ? kind : 'server'
}

export interface PayoutPeriod {
  id: string
  starts_on: string
  ends_on: string
  /** Сколько выплат периода ещё не отправлено. */
  pending: number
}

export async function loadPayoutPeriods(): Promise<Result<PayoutPeriod[]>> {
  const { data, error } = await getSupabase().rpc('payout_periods')
  if (error) return { data: null, error: payoutsError(error) }
  return { data: (data ?? []) as PayoutPeriod[], error: null }
}

/** Что открыть первым: самый старый период с неотправленными выплатами, иначе самый новый. */
export function defaultPeriod(periods: readonly PayoutPeriod[]): PayoutPeriod | undefined {
  return periods.filter((p) => p.pending > 0).at(-1) ?? periods[0]
}

export async function loadRegister(period: string): Promise<Result<PayoutRow[]>> {
  const { data, error } = await getSupabase().rpc('payouts_register', { period })
  if (error) return { data: null, error: payoutsError(error) }
  return { data: (data ?? []) as PayoutRow[], error: null }
}

export async function loadHistory(): Promise<Result<HistoryVisit[]>> {
  const { data, error } = await getSupabase().rpc('agent_history')
  if (error) return { data: null, error: payoutsError(error) }
  return { data: (data ?? []) as HistoryVisit[], error: null }
}

/** Отметить выплаты: отправлены, отмена отметки, получено. Возвращает, сколько изменилось. */
export async function markPayouts(
  ids: string[],
  action: 'send' | 'unsend' | 'receive',
): Promise<Result<number>> {
  const { data, error } = await getSupabase().rpc('mark_payouts', { payouts: ids, action })
  if (error) return { data: null, error: payoutsError(error) }
  return { data: data ?? 0, error: null }
}

/** Сверх лимита: часть чека, которую агент оплатил сам. */
export const overLimitOf = (row: Pick<PayoutRow, 'receipt_amount' | 'amount'>) =>
  Math.max(0, (row.receipt_amount ?? 0) - row.amount)

/** Суммы для карточек реестра. */
export function registerTotals(rows: readonly PayoutRow[]) {
  const sum = (list: readonly PayoutRow[]) => list.reduce((s, r) => s + r.amount, 0)
  const pending = rows.filter((r) => r.status === 'pending')
  const sent = rows.filter((r) => r.status === 'sent')
  const over = rows.filter((r) => overLimitOf(r) > 0)
  return {
    pending: { amount: sum(pending), count: pending.length },
    // «Отправлено» — всё, что ушло агентам, включая подтверждённое.
    sent: {
      amount: sum(rows.filter((r) => r.status !== 'pending')),
      unconfirmed: new Set(sent.map((r) => r.agent_id)).size,
    },
    over: { amount: over.reduce((s, r) => s + overLimitOf(r), 0), count: over.length },
    receipts: rows.reduce((s, r) => s + (r.receipt_amount ?? 0), 0),
    total: sum(rows),
  }
}

/** Сумма визита: выплата, а до принятия — сколько компенсируют (меньшее из чека и лимита). */
export const visitAmount = (
  v: Pick<HistoryVisit, 'payout_amount' | 'receipt_amount' | 'check_limit'>,
) => v.payout_amount ?? Math.min(v.receipt_amount ?? 0, v.check_limit)

/** Получено агентом: сумма подтверждённых выплат (карточка в истории). */
export const receivedTotal = (visits: readonly HistoryVisit[]) =>
  visits.reduce((s, v) => s + (v.payout_status === 'received' ? (v.payout_amount ?? 0) : 0), 0)

/** Реестр в CSV для Excel: «;» и BOM, чтобы кириллица и колонки открывались без настройки. */
export function registerCsv(
  rows: readonly PayoutRow[],
  head: readonly string[],
  cell: (row: PayoutRow) => readonly (string | number)[],
): string {
  const quote = (v: string | number) => {
    // Текст, начинающийся с = + - @, Excel принял бы за формулу: ставим апостроф.
    const text = typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : String(v)
    return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = [head, ...rows.map(cell)].map((line) => line.map(quote).join(';'))
  return `\ufeff${lines.join('\r\n')}\r\n`
}
