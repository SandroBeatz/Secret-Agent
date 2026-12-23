import { describe, expect, it } from 'vitest'
import {
  matchForm,
  normalize,
  parseDate,
  parseGuests,
  parseVisitTime,
  type Form,
  type VersionQuestion,
} from './archiveImport'

const VERSION: VersionQuestion[] = [
  {
    id: 'q1',
    text: 'Запах в помещении',
    section: 'Входная группа',
    category: 'СО',
    options: [
      { id: 'o10', points: 0 },
      { id: 'o13', points: 3 },
    ],
  },
  {
    id: 'q2',
    text: 'Чистота зеркал',
    section: 'Входная группа',
    category: 'СУ',
    options: [
      { id: 'o20', points: 0 },
      { id: 'o23', points: 3 },
    ],
  },
  {
    id: 'q3',
    text: 'Чистота зеркал',
    section: 'Туалетные комнаты',
    category: 'СУ',
    options: [
      { id: 'o30', points: 0 },
      { id: 'o33', points: 3 },
    ],
  },
]

const form = (sections: Form['sections']): Form => ({
  header: {},
  sections,
  totals: { file_total: null },
})

describe('архивные отчёты из Excel', () => {
  it('текст сравнивается без регистра, ё и знаков', () => {
    expect(normalize('  Чистота  зеркал (если есть)! ')).toBe('чистота зеркал если есть')
    expect(normalize('Ещё')).toBe(normalize('еще'))
  })

  it('одинаковый текст в разных разделах сопоставляется по разделу', () => {
    const r = matchForm(
      form([
        {
          title: 'Туалетные комнаты',
          questions: [
            {
              row: 80,
              category: 'СУ',
              text: 'чистота зеркал',
              answer: { points: [0], note: null },
            },
          ],
        },
        {
          title: 'Входная группа',
          questions: [
            {
              row: 14,
              category: 'СО',
              text: 'Запах в помещении',
              answer: { points: [3], note: 'ok' },
            },
            {
              row: 15,
              category: 'СУ',
              text: 'Чистота зеркал',
              answer: { points: [3], note: null },
            },
          ],
        },
      ]),
      VERSION,
    )
    expect(r.review).toEqual([])
    expect(r.answers).toEqual([
      { question_id: 'q3', option_id: 'o30', note: null },
      { question_id: 'q1', option_id: 'o13', note: 'ok' },
      { question_id: 'q2', option_id: 'o23', note: null },
    ])
    expect(r.scoreAnswers.q1).toEqual({ optionId: 'o13' })
  })

  it('непонятное — в список ручной проверки', () => {
    const r = matchForm(
      form([
        {
          title: 'Входная группа',
          questions: [
            {
              row: 14,
              category: 'СБ',
              text: 'Запах в помещении',
              answer: { points: [3, 0], note: null },
            },
            {
              row: 15,
              category: 'СУ',
              text: 'Чистота зеркал',
              answer: { points: [2], note: null },
            },
            {
              row: 16,
              category: 'СУ',
              text: 'Вопрос из старой анкеты',
              answer: { points: [1], note: null },
            },
          ],
        },
      ]),
      VERSION,
    )
    expect(r.answers).toEqual([])
    expect(r.review).toEqual([
      'Строка 14: категория СБ, в опроснике СО',
      'Строка 14: выбрано вариантов — 2',
      'Строка 15: в опроснике нет однозначного варианта на 2 балл.',
      'Строка 16: вопроса нет в версии опросника',
      'В анкете нет вопроса «Чистота зеркал»',
    ])
  })

  it('шапка: дата, время визита по Бишкеку, гости', () => {
    expect(parseDate('21.12.2025')).toBe('2025-12-21')
    expect(parseDate('20.12.25')).toBe('2025-12-20')
    expect(parseDate('1.2.2026')).toBe('2026-02-01')
    expect(parseDate('вчера')).toBeNull()
    expect(parseDate(undefined)).toBeNull()
    expect(parseVisitTime('2025-12-20', '8:45 - 10:00')).toEqual({
      started: '2025-12-20T08:45:00+06:00',
      ended: '2025-12-20T10:00:00+06:00',
    })
    expect(parseVisitTime('2025-12-20', 'днём')).toEqual({ started: null, ended: null })
    expect(parseGuests('3')).toBe(3)
    expect(parseGuests('много')).toBeNull()
  })
})
