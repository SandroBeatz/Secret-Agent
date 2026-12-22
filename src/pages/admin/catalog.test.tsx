import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type { Catalog } from '../../lib/catalog'
import { CatalogPage } from './CatalogPage'

const api = vi.hoisted(() => ({
  loadCatalog: vi.fn(),
  saveRecord: vi.fn(),
  deleteRecord: vi.fn(),
  phone: false,
}))

vi.mock('../../lib/catalog', async (original) => ({
  ...(await original<typeof import('../../lib/catalog')>()),
  loadCatalog: api.loadCatalog,
  saveRecord: api.saveRecord,
  deleteRecord: api.deleteRecord,
}))
vi.mock('../../lib/media', () => ({ usePhone: () => api.phone }))

const BISHKEK = 'c1'
const OSH = 'c2'
const KARAKOL = 'c3'

function catalog(): Catalog {
  return {
    cities: [
      { id: BISHKEK, name: 'Бишкек' },
      { id: KARAKOL, name: 'Каракол' },
      { id: OSH, name: 'Ош' },
    ],
    brands: [
      {
        id: 'b1',
        name: 'Капито',
        questionnaire_id: 'q2',
        check_limit: 2000,
        visit_requirements: [],
      },
      {
        id: 'b2',
        name: 'Нават',
        questionnaire_id: 'q1',
        check_limit: 1500,
        visit_requirements: ['горячее', 'десерт'],
      },
    ],
    locations: [
      {
        id: 'l1',
        city_id: BISHKEK,
        brand_id: 'b2',
        address: 'Ахунбаева, 129',
        curator_id: 'p1',
        questionnaire_id: null,
        check_limit: null,
        manager_email: null,
        status: 'active',
      },
      {
        id: 'l2',
        city_id: OSH,
        brand_id: 'b1',
        address: 'Ленина, 33',
        curator_id: null,
        questionnaire_id: 'q1',
        check_limit: 1800,
        manager_email: 'boss@example.kg',
        status: 'paused',
      },
    ],
    categories: [
      {
        id: 'k1',
        code: 'СБ',
        name: 'Безопасность',
        description: null,
        is_active: true,
        questions: 0,
      },
      {
        id: 'k2',
        code: 'СО',
        name: 'Обслуживание',
        description: 'Официант и зал',
        is_active: true,
        questions: 12,
      },
    ],
    people: [
      { id: 'p1', full_name: 'Айгерим', role: 'curator', city_id: BISHKEK, status: 'active' },
      { id: 'p2', full_name: 'Нурлан', role: 'curator', city_id: OSH, status: 'active' },
      { id: 'p3', full_name: 'Бакыт', role: 'curator', city_id: OSH, status: 'active' },
      { id: 'p4', full_name: 'Агент', role: 'agent', city_id: BISHKEK, status: 'active' },
      { id: 'p5', full_name: 'Бывший', role: 'agent', city_id: BISHKEK, status: 'deactivated' },
    ],
    questionnaires: [
      { id: 'q2', name: 'Капито и Скайберри' },
      { id: 'q1', name: 'Нават — основной' },
    ],
  }
}

function open(path = '/admin/locations') {
  const router = createMemoryRouter([{ path: '/admin/locations', element: <CatalogPage /> }], {
    initialEntries: [path],
  })
  render(<RouterProvider router={router} />)
  return router
}

const c = ru.catalog

beforeEach(() => {
  api.phone = false
  api.loadCatalog.mockReset().mockResolvedValue({ data: catalog(), error: null })
  api.saveRecord.mockReset().mockResolvedValue(null)
  api.deleteRecord.mockReset().mockResolvedValue(null)
})

