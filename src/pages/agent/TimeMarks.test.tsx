import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { FullQuestion } from '../../lib/questionnaires'
import type { Answer } from '../../lib/visit'
import { TimeMarksCard, TimerHint } from './TimeMarks'

// Подсказка у вопроса на время (#43, SPEC раздел 5 «Как устроено»): приложение показывает
// минуты и предлагает вариант, но само ничего не выбирает.

const question: FullQuestion = {
  id: 'x2',
  section_id: 's1',
  category_id: 'c1',
  text: 'Меню подали через',
  hints: [],
  not_applicable: 'max',
  photo: 'none',
  note_required_below: null,
  show_if_question_id: null,
  show_if_option_ids: null,
  position: 0,
  question_options: [
    { id: 'o-late', points: 0, label: 'Дольше', position: 1 },
    { id: 'o-fast', points: 3, label: 'Быстро', position: 0 },
  ],
  timer: { from: 'seated', to: 'menu', steps: [{ max_minutes: 10, points: 3 }] },
}
const empty: Answer = { option_id: null, not_applicable: false, note: null }
const marks = { seated: '2026-12-24T08:02:00.000Z', menu: '2026-12-24T08:09:00.000Z' }

describe('TimerHint', () => {
  it('показывает минуты и предложение, но сам не выбирает', () => {
    const onPick = vi.fn()
    render(<TimerHint question={question} marks={marks} answer={empty} onPick={onPick} />)
    expect(screen.getByText('От «Сел за стол» до «Принесли меню»: 7 мин')).toBeVisible()
    expect(screen.getByText('Предложено: Быстро (3)')).toBeVisible()
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', { name: 'Выбрать предложенный вариант: Быстро (3)' }),
    )
    expect(onPick).toHaveBeenCalledWith('o-fast')
  })

  it('при «неприменимо» предложение остаётся, «Выбрать» ставит вариант', () => {
    const onPick = vi.fn()
    const na: Answer = { option_id: null, not_applicable: true, note: null }
    render(<TimerHint question={question} marks={marks} answer={na} onPick={onPick} />)
    fireEvent.click(screen.getByRole('button', { name: /Выбрать предложенный вариант/ }))
    expect(onPick).toHaveBeenCalledWith('o-fast')
  })

  it('выбран предложенный — кнопки нет', () => {
    render(
      <TimerHint
        question={question}
        marks={marks}
        answer={{ ...empty, option_id: 'o-fast' }}
        onPick={() => undefined}
      />,
    )
    expect(screen.getByText('Выбран предложенный вариант: Быстро (3)')).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('нет одной отметки или «до» раньше «от» — подсказка вместо минут', () => {
    const { rerender } = render(
      <TimerHint
        question={question}
        marks={{ seated: marks.seated }}
        answer={empty}
        onPick={() => undefined}
      />,
    )
    expect(screen.getByText(/^Поставьте отметки «Сел за стол» и «Принесли меню»/)).toBeVisible()
    expect(screen.queryByText(/мин$/)).toBeNull()
    rerender(
      <TimerHint
        question={question}
        marks={{ seated: marks.menu, menu: marks.seated }}
        answer={empty}
        onPick={() => undefined}
      />,
    )
    expect(
      screen.getByText('Отметка «Принесли меню» раньше, чем «Сел за стол»: проверьте отметки.'),
    ).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('вопрос без связи с отметками — ничего', () => {
    const { container } = render(
      <TimerHint
        question={{ ...question, timer: null }}
        marks={marks}
        answer={empty}
        onPick={() => undefined}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('TimeMarksCard', () => {
  it('очистка отдаёт объект без этой отметки, остальные на месте', () => {
    const onChange = vi.fn()
    render(
      <TimeMarksCard marks={marks} visitStartedAt="2026-12-24T08:00:00.000Z" onChange={onChange} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /^Исправить отметку «Сел за стол»/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Очистить' }))
    expect(onChange).toHaveBeenLastCalledWith({ menu: marks.menu })
  })

  it('ручное время — день прихода по Бишкеку, через полночь — следующий день', () => {
    const onChange = vi.fn()
    // Пришли 24-го в 23:30 по Бишкеку.
    render(
      <TimeMarksCard marks={marks} visitStartedAt="2026-12-24T17:30:00.000Z" onChange={onChange} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /^Исправить отметку «Принесли меню»/ }))
    fireEvent.change(screen.getByLabelText('Время: Принесли меню'), { target: { value: '00:20' } })
    expect(onChange).toHaveBeenLastCalledWith({
      seated: marks.seated,
      menu: '2026-12-24T18:20:00.000Z',
    })
  })

  it('после сдачи кнопки отметок не нажимаются', () => {
    render(<TimeMarksCard marks={{}} visitStartedAt={null} disabled onChange={() => undefined} />)
    expect(screen.getByRole('button', { name: 'Отметить сейчас: Сел за стол' })).toBeDisabled()
  })
})
