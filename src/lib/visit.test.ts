import { describe, expect, it } from 'vitest'
import type { FullQuestion, FullSection } from './questionnaires'
import {
  bishkekTime,
  checkVisitForm,
  continueSection,
  lowScore,
  needsNote,
  photoDue,
  photoReminders,
  progress,
  scoreAnswers,
  timeOf,
  visitDay,
  visitTimes,
  type AnswerMap,
} from './visit'

const question = (patch: Partial<FullQuestion> & { id: string }): FullQuestion => ({
  section_id: 's1',
  category_id: 'k1',
  text: patch.id,
  hints: [],
  not_applicable: 'forbidden',
  photo: 'none',
  note_required_below: null,
  show_if_question_id: null,
  show_if_option_ids: null,
  position: 1,
  question_options: [
    { id: `${patch.id}-0`, points: 0, label: 'Нет', position: 1 },
    { id: `${patch.id}-3`, points: 3, label: 'Да', position: 2 },
  ],
  ...patch,
})

const sections: FullSection[] = [
  {
    id: 's1',
    title: 'Вход',
    position: 1,
    questions: [
      question({ id: 'a', note_required_below: 3 }),
      question({ id: 'b', show_if_question_id: 'a', show_if_option_ids: ['a-3'] }),
    ],
  },
  {
    id: 's2',
    title: 'Зал',
    position: 2,
    questions: [
      question({ id: 'c', section_id: 's2', photo: 'required' }),
      question({ id: 'd', section_id: 's2', not_applicable: 'exclude' }),
    ],
  },
]

const answer = (option_id: string | null, extra: Partial<AnswerMap[string]> = {}) => ({
  option_id,
  not_applicable: false,
  note: null,
  ...extra,
})

describe('прогресс визита', () => {
  it('скрытый условный вопрос не считается', () => {
    const p = progress(sections, {})
    expect(p.bySection.get('s1')).toMatchObject({ total: 1, answered: 0, unanswered: ['a'] })
    expect(p.total).toBe(3)
  })

  it('условный вопрос появляется после нужного ответа', () => {
    const p = progress(sections, { a: answer('a-3') })
    expect(p.bySection.get('s1')).toMatchObject({ total: 2, answered: 1, unanswered: ['b'] })
    expect(p.total).toBe(4)
    expect(p.answered).toBe(1)
  })

  it('«Неприменимо» — это ответ, а одно примечание — нет', () => {
    const p = progress(sections, {
      c: answer(null, { note: 'Темно' }),
      d: answer(null, { not_applicable: true }),
    })
    expect(p.bySection.get('s2')).toMatchObject({ answered: 1, unanswered: ['c'] })
  })

  it('низкий балл без примечания попадает в пропуски', () => {
    expect(progress(sections, { a: answer('a-0') }).bySection.get('s1')!.notes).toEqual(['a'])
    expect(
      progress(sections, { a: answer('a-0', { note: 'Не встретили' }) }).bySection.get('s1')!.notes,
    ).toEqual([])
  })

  it('фото в пропуски не попадает: опросник только напоминает о нём', () => {
    expect(progress(sections, {}).bySection.get('s2')).not.toHaveProperty('photos')
  })

  it('балл раздела считает только видимые вопросы', () => {
    const { result } = progress(sections, { a: answer('a-3'), b: answer('b-3') })
    expect(result.bySection.s1).toMatchObject({ points: 6, max: 6 })
  })
})

describe('примечание к низкому баллу', () => {
  const q = question({ id: 'a', note_required_below: 3 })
  it('нужно, если балл ниже порога и примечания нет', () => {
    expect(needsNote(q, answer('a-0'))).toBe(true)
    expect(needsNote(q, answer('a-0', { note: '   ' }))).toBe(true)
  })
  it('не нужно при балле на пороге, без ответа и без порога', () => {
    expect(needsNote(q, answer('a-3'))).toBe(false)
    expect(needsNote(q, undefined)).toBe(false)
    expect(needsNote(question({ id: 'a' }), answer('a-0'))).toBe(false)
  })
})