describe('справочники', () => {
  it('локации: бренд и адрес, город, куратор, опросник и лимит с бренда, статус', async () => {
    open()
    const row = (await screen.findByRole('rowheader', { name: 'Нават · Ахунбаева, 129' })).closest(
      'tr',
    )!
    expect(within(row).getByText('Бишкек')).toBeInTheDocument()
    expect(within(row).getByText('Айгерим')).toBeInTheDocument()
    expect(within(row).getByText('Нават — основной')).toBeInTheDocument()
    expect(within(row).getByText(/^1\s500\sсом$/)).toBeInTheDocument()
    expect(within(row).getByText(c.status.active)).toBeInTheDocument()

    const osh = screen.getByRole('rowheader', { name: 'Капито · Ленина, 33' }).closest('tr')!
    expect(within(osh).getByText(c.noCurator)).toBeInTheDocument()
    expect(within(osh).getByText(/^1\s800\sсом$/)).toBeInTheDocument()
    expect(within(osh).getByText(c.status.paused)).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Локации · 2' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Категории · 2' })).toBeInTheDocument()
  })

  it('поиск по бренду, адресу и городу', async () => {
    open()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(c.search), 'ош')
    expect(screen.getByRole('rowheader', { name: 'Капито · Ленина, 33' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: /Ахунбаева/ })).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText(c.search))
    await user.type(screen.getByLabelText(c.search), 'пицца')
    expect(screen.getByText(c.noResults)).toBeInTheDocument()
  })

  it('вкладка в адресе: города со счётчиками, только активные люди', async () => {
    open('/admin/locations?tab=cities')
    const row = (await screen.findByRole('rowheader', { name: 'Бишкек' })).closest('tr')!
    const cells = within(row).getAllByRole('cell')
    expect(cells.map((cell) => cell.textContent)).toEqual(['1', 'Айгерим', '1', c.edit])
    const osh = screen.getByRole('rowheader', { name: 'Ош' }).closest('tr')!
    expect(within(osh).getByText('Нурлан, Бакыт')).toBeInTheDocument()
    expect(screen.getByText(c.citiesNote)).toBeInTheDocument()
  })

  it('новая локация: обязательные поля, единственный куратор города подставляется сам', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: c.add.locations }))
    const dialog = await screen.findByRole('dialog', { name: c.add.locations })
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    expect(within(dialog).getAllByText(c.invalid.required)).toHaveLength(3)
    await waitFor(() => expect(within(dialog).getByLabelText(c.field.city)).toHaveFocus())
    expect(api.saveRecord).not.toHaveBeenCalled()

    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Бишкек')
    expect(within(dialog).getByLabelText(c.field.curator)).toHaveValue('p1')
    expect(within(dialog).getByText(c.field.curatorOnly)).toBeInTheDocument()
    // В Оше кураторов двое: выбирает админ.
    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Ош')
    expect(within(dialog).getByLabelText(c.field.curator)).toHaveValue('')
    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Каракол')
    expect(within(dialog).getByText(c.field.curatorNoneInCity)).toBeInTheDocument()
    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Бишкек')

    await user.selectOptions(within(dialog).getByLabelText(c.field.brand), 'Нават')
    expect(within(dialog).getByText(/^Пусто — как у бренда: 1\s500\sсом$/)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText(c.field.address), '  Манаса, 40 ')
    await user.type(within(dialog).getByLabelText(c.field.limit), '-5')
    await user.type(within(dialog).getByLabelText(c.field.managerEmail), 'не почта')
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    expect(within(dialog).getByText(c.invalid.limit)).toBeInTheDocument()
    expect(within(dialog).getByText(c.invalid.email)).toBeInTheDocument()

    await user.clear(within(dialog).getByLabelText(c.field.limit))
    await user.type(within(dialog).getByLabelText(c.field.limit), '2 500')
    await user.clear(within(dialog).getByLabelText(c.field.managerEmail))
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith('locations', null, {
        city_id: BISHKEK,
        brand_id: 'b2',
        address: 'Манаса, 40',
        curator_id: 'p1',
        questionnaire_id: null,
        check_limit: 2500,
        manager_email: null,
        status: 'active',
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.loadCatalog).toHaveBeenCalledTimes(2)
  })

  it('удаление локации из заданий: база отказала — окно объясняет и предлагает паузу', async () => {
    api.deleteRecord.mockResolvedValue('in_use')
    open()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Изменить: Нават · Ахунбаева, 129' }),
    )
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: c.delete }))
    expect(api.deleteRecord).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Ахунбаева, 129')
    await user.click(within(dialog).getByRole('button', { name: c.deleteSure }))
    expect(api.deleteRecord).toHaveBeenCalledWith('locations', 'l1')
    expect(await within(dialog).findByText(c.errors.in_use.locations)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('бренд: требования по строкам, лимит обязателен, повтор названия', async () => {
    api.saveRecord.mockResolvedValueOnce('duplicate')
    open('/admin/locations?tab=brands')
    const user = userEvent.setup()
    const row = (await screen.findByRole('rowheader', { name: 'Нават' })).closest('tr')!
    expect(within(row).getByText('горячее + десерт')).toBeInTheDocument()
    await user.click(within(row).getByRole('button', { name: 'Изменить: Нават' }))
    const dialog = await screen.findByRole('dialog')
    const requirements = within(dialog).getByLabelText(c.field.requirements)
    expect(requirements).toHaveValue('горячее\nдесерт')
    await user.type(requirements, '\n\n  напиток  ')
    await user.clear(within(dialog).getByLabelText(c.field.limit))
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    expect(within(dialog).getByText(c.invalid.limit)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText(c.field.limit), '1700')
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    expect(await within(dialog).findByText(c.errors.duplicate.brands)).toBeInTheDocument()
    expect(api.saveRecord).toHaveBeenLastCalledWith('brands', 'b2', {
      name: 'Нават',
      questionnaire_id: 'q1',
      check_limit: 1700,
      visit_requirements: ['горячее', 'десерт', 'напиток'],
    })
  })

  it('категорию с вопросами удалить нельзя, только скрыть', async () => {
    open('/admin/locations?tab=categories')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Изменить: СО · Обслуживание' }))
    let dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: c.delete })).not.toBeInTheDocument()
    expect(
      within(dialog).getByText('В категории 12 вопросов: её можно только скрыть.'),
    ).toBeInTheDocument()
    await user.selectOptions(within(dialog).getByLabelText(c.field.visibility), c.status.hidden)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith('categories', 'k2', {
        code: 'СО',
        name: 'Обслуживание',
        description: 'Официант и зал',
        is_active: false,
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Изменить: СБ · Безопасность' }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: c.delete })).toBeInTheDocument()
  })

  it('на телефоне — только просмотр: нет кнопок добавления и правки', async () => {
    api.phone = true
    open()
    expect(await screen.findByRole('rowheader', { name: /Ахунбаева/ })).toBeInTheDocument()
    expect(screen.getByText(c.readOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: c.add.locations })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Изменить/ })).not.toBeInTheDocument()
  })

  it('не загрузилось — ошибка и повтор', async () => {
    api.loadCatalog.mockResolvedValueOnce({ data: null, error: 'network' })
    open()
    const user = userEvent.setup()
    expect(await screen.findByText(c.errors.network)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByRole('rowheader', { name: /Ахунбаева/ })).toBeInTheDocument()
  })

  it('пустой справочник подсказывает, с чего начать', async () => {
    api.loadCatalog.mockResolvedValue({
      data: { ...catalog(), locations: [] },
      error: null,
    })
    open()
    expect(await screen.findByText(c.empty.locations)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: c.add.locations })).toBeInTheDocument()
  })
})
