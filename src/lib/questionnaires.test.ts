import { describe, expect, it } from 'vitest'
import {
  effectiveFrom,
  nextPeriodStart,
  questionnaireError,
  toScoreQuestion,
  type Version,
} from './questionnaires'
import { isQuestionVisible, scoreReport, versionMaximums } from './scoring'

// Даты в Бишкеке (UTC+6): полночь 16 февраля по Бишкеку = 15 февраля 18:00 UTC.
describe('nextPeriodStart: начало следующего полумесяца по Бишкеку', () => {
  it.each([
    ['2027-02-03T10:00:00Z', '2027-02-15T18:00:00.000Z'],
    // 15 февраля 20:00 UTC — это уже 16 февраля в Бишкеке: следующий период с 1 марта.
    ['2027-02-15T20:00:00Z', '2027-02-28T18:00:00.000Z'],
    ['2027-02-15T17:59:00Z', '2027-02-15T18:00:00.000Z'],
    ['2027-12-20T05:00:00Z', '2027-12-31T18:00:00.000Z'],
    // 31 декабря 19:00 UTC — 1 января в Бишкеке.
    ['2027-12-31T19:00:00Z', '2028-01-15T18:00:00.000Z'],
    // 15-е 23:59:59.999 по Бишкеку — ещё первая половина: новая версия с 16-го.
    ['2027-03-15T17:59:59.999Z', '2027-03-15T18:00:00.000Z'],
    // Ровно полночь 16-го по Бишкеку — уже вторая половина: с 1-го следующего месяца.
    ['2027-03-15T18:00:00.000Z', '2027-03-31T18:00:00.000Z'],
    // Ровно полночь 1-го по Бишкеку (последний день прошлого месяца по UTC) — с 16-го.
    ['2027-02-28T18:00:00Z', '2027-03-15T18:00:00.000Z'],
    // 31 января 23:59 по Бишкеку — с 1 февраля.
    ['2027-01-31T17:59:00Z', '2027-01-31T18:00:00.000Z'],
    // Високосный февраль: 29-е — вторая половина, с 1 марта.
    ['2028-02-29T06:00:00Z', '2028-02-29T18:00:00.000Z'],
    // 31 декабря 23:59 по Бишкеку — с 1 января следующего года.
    ['2027-12-31T17:59:00Z', '2027-12-31T18:00:00.000Z'],
    // Строка со смещением Бишкека и смещением другого пояса.
    ['2027-03-16T00:00:00+06:00', '2027-03-31T18:00:00.000Z'],
    ['2027-03-15T13:00:00-05:00', '2027-03-31T18:00:00.000Z'],
  ])('%s → %s', (published, start) => {
    expect(nextPeriodStart(published).toISOString()).toBe(start)
  })

  it('принимает Date так же, как строку', () => {
    expect(nextPeriodStart(new Date('2027-03-15T17:59:59.999Z')).toISOString()).toBe(
      '2027-03-15T18:00:00.000Z',
    )
  })

  it('результат — всегда полночь по Бишкеку 1-го или 16-го', () => {
    for (let hour = 0; hour < 24 * 400; hour += 7) {
      const moment = new Date(Date.UTC(2027, 0, 1) + hour * 3_600_000)
      const start = nextPeriodStart(moment)
      expect(start.getTime()).toBeGreaterThan(moment.getTime())
      const local = new Date(start.getTime() + 6 * 3_600_000)
      expect(local.getUTCHours()).toBe(0)
      expect([1, 16]).toContain(local.getUTCDate())
      // Следующее начало не дальше полумесяца (16 дней с запасом).
      expect(start.getTime() - moment.getTime()).toBeLessThanOrEqual(16 * 86_400_000)
    }
  })
})

describe('effectiveFrom', () => {
  const version: Version = {
    id: 'v',
    questionnaire_id: 'q',
    number: 2,
    status: 'published',
    published_at: '2027-02-03T10:00:00Z',
  }

  it('первая опубликованная версия действует сразу', () => {
    expect(effectiveFrom(version, true)?.toISOString()).toBe('2027-02-03T10:00:00.000Z')
  })

  it('следующие — со следующего периода', () => {
    expect(effectiveFrom(version, false)?.toISOString()).toBe('2027-02-15T18:00:00.000Z')
  })

  it('черновик ещё не действует', () => {
    expect(effectiveFrom({ ...version, status: 'draft', published_at: null }, false)).toBeNull()
  })
})

describe('questionnaireError', () => {
  it.each([
    [{ code: '23514', hint: 'name_required' }, 'name_required'],
    [{ code: '23514' }, 'server'],
    // Конструктор (#14): черновик уже опубликован; проверка публикации в базе не прошла.
    [{ code: '23514', hint: 'published' }, 'published'],
    [{ code: '23514', hint: 'condition_cycle' }, 'invalid'],
    [{ code: '23514', hint: 'condition_broken' }, 'invalid'],
    [{ code: '23514', hint: 'no_questions' }, 'invalid'],
    [{ code: '42501', hint: 'published' }, 'forbidden'],
    [{ code: '42501' }, 'forbidden'],
    [{ code: 'P0002' }, 'not_found'],
    [{ code: '22P02' }, 'not_found'],
    [{ message: 'TypeError: Failed to fetch' }, 'network'],
    [{ code: '500' }, 'server'],
  ])('%o → %s', (error, expected) => {
    expect(questionnaireError(error)).toBe(expected)
  })
})

describe('toScoreQuestion: условие из базы', () => {
  type Row = Parameters<typeof toScoreQuestion>[0]
  const row = (patch: Partial<Row> = {}): Row => ({
    id: 'q2',
    section_id: 's1',
    category_id: 'k1',
    not_applicable: 'forbidden',
    show_if_question_id: null,
    show_if_option_ids: null,
    question_options: [{ id: 'o3', points: 5 }],
    ...patch,
  })
  const target = toScoreQuestion(
    row({
      id: 'q1',
      question_options: [
        { id: 'o1', points: 3 },
        { id: 'o2', points: 0 },
      ],
    }),
  )

  it('без условия — вопрос всегда виден', () => {
    expect(toScoreQuestion(row()).showIf).toBeUndefined()
  })

  it('обычное условие переносится как есть', () => {
    const q = toScoreQuestion(row({ show_if_question_id: 'q1', show_if_option_ids: ['o1'] }))
    expect(q.showIf).toEqual({ questionId: 'q1', optionIds: ['o1'] })
    expect(isQuestionVisible([target, q], { q1: { optionId: 'o1' } }, 'q2')).toBe(true)
  })

  // Раздел 4: «Если … условие ссылается на несуществующий вопрос, условный вопрос скрыт».
  it('сломанное условие (вопрос удалён) — вопрос скрыт при любом ответе и не в максимуме', () => {
    const q = toScoreQuestion(row({ show_if_question_id: null, show_if_option_ids: ['o1'] }))
    expect(q.showIf).toBeDefined()
    const questions = [target, q]
    expect(isQuestionVisible(questions, { q1: { optionId: 'o1' } }, 'q2')).toBe(false)
    expect(versionMaximums(questions).total).toBe(3)
    const report = scoreReport(questions, { q1: { optionId: 'o1' }, q2: { optionId: 'o3' } })
    expect(report.total).toMatchObject({ points: 3, max: 3 })
    expect(report.unanswered).toEqual([])
  })

  it('пустой список вариантов условия — тоже скрыт', () => {
    const q = toScoreQuestion(row({ show_if_question_id: 'q1', show_if_option_ids: [] }))
    expect(isQuestionVisible([target, q], { q1: { optionId: 'o1' } }, 'q2')).toBe(false)
  })
})
