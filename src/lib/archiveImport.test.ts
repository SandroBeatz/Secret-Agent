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

  it('одинаковый текст без однозначного раздела — на ручную проверку', () => {
    const r = matchForm(
      form([
        {
          title: 'Зал',
          questions: [
            { row: 5, category: 'СУ', text: 'Чистота зеркал', answer: { points: [3], note: null } },
          ],
        },
      ]),
      VERSION,
    )
    expect(r.answers).toEqual([])
    expect(r.review[0]).toBe('Строка 5: вопрос с таким текстом встречается несколько раз')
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
    expect(parseVisitTime('2025-12-31', '23:30 - 00:40')).toEqual({
      started: '2025-12-31T23:30:00+06:00',
      ended: '2026-01-01T00:40:00+06:00',
    })
    expect(parseVisitTime('2025-12-20', 'днём')).toEqual({ started: null, ended: null })
    expect(parseGuests('3')).toBe(3)
    expect(parseGuests('много')).toBeNull()
  })

  describe('неоднозначные совпадения', () => {
    const q = (row: number, category: string, text: string, points: number[]) => ({
      row,
      category,
      text,
      answer: { points, note: null },
    })

    it('строка из раздела, которого нет в версии, не забирает вопрос у его раздела', () => {
      // SPEC 4: при одинаковом тексте вопрос сопоставляется по разделу. Порядок разделов в
      // файле не должен это менять.
      const r = matchForm(
        form([
          { title: 'Прочее', questions: [q(5, 'СУ', 'Чистота зеркал', [0])] },
          {
            title: 'Входная группа',
            questions: [q(14, 'СО', 'Запах в помещении', [3]), q(15, 'СУ', 'Чистота зеркал', [3])],
          },
        ]),
        VERSION,
      )
      expect(r.answers).toContainEqual({ question_id: 'q2', option_id: 'o23', note: null })
    })

    it('повтор вопроса в файле при одном таком вопросе в версии — на проверку', () => {
      const r = matchForm(
        form([
          {
            title: 'Входная группа',
            questions: [
              q(14, 'СО', 'Запах в помещении', [3]),
              q(15, 'СО', 'Запах в помещении', [0]),
            ],
          },
        ]),
        VERSION.slice(0, 1),
      )
      expect(r.answers).toEqual([{ question_id: 'q1', option_id: 'o13', note: null }])
      expect(r.review).toEqual(['Строка 15: вопроса нет в версии опросника'])
    })

    it('два варианта с одним баллом — на проверку, вариант не выбирается', () => {
      const version: VersionQuestion[] = [
        {
          id: 'k1',
          text: 'Есть детская комната',
          section: 'Туалетные комнаты',
          category: 'СБ',
          options: [
            { id: 'k10', points: 0 },
            { id: 'k11', points: 0 },
          ],
        },
      ]
      const r = matchForm(
        form([
          { title: 'Туалетные комнаты', questions: [q(90, 'СБ', 'Есть детская комната', [0])] },
        ]),
        version,
      )
      expect(r.answers).toEqual([])
      expect(r.scoreAnswers).toEqual({})
      expect(r.review).toEqual(['Строка 90: в опроснике нет однозначного варианта на 0 балл.'])
    })

    it('штраф: отрицательный балл находит свой вариант', () => {
      const version: VersionQuestion[] = [
        {
          id: 'p1',
          text: 'Меню подали позже 10 минут',
          section: 'Обслуживание',
          category: 'СО',
          options: [
            { id: 'p10', points: 0 },
            { id: 'p11', points: -5 },
          ],
        },
      ]
      const r = matchForm(
        form([
          { title: 'Обслуживание', questions: [q(30, 'СО', 'Меню подали позже 10 минут', [-5])] },
        ]),
        version,
      )
      expect(r.review).toEqual([])
      expect(r.scoreAnswers).toEqual({ p1: { optionId: 'p11' } })
    })

    it('шкала без нуля: 0 в файле — на проверку', () => {
      const version: VersionQuestion[] = [
        {
          id: 'z1',
          text: 'Качество блюд',
          section: 'Обслуживание',
          category: 'СО',
          options: [
            { id: 'z3', points: 3 },
            { id: 'z4', points: 4 },
            { id: 'z5', points: 5 },
          ],
        },
      ]
      const r = matchForm(
        form([{ title: 'Обслуживание', questions: [q(31, 'СО', 'Качество блюд', [0])] }]),
        version,
      )
      expect(r.answers).toEqual([])
      expect(r.review).toEqual(['Строка 31: в опроснике нет однозначного варианта на 0 балл.'])
    })

    it('ничего не выбрано — на проверку', () => {
      const r = matchForm(
        form([{ title: 'Входная группа', questions: [q(14, 'СО', 'Запах в помещении', [])] }]),
        VERSION.slice(0, 1),
      )
      expect(r.answers).toEqual([])
      expect(r.review).toEqual(['Строка 14: выбрано вариантов — 0'])
    })
  })

  it('несуществующая дата не принимается', () => {
    expect(parseDate('31.02.2025')).toBeNull()
    expect(parseDate('29.02.2023')).toBeNull()
    expect(parseDate('32.01.2025')).toBeNull()
    expect(parseDate('29.02.2024')).toBe('2024-02-29')
  })

  it('время визита около полуночи — по Бишкеку, не по поясу устройства', () => {
    expect(parseVisitTime('2025-12-31', '23:10 – 23:55')).toEqual({
      started: '2025-12-31T23:10:00+06:00',
      ended: '2025-12-31T23:55:00+06:00',
    })
    expect(parseVisitTime('2025-12-31', '0:05-1:00').started).toBe('2025-12-31T00:05:00+06:00')
    expect(parseGuests('0')).toBeNull()
    expect(parseGuests('2 человека')).toBe(2)
  })
})
