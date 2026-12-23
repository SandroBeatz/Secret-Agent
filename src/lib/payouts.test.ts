import { describe, expect, it } from 'vitest'
import {
  defaultPeriod,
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
  agent_id: 'ag',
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
      row({ id: '2', amount: 2000, receipt_amount: 2340, status: 'sent', agent_id: 'b' }),
      row({ id: '3', amount: 1000, receipt_amount: 1000, status: 'received' }),
      row({ id: '4', amount: 500, receipt_amount: 500, status: 'sent', agent_id: 'b' }),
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

describe('период реестра по умолчанию', () => {
  const p = (id: string, pending: number) => ({ id, starts_on: '', ends_on: '', pending })

  it('самый старый с неотправленными, иначе самый новый', () => {
    expect(defaultPeriod([p('new', 0), p('mid', 2), p('old', 1)])?.id).toBe('old')
    expect(defaultPeriod([p('new', 0), p('old', 0)])?.id).toBe('new')
    expect(defaultPeriod([])).toBeUndefined()
  })
})

describe('суммы на краях (раздел 7: к компенсации min(чек, лимит))', () => {
  it('сверх лимита при лимите 0 — весь чек, при чеке 0 — ноль', () => {
    expect(overLimitOf({ receipt_amount: 500, amount: 0 })).toBe(500)
    expect(overLimitOf({ receipt_amount: 0, amount: 0 })).toBe(0)
    expect(overLimitOf({ receipt_amount: 2001, amount: 2000 })).toBe(1)
    expect(overLimitOf({ receipt_amount: 2000, amount: 2000 })).toBe(0)
  })

  it('пустой реестр — нули', () => {
    expect(registerTotals([])).toEqual({
      pending: { amount: 0, count: 0 },
      sent: { amount: 0, unconfirmed: 0 },
      over: { amount: 0, count: 0 },
      receipts: 0,
      total: 0,
    })
  })

  it('лимит 0 и чек без суммы', () => {
    const totals = registerTotals([
      row({ id: '1', amount: 0, receipt_amount: 500, check_limit: 0 }),
      row({ id: '2', amount: 0, receipt_amount: null }),
      row({ id: '3', amount: 1999, receipt_amount: 1999 }),
    ])
    expect(totals.pending).toEqual({ amount: 1999, count: 3 })
    expect(totals.over).toEqual({ amount: 500, count: 1 })
    expect(totals.receipts).toBe(2499)
    expect(totals.total).toBe(1999)
  })

  it('не подтвердили — разные агенты по id, даже с одинаковым именем; полученное не считается', () => {
    const totals = registerTotals([
      row({ id: '1', status: 'sent', agent_id: 'a1', agent_name: 'Тезка' }),
      row({ id: '2', status: 'sent', agent_id: 'a2', agent_name: 'Тезка' }),
      row({ id: '3', status: 'sent', agent_id: 'a2', agent_name: 'Тезка' }),
      row({ id: '4', status: 'received', agent_id: 'a3' }),
    ])
    expect(totals.sent).toEqual({ amount: 6000, unconfirmed: 2 })
    expect(totals.pending).toEqual({ amount: 0, count: 0 })
  })
})

describe('CSV на краях', () => {
  const cells = (r: PayoutRow) => [r.agent_name ?? '', r.address, r.receipt_amount ?? '', r.amount]

  it('переносы строк и одиночные кавычки берутся в кавычки', () => {
    const csv = registerCsv(
      [
        row({
          agent_name: 'Имя\nФамилия',
          address: 'Ахунбаева, "129"',
          receipt_amount: null,
          amount: 0,
        }),
      ],
      ['Агент', 'Адрес', 'Чек', 'К выплате'],
      cells,
    )
    expect(csv).toBe('﻿Агент;Адрес;Чек;К выплате\r\n"Имя\nФамилия";"Ахунбаева, ""129""";;0\r\n')
  })

  it('возврат каретки тоже в кавычках, запятая — нет', () => {
    const csv = registerCsv(
      [row({ agent_name: 'А\rБ', address: 'Ахунбаева, 129' })],
      ['a', 'b', 'c', 'd'],
      cells,
    )
    expect(csv.split('\r\n')[1]).toBe('"А\rБ";Ахунбаева, 129;1500;1500')
  })

  it('без строк — только заголовок', () => {
    expect(registerCsv([], ['Агент', 'К выплате'], () => [])).toBe('﻿Агент;К выплате\r\n')
  })
})

describe('сумма визита в истории на краях', () => {
  const visit = (patch: Partial<HistoryVisit>) =>
    ({
      payout_amount: null,
      receipt_amount: 0,
      check_limit: 2000,
      payout_status: null,
      ...patch,
    }) as HistoryVisit

  it('лимит 2 000: чек 1 999, 2 000, 2 001, 0 и без суммы', () => {
    expect(visitAmount(visit({ receipt_amount: 1999 }))).toBe(1999)
    expect(visitAmount(visit({ receipt_amount: 2000 }))).toBe(2000)
    expect(visitAmount(visit({ receipt_amount: 2001 }))).toBe(2000)
    expect(visitAmount(visit({ receipt_amount: 0 }))).toBe(0)
    expect(visitAmount(visit({ receipt_amount: null }))).toBe(0)
  })

  it('лимит 0 и другой лимит локации', () => {
    expect(visitAmount(visit({ receipt_amount: 700, check_limit: 0 }))).toBe(0)
    expect(visitAmount(visit({ receipt_amount: 2600, check_limit: 2500 }))).toBe(2500)
  })

  it('выплата 0 не подменяется расчётом по чеку', () => {
    expect(visitAmount(visit({ payout_amount: 0, receipt_amount: 2340 }))).toBe(0)
  })

  it('получено: пусто — 0, выплата без суммы не ломает итог', () => {
    expect(receivedTotal([])).toBe(0)
    expect(
      receivedTotal([
        visit({ payout_amount: null, payout_status: 'received' }),
        visit({ payout_amount: 0, payout_status: 'received' }),
        visit({ payout_amount: 2000, payout_status: 'received' }),
        visit({ payout_amount: 900, payout_status: 'pending' }),
      ]),
    ).toBe(2000)
  })
})

describe('CSV без формул', () => {
  it('текст с = + - @ в начале не станет формулой, числа не трогаем', () => {
    const csv = registerCsv([], ['=1+1', '+7', '-x', '@a', 'ok'], () => [])
    expect(csv).toContain("'=1+1;'+7;'-x;'@a;ok")
    expect(registerCsv([{} as never], ['a'], () => [-5])).toContain('\r\n-5\r\n')
  })
})
