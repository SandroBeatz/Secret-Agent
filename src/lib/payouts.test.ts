import { describe, expect, it } from 'vitest'
import {
  overLimitOf,
  receivedTotal,
  registerCsv,
  registerTotals,
  visitAmount,
  type HistoryVisit,
  type PayoutRow,
} from './payouts'

const row = (patch: Partial<PayoutRow>): PayoutRow => ({
  id: 'p',
  assignment_id: 'a',
  agent_name: 'Арсен',
  brand_name: 'Нават',
  address: 'Ахунбаева, 129',
  city_name: 'Бишкек',
  visit_at: '2026-02-07T13:10:00Z',
  receipt_amount: 1500,
  check_limit: 2000,
  amount: 1500,
  status: 'pending',
  sent_at: null,
  received_at: null,
  ...patch,
})

describe('реестр выплат', () => {
  it('сверх лимита — разница чека и выплаты, не меньше нуля', () => {
    expect(overLimitOf({ receipt_amount: 2340, amount: 2000 })).toBe(340)
    expect(overLimitOf({ receipt_amount: 1500, amount: 1500 })).toBe(0)
    expect(overLimitOf({ receipt_amount: null, amount: 0 })).toBe(0)
  })

  it('суммы карточек', () => {
    const totals = registerTotals([
      row({ id: '1', amount: 1500 }),
      row({ id: '2', amount: 2000, receipt_amount: 2340, status: 'sent', agent_name: 'Б' }),
      row({ id: '3', amount: 1000, receipt_amount: 1000, status: 'received' }),
      row({ id: '4', amount: 500, receipt_amount: 500, status: 'sent', agent_name: 'Б' }),
    ])
    expect(totals.pending).toEqual({ amount: 1500, count: 1 })
    expect(totals.sent).toEqual({ amount: 3500, unconfirmed: 1 })
    expect(totals.over).toEqual({ amount: 340, count: 1 })
    expect(totals.total).toBe(5000)
  })

  it('CSV для Excel: BOM, «;», кавычки', () => {
    const csv = registerCsv([row({ brand_name: 'Нават; "Центр"' })], ['Агент', 'Локация'], (r) => [
      r.agent_name ?? '',
      r.brand_name,
    ])
    expect(csv.startsWith('﻿Агент;Локация\r\n')).toBe(true)
    expect(csv).toContain('Арсен;"Нават; ""Центр"""\r\n')
  })
})

describe('история агента', () => {
  const visit = (patch: Partial<HistoryVisit>) =>
    ({
      payout_amount: null,
      receipt_amount: 2340,
      check_limit: 2000,
      payout_status: null,
      ...patch,
    }) as HistoryVisit

  it('до принятия — компенсация по лимиту, после — выплата', () => {
    expect(visitAmount(visit({}))).toBe(2000)
    expect(visitAmount(visit({ receipt_amount: 1500 }))).toBe(1500)
    expect(visitAmount(visit({ payout_amount: 1800 }))).toBe(1800)
  })

  it('получено — только подтверждённые', () => {
    expect(
      receivedTotal([
        visit({ payout_amount: 1000, payout_status: 'received' }),
        visit({ payout_amount: 500, payout_status: 'sent' }),
      ]),
    ).toBe(1000)
  })
})