describe('пометка «нужно фото»', () => {
  const low = question({
    id: 'l',
    photo: 'low_score',
    question_options: [
      { id: 'l-0', points: 0, label: 'Нет', position: 1 },
      { id: 'l-2', points: 2, label: 'Частично', position: 2 },
      { id: 'l-3', points: 3, label: 'Да', position: 3 },
    ],
  })

  it('низкий балл — любой вариант ниже максимального', () => {
    expect(lowScore(low, answer('l-0'))).toBe(true)
    expect(lowScore(low, answer('l-2'))).toBe(true)
    expect(lowScore(low, answer('l-3'))).toBe(false)
  })

  it('«Неприменимо», пустой ответ и чужой вариант низким баллом не считаются', () => {
    expect(lowScore(low, answer(null, { not_applicable: true }))).toBe(false)
    expect(lowScore(low, undefined)).toBe(false)
    expect(lowScore(low, answer('нет такого'))).toBe(false)
  })

  it('штраф ниже нуля — низкий балл', () => {
    const penalty = question({
      id: 'p',
      photo: 'low_score',
      question_options: [
        { id: 'p-0', points: 0, label: 'Нет', position: 1 },
        { id: 'p-5', points: -5, label: 'Да, штраф', position: 2 },
      ],
    })
    expect(photoDue(penalty, answer('p-5'))).toBe(true)
    expect(photoDue(penalty, answer('p-0'))).toBe(false)
  })

  it('«При низком балле» — только когда балл уже низкий, «Всегда» — всегда, «Никогда» — нет', () => {
    expect(photoDue(low, undefined)).toBe(false)
    expect(photoDue(low, answer('l-3'))).toBe(false)
    expect(photoDue(low, answer('l-2'))).toBe(true)
    expect(photoDue(question({ id: 'r', photo: 'required' }), undefined)).toBe(true)
    expect(photoDue(question({ id: 'n', photo: 'none' }), answer('n-0'))).toBe(false)
  })

  it('напоминание: видимые вопросы, которым нужно фото', () => {
    const [entry, hall] = sections as [FullSection, FullSection]
    const [first, child] = entry.questions as [FullQuestion, FullQuestion]
    const list: FullSection[] = [{ ...entry, questions: [...entry.questions, low] }, hall]
    expect(photoReminders(list, {}).map((q) => q.id)).toEqual(['c'])
    expect(photoReminders(list, { l: answer('l-0') }).map((q) => q.id)).toEqual(['l', 'c'])
    // Скрытый условием вопрос не напоминает о фото.
    const hidden: FullSection[] = [
      { ...entry, questions: [first, { ...child, photo: 'required' }] },
    ]
    expect(photoReminders(hidden, { a: answer('a-0') })).toEqual([])
    expect(photoReminders(hidden, { a: answer('a-3') }).map((q) => q.id)).toEqual(['b'])
  })
})

describe('продолжить с раздела', () => {
  it('запомненный раздел, если в нём есть что заполнить', () => {
    const p = progress(sections, {})
    expect(continueSection(sections, p.bySection, 's2')?.id).toBe('s2')
  })
  it('иначе первый незаполненный', () => {
    const p = progress(sections, { a: answer('a-0', { note: 'x' }) })
    expect(continueSection(sections, p.bySection, 's1')?.id).toBe('s2')
    expect(continueSection(sections, p.bySection, 'нет такого')?.id).toBe('s2')
  })
  it('всё заполнено — продолжать нечего', () => {
    const all = {
      a: answer('a-0', { note: 'x' }),
      c: answer('c-3'),
      d: answer(null, { not_applicable: true }),
    }
    const p = progress(sections, all)
    expect(continueSection(sections, p.bySection, null)).toBeNull()
  })

  it('вопрос «Всегда фото» без снимка раздел открытым не держит', () => {
    const all = {
      a: answer('a-0', { note: 'x' }),
      c: answer('c-3'),
      d: answer(null, { not_applicable: true }),
    }
    const p = progress(sections, all)
    expect(continueSection(sections, p.bySection, null)).toBeNull()
  })
})

describe('время визита', () => {
  it('время по Бишкеку превращается в момент и обратно', () => {
    const value = bishkekTime('2026-12-23', '13:05')
    expect(value).toBe('2026-12-23T07:05:00.000Z')
    expect(timeOf(value)).toBe('13:05')
    expect(timeOf('2026-12-23T18:30:00Z')).toBe('00:30')
    expect(timeOf(null)).toBe('')
    expect(bishkekTime('2026-12-23', '1:05')).toBeNull()
  })
  it('уход раньше прихода — ошибка, пустое время — нет', () => {
    const form = { waiterName: '', guests: null }
    expect(checkVisitForm({ ...form, startedAt: '13:05', endedAt: '12:00' })).toBe('time_order')
    expect(checkVisitForm({ ...form, startedAt: '13:05', endedAt: '13:05' })).toBeNull()
    expect(checkVisitForm({ ...form, startedAt: '', endedAt: '12:00' })).toBeNull()
  })
})

