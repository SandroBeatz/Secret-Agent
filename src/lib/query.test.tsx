import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../i18n/ru'
import { ManagerReportsPage } from '../pages/manager/ManagerReportsPage'
import type { ManagerVenue } from './manager'
import { createQueryClient, getQueryClient, LoadError, unwrap } from './query'

/** Фоновое обновление всех запросов, как при возврате на вкладку; ждём, пока экран его покажет. */
async function refetchAll() {
  await act(async () => {
    await getQueryClient().refetchQueries()
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const api = vi.hoisted(() => ({ loadManagerReports: vi.fn() }))
vi.mock('./manager', async (original) => ({
  ...(await original<typeof import('./manager')>()),
  ...api,
}))

const venue = (address: string): ManagerVenue => ({
  location_id: address,
  brand_name: 'Нават',
  address,
  reports: [],
})

describe('unwrap', () => {
  it('отдаёт данные или бросает LoadError с кодом', async () => {
    await expect(unwrap({ data: [1], error: null })).resolves.toEqual([1])
    await expect(unwrap(Promise.resolve({ data: null, error: 'network' }))).rejects.toEqual(
      new LoadError('network'),
    )
    const error = await unwrap({ data: null, error: 'not_found' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LoadError)
    expect((error as LoadError).code).toBe('not_found')
  })
})

describe('повтор запроса', () => {
  const retry = createQueryClient().getDefaultOptions().queries!.retry as (
    count: number,
    error: unknown,
  ) => boolean

  it('один раз и только при сбое сети или сервера', () => {
    expect(retry(0, new LoadError('network'))).toBe(true)
    expect(retry(0, new LoadError('server'))).toBe(true)
    expect(retry(0, new Error('fetch failed'))).toBe(true)
    expect(retry(1, new LoadError('network'))).toBe(false)
    // Нет прав или не найдено — со второй попытки не пройдёт.
    expect(retry(0, new LoadError('forbidden'))).toBe(false)
    expect(retry(0, new LoadError('not_found'))).toBe(false)
  })
})

describe('кэш экрана', () => {
  beforeEach(() => api.loadManagerReports.mockReset())

  function open() {
    return render(
      <MemoryRouter>
        <ManagerReportsPage />
      </MemoryRouter>,
    )
  }

  it('первая загрузка без данных — скелетон с одной подписью «Загрузка…»', async () => {
    let answer: (value: unknown) => void = () => {}
    api.loadManagerReports.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { container } = open()
    expect(screen.getByRole('status')).toHaveTextContent(ru.ui.loading)
    const skeleton = container.querySelector('[data-skeleton]')
    expect(skeleton).toHaveAttribute('aria-hidden', 'true')
    answer({ data: [venue('Ахунбаева, 129')], error: null })
    expect(await screen.findByText('Нават · Ахунбаева, 129')).toBeInTheDocument()
    expect(container.querySelector('[data-skeleton]')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('повторный заход сразу после первого — из кэша, без запроса', async () => {
    api.loadManagerReports.mockResolvedValue({ data: [venue('Ахунбаева, 129')], error: null })
    open().unmount()
    await waitFor(() => expect(api.loadManagerReports).toHaveBeenCalledTimes(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    open()
    expect(await screen.findByText('Нават · Ахунбаева, 129')).toBeInTheDocument()
    expect(api.loadManagerReports).toHaveBeenCalledTimes(1)
  })

  it('повторный заход на устаревшие данные показывает их сразу и тихо обновляет', async () => {
    api.loadManagerReports.mockResolvedValue({ data: [venue('Ахунбаева, 129')], error: null })
    const first = open()
    expect(await screen.findByText('Нават · Ахунбаева, 129')).toBeInTheDocument()
    first.unmount()
    // Данные устарели (прошло 30 с или их пометило действие на другом экране).
    await getQueryClient().invalidateQueries({ refetchType: 'none' })

    let answer: (value: unknown) => void = () => {}
    api.loadManagerReports.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    open()
    // Ответа ещё нет, а данные уже на экране — без загрузки.
    expect(screen.getByText('Нават · Ахунбаева, 129')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.querySelector('[data-skeleton]')).toBeNull()
    expect(api.loadManagerReports).toHaveBeenCalledTimes(2)
    answer({ data: [venue('Ахунбаева, 129'), venue('Исанова, 2')], error: null })
    expect(await screen.findByText('Нават · Исанова, 2')).toBeInTheDocument()
  })

  it('фоновое обновление не удалось: данные остаются, ошибки нет', async () => {
    api.loadManagerReports.mockResolvedValueOnce({ data: [venue('Ахунбаева, 129')], error: null })
    open()
    expect(await screen.findByText('Нават · Ахунбаева, 129')).toBeInTheDocument()
    api.loadManagerReports.mockResolvedValue({ data: null, error: 'network' })
    await refetchAll()
    expect(api.loadManagerReports).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Нават · Ахунбаева, 129')).toBeInTheDocument()
    expect(screen.queryByText(ru.manager.errors.network)).toBeNull()
  })

  it('ошибка не кэшируется как данные: «Повторить» показывает загрузку и новый ответ', async () => {
    api.loadManagerReports.mockResolvedValueOnce({ data: null, error: 'network' })
    open()
    const retry = await screen.findByRole('button', { name: ru.ui.retry })
    expect(screen.getByText(ru.manager.errors.network)).toBeInTheDocument()
    api.loadManagerReports.mockResolvedValueOnce({ data: [], error: null })
    await userEvent.setup().click(retry)
    expect(await screen.findByText(ru.manager.emptyTitle)).toBeInTheDocument()
    await waitFor(() => expect(api.loadManagerReports).toHaveBeenCalledTimes(2))
  })
})
