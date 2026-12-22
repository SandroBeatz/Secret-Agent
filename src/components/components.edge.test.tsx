import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setThemePreference } from '../lib/theme'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { TextField } from './Field'
import { Tabs, type TabItem } from './Tabs'
import { ThemeSwitch } from './ThemeSwitch'

beforeAll(() => {
  // В jsdom у <dialog> нет showModal и close. Ведём себя как браузер: close шлёт событие close.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    if (!this.hasAttribute('open')) return
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

function escape(dialog: HTMLElement) {
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
}

describe('Dialog: открытие и закрытие родителем', () => {
  function Parent({ onClose }: { onClose?: () => void }) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Открыть
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Снаружи закрыть
        </button>
        <Dialog
          open={open}
          onClose={() => {
            onClose?.()
            setOpen(false)
          }}
          title="Отказ"
          actions={
            <button type="button" onClick={() => setOpen(false)}>
              Назад
            </button>
          }
        />
      </>
    )
  }

  const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement

  it('закрытый по умолчанию не открыт', () => {
    render(<Parent />)
    expect(dialogEl().open).toBe(false)
  })

  it('после Escape открывается снова', () => {
    const onClose = vi.fn()
    render(<Parent onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }))
    expect(dialogEl().open).toBe(true)
    escape(dialogEl())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(dialogEl().open).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }))
    expect(dialogEl().open).toBe(true)
  })

  it('после клика по затемнению открывается снова', () => {
    render(<Parent />)
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }))
    fireEvent.pointerDown(dialogEl())
    fireEvent.click(dialogEl())
    expect(dialogEl().open).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }))
    expect(dialogEl().open).toBe(true)
  })

  it('закрытие кнопкой внутри и родителем снаружи, затем повторное открытие', () => {
    render(<Parent />)
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }))
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    expect(dialogEl().open).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }))
    expect(dialogEl().open).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Снаружи закрыть', hidden: true }))
    expect(dialogEl().open).toBe(false)
  })

  it('Escape не закрывает сам: решает родитель', () => {
    const onClose = vi.fn()
    render(<Dialog open onClose={onClose} title="Идёт отправка" />)
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(dialogEl(), cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(dialogEl().open).toBe(true)
  })

  it('без описания нет aria-describedby, заголовок даёт имя', () => {
    render(<Dialog open onClose={() => undefined} title="Только заголовок" />)
    const dialog = screen.getByRole('dialog', { name: 'Только заголовок' })
    expect(dialog).not.toHaveAttribute('aria-describedby')
  })

  it('открытый с первого рендера вызывает showModal один раз', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    render(<Dialog open onClose={() => undefined} title="Сразу" />)
    expect(showModal).toHaveBeenCalledTimes(1)
    showModal.mockRestore()
  })
})

type Id = 'a' | 'b' | 'c' | 'd'

function TabsHost({ initial, value: start = 'a' }: { initial: TabItem<Id>[]; value?: Id }) {
  const [items, setItems] = useState(initial)
  const [value, setValue] = useState<Id>(start)
  return (
    <>
      <button type="button" onClick={() => setItems(initial.slice(0, 2))}>
        Меньше
      </button>
      <button type="button" onClick={() => setItems([...initial, { id: 'd', label: 'Четвёртая' }])}>
        Больше
      </button>
      <Tabs label="Вид" items={items} value={value} onChange={setValue}>
        <p>Панель {value}</p>
      </Tabs>
    </>
  )
}

const THREE: TabItem<Id>[] = [
  { id: 'a', label: 'Первая' },
  { id: 'b', label: 'Вторая' },
  { id: 'c', label: 'Третья' },
]