it('ответы для расчёта: вариант, «Неприменимо», а примечание без ответа пропускается', () => {
  expect(
    scoreAnswers({
      a: answer('a-3'),
      b: answer(null, { not_applicable: true }),
      c: answer(null, { note: 'x' }),
    }),
  ).toEqual({ a: { optionId: 'a-3' }, b: { notApplicable: true } })
})

// ─── Проверка тестировщика (#20, решения #74) ─────────────────────────────────

describe('прогресс: только видимые вопросы (#74, п. 9)', () => {
  // Цепочка условий: e показывается при «Да» в a, f — при «Да» в e. Обязательное фото и порог
  // примечания у скрытых вопросов не должны попадать в пропуски.
  const chain: FullSection[] = [
    {
      id: 's1',
      title: 'Вход',
      position: 1,
      questions: [
        question({ id: 'a' }),
        question({
          id: 'e',
          show_if_question_id: 'a',
          show_if_option_ids: ['a-3'],
          photo: 'required',
          note_required_below: 3,
        }),
      ],
    },
    {
      id: 's2',
      title: 'Детская комната',
      position: 2,
      questions: [
        question({
          id: 'f',
          section_id: 's2',
          show_if_question_id: 'e',
          show_if_option_ids: ['e-3'],
        }),
      ],
    },
  ]

  it('ответ скрытого вопроса не входит ни в «X из N», ни в балл', () => {
    // Агент ответил на e и f, потом передумал в a: оба вопроса снова скрыты.
    const p = progress(chain, { a: answer('a-0'), e: answer('e-0'), f: answer('f-3') })
    expect(p.total).toBe(1)
    expect(p.answered).toBe(1)
    expect(p.bySection.get('s1')).toMatchObject({ total: 1, unanswered: [], notes: [] })
    expect(p.bySection.get('s2')).toMatchObject({ total: 0, answered: 0, unanswered: [] })
    expect(p.result.total).toMatchObject({ points: 0, max: 3 })
    expect(p.result.bySection.s2?.max ?? 0).toBe(0)
  })

  it('раздел из одних скрытых вопросов не считается незаполненным', () => {
    const p = progress(chain, { a: answer('a-3'), e: answer('e-0', { note: 'x' }) })
    expect(continueSection(chain, p.bySection, 's2')).toBeNull()
  })

  it('цепочка раскрывается по шагам', () => {
    const p = progress(chain, { a: answer('a-3'), e: answer('e-3') })
    expect(p.total).toBe(3)
    expect(p.bySection.get('s2')).toMatchObject({ total: 1, unanswered: ['f'] })
    expect(photoReminders(chain, { a: answer('a-3'), e: answer('e-3') }).map((q) => q.id)).toEqual([
      'e',
    ])
  })

  it('«Неприменимо» там, где оно запрещено, ответом не считается', () => {
    const p = progress(sections, { a: answer(null, { not_applicable: true, note: 'x' }) })
    expect(p.bySection.get('s1')).toMatchObject({ answered: 0, unanswered: ['a'] })
  })

  it('«Неприменимо» в режиме «максимум» и «исключить» — оба ответ, баллы по разделу 4', () => {
    const na: FullSection[] = [
      {
        id: 's1',
        title: 'Зал',
        position: 1,
        questions: [
          question({ id: 'm', not_applicable: 'max' }),
          question({ id: 'x', not_applicable: 'exclude' }),
          question({ id: 'y' }),
        ],
      },
    ]
    const p = progress(na, {
      m: answer(null, { not_applicable: true }),
      x: answer(null, { not_applicable: true }),
      y: answer('y-0', { note: 'x' }),
    })
    expect(p.answered).toBe(3)
    expect(p.result.bySection.s1).toMatchObject({ points: 3, max: 6 })
  })

  it('штраф ниже порога требует примечание, «Неприменимо» — нет', () => {
    const penalty = question({
      id: 'p',
      note_required_below: 0,
      not_applicable: 'exclude',
      question_options: [
        { id: 'p-0', points: 0, label: 'Нет', position: 1 },
        { id: 'p-5', points: -5, label: 'Да, штраф', position: 2 },
      ],
    })
    expect(needsNote(penalty, answer('p-5'))).toBe(true)
    expect(needsNote(penalty, answer('p-0'))).toBe(false)
    expect(needsNote(penalty, answer(null, { not_applicable: true }))).toBe(false)
    // Чужой вариант (например, после смены версии) не требует примечания и не роняет расчёт.
    expect(needsNote(penalty, answer('нет такого'))).toBe(false)
  })

  it('незаполненное примечание держит раздел открытым для «Продолжить»', () => {
    const p = progress(sections, {
      a: answer('a-0'),
      c: answer('c-3'),
      d: answer(null, { not_applicable: true }),
    })
    expect(p.bySection.get('s1')).toMatchObject({ unanswered: [], notes: ['a'] })
    expect(continueSection(sections, p.bySection, 's2')?.id).toBe('s1')
    expect(continueSection(sections, p.bySection, null)?.id).toBe('s1')
  })
})

