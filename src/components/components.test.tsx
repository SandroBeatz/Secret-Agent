import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { TextField } from './Field'
import { ErrorState } from './States'
import { Tabs } from './Tabs'
import { ThemeSwitch } from './ThemeSwitch'

beforeAll(() => {
  // В jsdom у <dialog> нет showModal и close.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})

describe('Button', () => {
  it('во время действия помечена занятой, не нажимается, но держит фокус', () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Отправить
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Отправить' })
    expect(button).not.toBeDisabled()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAttribute('aria-busy', 'true')
    button.focus()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
    expect(button).toHaveFocus()
  })

  it('по умолчанию type="button", чтобы не отправлять форму', () => {
    render(<Button>Ок</Button>)
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button')
  })
})

describe('TextField', () => {
  it('связывает подпись и подсказку с полем', () => {
    render(<TextField label="Email" hint="Рабочий адрес" />)
    const input = screen.getByLabelText('Email')
    expect(input).toHaveAccessibleDescription('Рабочий адрес')
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('ошибка заменяет подсказку и помечает поле', () => {
    render(<TextField label="Телефон" hint="Подсказка" error="Неверный номер" />)
    const input = screen.getByLabelText('Телефон')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Неверный номер')
    expect(screen.queryByText('Подсказка')).toBeNull()
  })
})

function TabsDemo() {
  const [value, setValue] = useState<'a' | 'b' | 'c'>('a')
  return (
    <Tabs
      label="Вид"
      items={[
        { id: 'a', label: 'Первая' },
        { id: 'b', label: 'Вторая' },
        { id: 'c', label: 'Третья' },
      ]}
      value={value}
      onChange={setValue}
    >
      <p>Панель {value}</p>
    </Tabs>
  )
}

describe('Tabs', () => {
  it('клик выбирает вкладку и показывает её панель', () => {
    render(<TabsDemo />)
    fireEvent.click(screen.getByRole('tab', { name: 'Вторая' }))
    expect(screen.getByRole('tab', { name: 'Вторая' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel', { name: 'Вторая' })).toHaveTextContent('Панель b')
  })

  it('стрелки ходят по кругу, Home и End — к краям', () => {
    render(<TabsDemo />)
    const first = screen.getByRole('tab', { name: 'Первая' })
    fireEvent.keyDown(first, { key: 'ArrowLeft' })
    expect(screen.getByRole('tab', { name: 'Третья' })).toHaveFocus()
    expect(screen.getByRole('tab', { name: 'Третья' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Третья' }), { key: 'ArrowRight' })
    expect(first).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(first, { key: 'End' })
    expect(screen.getByRole('tab', { name: 'Третья' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Третья' }), { key: 'Home' })
    expect(first).toHaveAttribute('aria-selected', 'true')
  })

  it('в Tab-порядке только выбранная вкладка', () => {
    render(<TabsDemo />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1])
  })
})

describe('Dialog', () => {
  function DialogDemo({ onClose }: { onClose: () => void }) {
    return (
      <Dialog open onClose={onClose} title="Отказаться?" description="Причину увидит куратор">
        <p>Тело</p>
      </Dialog>
    )
  }

  it('открывается с заголовком и описанием', () => {
    render(<DialogDemo onClose={() => undefined} />)
    const dialog = screen.getByRole('dialog', { name: 'Отказаться?' })
    expect(dialog).toHaveAccessibleDescription('Причину увидит куратор')
  })

  it('Escape и клик по затемнению закрывают', () => {
    const onClose = vi.fn()
    render(<DialogDemo onClose={onClose} />)
    const dialog = screen.getByRole('dialog')
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    fireEvent.pointerDown(dialog)
    fireEvent.click(dialog)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('выделение текста, законченное на затемнении, не закрывает', () => {
    const onClose = vi.fn()
    render(<DialogDemo onClose={onClose} />)
    fireEvent.pointerDown(screen.getByText('Тело'))
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('окно, закрытое браузером, сообщает родителю', () => {
    const onClose = vi.fn()
    render(<DialogDemo onClose={onClose} />)
    fireEvent(screen.getByRole('dialog'), new Event('close'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('клик внутри окна не закрывает', () => {
    const onClose = vi.fn()
    render(<DialogDemo onClose={onClose} />)
    fireEvent.click(screen.getByText('Тело'))
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('ErrorState', () => {
  it('объявляется сразу и даёт повторить', () => {
    const onRetry = vi.fn()
    render(<ErrorState onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить')
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(onRetry).toHaveBeenCalled()
  })
})

describe('ThemeSwitch', () => {
  it('выбор темы меняет атрибут на <html>', () => {
    render(<ThemeSwitch />)
    expect(screen.getByRole('radio', { name: 'Как в системе' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: 'Тёмная' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(screen.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: 'Как в системе' }))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })
})