describe('Tabs: смена списка вкладок', () => {
  it('после сокращения End и стрелки ходят по новому списку', () => {
    render(<TabsHost initial={THREE} />)
    fireEvent.click(screen.getByRole('button', { name: 'Меньше' }))
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    const first = screen.getByRole('tab', { name: 'Первая' })
    fireEvent.keyDown(first, { key: 'End' })
    expect(screen.getByRole('tab', { name: 'Вторая' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Вторая' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Вторая' }), { key: 'ArrowRight' })
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(first).toHaveFocus()
  })

  it('после добавления вкладки стрелка влево с первой ведёт на новую последнюю', () => {
    render(<TabsHost initial={THREE} />)
    fireEvent.click(screen.getByRole('button', { name: 'Больше' }))
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Первая' }), { key: 'ArrowLeft' })
    const last = screen.getByRole('tab', { name: 'Четвёртая' })
    expect(last).toHaveAttribute('aria-selected', 'true')
    expect(last).toHaveFocus()
    expect(screen.getByRole('tabpanel', { name: 'Четвёртая' })).toHaveTextContent('Панель d')
  })

  it('выбранная вкладка остаётся выбранной, когда список меняется', () => {
    render(<TabsHost initial={THREE} value="b" />)
    fireEvent.click(screen.getByRole('button', { name: 'Больше' }))
    expect(screen.getByRole('tab', { name: 'Вторая' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('tab').map((tab) => tab.tabIndex)).toEqual([-1, 0, -1, -1])
  })

  it('другие клавиши не меняют выбор и не глушат событие', () => {
    const onChange = vi.fn()
    render(<Tabs label="Вид" items={THREE} value="a" onChange={onChange} />)
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    })
    screen.getByRole('tab', { name: 'Первая' }).dispatchEvent(event)
    expect(onChange).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('без содержимого нет панели и aria-controls', () => {
    render(<Tabs label="Вид" items={THREE} value="a" onChange={() => undefined} />)
    expect(screen.queryByRole('tabpanel')).toBeNull()
    expect(screen.getByRole('tab', { name: 'Первая' })).not.toHaveAttribute('aria-controls')
  })

  it('две группы на странице не путают id', () => {
    render(
      <>
        <Tabs label="Первая группа" items={THREE} value="a" onChange={() => undefined}>
          <p>Один</p>
        </Tabs>
        <Tabs label="Вторая группа" items={THREE} value="a" onChange={() => undefined}>
          <p>Два</p>
        </Tabs>
      </>,
    )
    const ids = screen.getAllByRole('tab').map((tab) => tab.id)
    expect(new Set(ids).size).toBe(ids.length)
    const panels = screen.getAllByRole('tabpanel')
    expect(panels[0]).toHaveTextContent('Один')
    expect(panels[1]).toHaveTextContent('Два')
  })
})

describe('TextField: без подсказки', () => {
  it('без подсказки и ошибки нет описания и пометки', () => {
    render(<TextField label="Имя" />)
    const input = screen.getByLabelText('Имя')
    expect(input).not.toHaveAttribute('aria-describedby')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(document.querySelector('.field-hint, .field-error')).toBeNull()
  })

  it('ошибка без подсказки описывает поле', () => {
    render(<TextField label="Сумма" error="Больше лимита" />)
    const input = screen.getByLabelText('Сумма')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Больше лимита')
  })

  it('когда ошибку убрали, возвращается подсказка и снимается пометка', () => {
    const { rerender } = render(<TextField label="Сумма" hint="В сомах" error="Больше лимита" />)
    rerender(<TextField label="Сумма" hint="В сомах" />)
    const input = screen.getByLabelText('Сумма')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).toHaveAccessibleDescription('В сомах')
  })

  it('пустая строка ошибки не помечает поле неверным', () => {
    render(<TextField label="Сумма" error="" />)
    expect(screen.getByLabelText('Сумма')).not.toHaveAttribute('aria-invalid')
  })

  it('два поля с одной подписью получают разные id', () => {
    render(
      <>
        <TextField label="Телефон" hint="Первый" />
        <TextField label="Телефон" hint="Второй" />
      </>,
    )
    const [a, b] = screen.getAllByLabelText('Телефон')
    expect(a?.id).not.toBe(b?.id)
    expect(a).toHaveAccessibleDescription('Первый')
    expect(b).toHaveAccessibleDescription('Второй')
  })
})

describe('Button: загрузка', () => {
  it('во время загрузки клик не доходит до обработчика', () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Отправить
      </Button>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Отправить' }))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('крутилка не меняет имя кнопки', () => {
    render(<Button loading>Сохранить</Button>)
    expect(screen.getByRole('button')).toHaveAccessibleName('Сохранить')
  })

  it('без загрузки нет aria-busy и клик работает; после загрузки снова активна', () => {
    const onClick = vi.fn()
    const { rerender } = render(
      <Button loading onClick={onClick}>
        Ок
      </Button>,
    )
    rerender(<Button onClick={onClick}>Ок</Button>)
    const button = screen.getByRole('button', { name: 'Ок' })
    expect(button).toBeEnabled()
    expect(button).not.toHaveAttribute('aria-busy')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('type="submit" сохраняется', () => {
    render(<Button type="submit">Войти</Button>)
    expect(screen.getByRole('button')).toHaveAttribute('type', 'submit')
  })
})

describe('ThemeSwitch: несколько переключателей', () => {
  afterEach(() => {
    act(() => setThemePreference('system'))
  })

  it('выбор в одном отражается в другом, у групп разные name', () => {
    render(
      <>
        <ThemeSwitch />
        <ThemeSwitch />
      </>,
    )
    const darks = screen.getAllByRole('radio', { name: 'Тёмная' })
    expect(darks[0]?.getAttribute('name')).not.toBe(darks[1]?.getAttribute('name'))
    fireEvent.click(darks[0] as HTMLElement)
    for (const radio of screen.getAllByRole('radio', { name: 'Тёмная' })) {
      expect(radio).toBeChecked()
    }
  })

  it('выбор вне переключателя отражается в нём', () => {
    render(<ThemeSwitch />)
    act(() => setThemePreference('light'))
    expect(screen.getByRole('radio', { name: 'Светлая' })).toBeChecked()
    expect(screen.getByRole('group', { name: 'Тема' })).toBeInTheDocument()
  })
})