describe('время визита по Бишкеку при другом поясе устройства', () => {
  const zones = ['America/Los_Angeles', 'Pacific/Kiritimati', 'UTC', 'Asia/Bishkek']
  const tz = process.env.TZ

  it.each(zones)('пояс устройства %s', (zone) => {
    process.env.TZ = zone
    try {
      // Полночь по Бишкеку — 18:00 UTC предыдущего дня.
      expect(bishkekTime('2026-12-24', '00:00')).toBe('2026-12-23T18:00:00.000Z')
      expect(timeOf('2026-12-23T18:00:00Z')).toBe('00:00')
      expect(timeOf('2026-12-23T17:59:59Z')).toBe('23:59')
      // Конец месяца, февраль, високосный год.
      expect(bishkekTime('2027-03-01', '00:30')).toBe('2027-02-28T18:30:00.000Z')
      expect(bishkekTime('2028-02-29', '05:59')).toBe('2028-02-28T23:59:00.000Z')
      expect(bishkekTime('2027-01-01', '23:59')).toBe('2027-01-01T17:59:00.000Z')
      expect(timeOf(bishkekTime('2026-12-16', '07:05'))).toBe('07:05')
    } finally {
      process.env.TZ = tz
    }
  })

  it('время не в формате ЧЧ:ММ не принимается', () => {
    for (const bad of ['', '13:5', '13-05', '13:05:00', ' 13:05'])
      expect(bishkekTime('2026-12-23', bad)).toBeNull()
  })

  it('пустые поля времени не мешают, приход и уход в одну минуту допустимы', () => {
    const form = { waiterName: '', guests: null }
    expect(checkVisitForm({ ...form, startedAt: '', endedAt: '' })).toBeNull()
    expect(checkVisitForm({ ...form, startedAt: '13:05', endedAt: '' })).toBeNull()
    expect(checkVisitForm({ ...form, startedAt: '09:59', endedAt: '10:00' })).toBeNull()
    expect(checkVisitForm({ ...form, startedAt: '10:00', endedAt: '09:59' })).toBe('time_order')
  })
})

describe('визит через полночь и запись после полуночи', () => {
  it('уход после полуночи — следующий день, а не ошибка', () => {
    const form = { waiterName: '', guests: null }
    expect(checkVisitForm({ ...form, startedAt: '23:30', endedAt: '00:40' })).toBeNull()
    expect(visitTimes('2026-12-22', '23:30', '00:40')).toEqual({
      started: '2026-12-22T17:30:00.000Z',
      ended: '2026-12-22T18:40:00.000Z',
    })
  })
  it('новый отчёт после полуночи с вечерним временем прихода — вчерашний день', () => {
    const now = new Date('2026-12-22T18:20:00Z') // 23 декабря, 00:20 по Бишкеку
    expect(visitDay('21:00', null, now)).toBe('2026-12-22')
    expect(visitDay('00:10', null, now)).toBe('2026-12-23')
    expect(visitDay('', null, now)).toBe('2026-12-23')
    // Приход чуть позже часов (заполняют заранее) — всё равно сегодня.
    expect(visitDay('13:05', null, new Date('2026-12-23T07:00:00Z'))).toBe('2026-12-23')
    expect(visitDay('15:30', null, new Date('2026-12-23T07:00:00Z'))).toBe('2026-12-23')
  })
  it('у начатого отчёта день не меняется', () => {
    expect(visitDay('21:00', '2026-12-20T07:00:00Z', new Date('2026-12-22T18:20:00Z'))).toBe(
      '2026-12-20',
    )
  })
})
