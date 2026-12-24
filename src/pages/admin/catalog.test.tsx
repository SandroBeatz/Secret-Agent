import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  saveBrand: vi.fn(),
  deleteBrand: vi.fn(),
  downloadLogo: vi.fn(),
  phone: false,
}))

vi.mock('../../lib/catalog', async (original) => ({
  ...(await original<typeof import('../../lib/catalog')>()),
  loadCatalog: api.loadCatalog,
  saveRecord: api.saveRecord,
  deleteRecord: api.deleteRecord,
  saveBrand: api.saveBrand,
  deleteBrand: api.deleteBrand,
}))
vi.mock('../../lib/brandLogos', async (original) => ({
  ...(await original<typeof import('../../lib/brandLogos')>()),
  downloadLogo: api.downloadLogo,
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
        logo_path: null,
      },
      {
        id: 'b2',
        name: 'Нават',
        questionnaire_id: 'q1',
        check_limit: 1500,
        visit_requirements: ['горячее', 'десерт'],
        logo_path: 'b2/old.png',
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
        tasks: 0,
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
        tasks: 0,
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
  api.saveBrand.mockReset().mockResolvedValue(null)
  api.deleteBrand.mockReset().mockResolvedValue(null)
  // В jsdom ссылки на файл нет: превью логотипа получает условный адрес.
  let made = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:logo-${++made}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  api.downloadLogo
    .mockReset()
    .mockResolvedValue({ data: new Blob(['png'], { type: 'image/png' }), error: null })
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
    api.saveBrand.mockResolvedValueOnce('duplicate')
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
    expect(api.saveBrand).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'b2', logo_path: 'b2/old.png' }),
      {
        name: 'Нават',
        questionnaire_id: 'q1',
        check_limit: 1700,
        visit_requirements: ['горячее', 'десерт', 'напиток'],
      },
      { kind: 'keep' },
    )
  })

  it('категорию с вопросами удалить нельзя, только скрыть', async () => {
    open('/admin/locations?tab=categories')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Изменить: СО · Обслуживание' }))
    let dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: c.delete })).not.toBeInTheDocument()
    expect(
      within(dialog).getByText('Вопросов в категории: 12. Её можно только скрыть.'),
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
    // На телефоне вместо таблицы карточки: все главные поля видны без прокрутки вбок.
    const cards = await screen.findByRole('list', { name: c.tabs.locations })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(within(cards).getByText('Нават · Ахунбаева, 129')).toBeInTheDocument()
    expect(within(cards).getByText(c.status.paused)).toBeInTheDocument()
    expect(within(cards).getByText(/^Нават — основной · 1\s800\sсом$/)).toBeInTheDocument()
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

// Правила справочников (#10) по SPEC: лимит чека (раздел 7), ответственный куратор и
// единственный куратор города (раздел 2), статусы, отказы базы.
describe('справочники: правила', () => {
  function withCatalog(change: (data: Catalog) => void) {
    const data = catalog()
    change(data)
    api.loadCatalog.mockResolvedValue({ data, error: null })
  }

  async function editDialog(name: string) {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: `Изменить: ${name}` }))
    return { user, dialog: await screen.findByRole('dialog') }
  }

  it('пустой лимит локации сохраняется пустым: берётся с бренда', async () => {
    open()
    const { user, dialog } = await editDialog('Нават · Ахунбаева, 129')
    const limit = within(dialog).getByLabelText(c.field.limit)
    expect(limit).toHaveValue('')
    expect(limit).toHaveAttribute('placeholder', '1500')
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith(
        'locations',
        'l1',
        expect.objectContaining({ check_limit: null }),
      ),
    )
  })

  it('лимит локации 0 — это ноль, а не лимит бренда', async () => {
    withCatalog((data) => {
      data.locations[0]!.check_limit = 0
    })
    open()
    const row = (await screen.findByRole('rowheader', { name: 'Нават · Ахунбаева, 129' })).closest(
      'tr',
    )!
    expect(within(row).getByText(/^0\sсом$/)).toBeInTheDocument()
    const { user, dialog } = await editDialog('Нават · Ахунбаева, 129')
    expect(within(dialog).getByLabelText(c.field.limit)).toHaveValue('0')
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith(
        'locations',
        'l1',
        expect.objectContaining({ check_limit: 0 }),
      ),
    )
  })

  it.each([
    ['0', 0],
    ['1999', 1999],
    ['2 000', 2000],
    ['2001', 2001],
  ])('лимит бренда «%s» принимается как %i', async (text, expected) => {
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Капито')
    await user.clear(within(dialog).getByLabelText(c.field.limit))
    await user.type(within(dialog).getByLabelText(c.field.limit), text)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b1' }),
        expect.objectContaining({ check_limit: expected }),
        { kind: 'keep' },
      ),
    )
  })

  it.each(['-1', '1500.5', '1,5', 'две тысячи'])(
    'лимит «%s» не принимается ни у бренда, ни у локации',
    async (text) => {
      open('/admin/locations?tab=brands')
      let { user, dialog } = await editDialog('Капито')
      await user.clear(within(dialog).getByLabelText(c.field.limit))
      await user.type(within(dialog).getByLabelText(c.field.limit), text)
      await user.click(within(dialog).getByRole('button', { name: c.save }))
      expect(within(dialog).getByText(c.invalid.limit)).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: c.cancel }))

      await user.click(screen.getByRole('tab', { name: /Локации/ }))
      ;({ user, dialog } = await editDialog('Нават · Ахунбаева, 129'))
      await user.type(within(dialog).getByLabelText(c.field.limit), text)
      await user.click(within(dialog).getByRole('button', { name: c.save }))
      expect(within(dialog).getByText(c.invalid.limit)).toBeInTheDocument()
      expect(api.saveRecord).not.toHaveBeenCalled()
      expect(api.saveBrand).not.toHaveBeenCalled()
    },
  )

  it('новый бренд: лимит 2 000 по умолчанию, без требований', async () => {
    open('/admin/locations?tab=brands')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: c.add.brands }))
    const dialog = await screen.findByRole('dialog', { name: c.add.brands })
    expect(within(dialog).getByLabelText(c.field.limit)).toHaveValue('2000')
    await user.type(within(dialog).getByLabelText(c.field.name), 'Скайберри')
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        null,
        {
          name: 'Скайберри',
          questionnaire_id: null,
          check_limit: 2000,
          visit_requirements: [],
        },
        { kind: 'keep' },
      ),
    )
  })

  it('локация переезжает в другой город: куратор прежнего города не остаётся', async () => {
    open()
    const { user, dialog } = await editDialog('Нават · Ахунбаева, 129')
    const curator = within(dialog).getByLabelText(c.field.curator)
    expect(curator).toHaveValue('p1')
    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Ош')
    expect(curator).toHaveValue('')
    expect(within(curator).queryByRole('option', { name: 'Айгерим' })).not.toBeInTheDocument()
    // В Оше кураторов двое: без выбора админа уходит «без куратора», а не прежний бишкекский.
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith(
        'locations',
        'l1',
        expect.objectContaining({ city_id: OSH, curator_id: null }),
      ),
    )
  })

  it('отключённый куратор не в счёт: подставляется оставшийся, а у старой локации прежний не сбрасывается', async () => {
    withCatalog((data) => {
      data.people[0]!.status = 'deactivated'
      data.people.push({
        id: 'p6',
        full_name: 'Эрмек',
        role: 'curator',
        city_id: BISHKEK,
        status: 'active',
      })
    })
    open()
    const { user, dialog: edit } = await editDialog('Нават · Ахунбаева, 129')
    let dialog = edit
    // Прежний куратор виден и не сбрасывается молча при сохранении.
    expect(within(dialog).getByLabelText(c.field.curator)).toHaveValue('p1')
    await user.selectOptions(within(dialog).getByLabelText(c.field.status), c.status.paused)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith(
        'locations',
        'l1',
        expect.objectContaining({ curator_id: 'p1', status: 'paused' }),
      ),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: c.add.locations }))
    dialog = await screen.findByRole('dialog', { name: c.add.locations })
    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Бишкек')
    const curator = within(dialog).getByLabelText(c.field.curator)
    expect(curator).toHaveValue('p6')
    expect(within(curator).queryByRole('option', { name: 'Айгерим' })).not.toBeInTheDocument()
  })

  it('статус локации: с паузы обратно в активные', async () => {
    open()
    const { user, dialog } = await editDialog('Капито · Ленина, 33')
    expect(within(dialog).getByLabelText(c.field.status)).toHaveValue('paused')
    await user.selectOptions(within(dialog).getByLabelText(c.field.status), c.status.active)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith('locations', 'l2', {
        city_id: OSH,
        brand_id: 'b1',
        address: 'Ленина, 33',
        curator_id: null,
        questionnaire_id: 'q1',
        check_limit: 1800,
        manager_email: 'boss@example.kg',
        status: 'active',
      }),
    )
  })

  it('скрытую категорию можно вернуть, категорию без вопросов — удалить после подтверждения', async () => {
    withCatalog((data) => {
      data.categories[1]!.is_active = false
    })
    open('/admin/locations?tab=categories')
    const row = (await screen.findByRole('rowheader', { name: 'Обслуживание' })).closest('tr')!
    expect(within(row).getByText(c.status.hidden)).toBeInTheDocument()
    let { user, dialog } = await editDialog('СО · Обслуживание')
    expect(within(dialog).getByLabelText(c.field.visibility)).toHaveValue('hidden')
    await user.selectOptions(within(dialog).getByLabelText(c.field.visibility), c.status.active)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveRecord).toHaveBeenCalledWith(
        'categories',
        'k2',
        expect.objectContaining({ is_active: true }),
      ),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    ;({ user, dialog } = await editDialog('СБ · Безопасность'))
    await user.click(within(dialog).getByRole('button', { name: c.delete }))
    expect(api.deleteRecord).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: c.deleteSure }))
    expect(api.deleteRecord).toHaveBeenCalledWith('categories', 'k1')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it.each([
    ['brands', 'Нават', c.errors.in_use.brands],
    ['cities', 'Бишкек', c.errors.in_use.cities],
  ] as const)('%s: база не дала удалить — окно объясняет почему', async (tab, name, text) => {
    api.deleteRecord.mockResolvedValue('in_use')
    api.deleteBrand.mockResolvedValue('in_use')
    open(`/admin/locations?tab=${tab}`)
    const { user, dialog } = await editDialog(name)
    await user.click(within(dialog).getByRole('button', { name: c.delete }))
    await user.click(within(dialog).getByRole('button', { name: c.deleteSure }))
    expect(await within(dialog).findByText(text)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each([
    ['forbidden', c.errors.forbidden],
    ['network', c.errors.network],
    ['invalid', c.errors.invalid.cities],
  ] as const)('отказ базы при сохранении (%s): окно не закрывается', async (error, text) => {
    api.saveRecord.mockResolvedValue(error)
    open('/admin/locations?tab=cities')
    const { user, dialog } = await editDialog('Ош')
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    expect(await within(dialog).findByText(text)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(api.loadCatalog).toHaveBeenCalledTimes(1)
  })

  it('города: только активные кураторы и агенты, пустой город — без куратора', async () => {
    withCatalog((data) => {
      data.people.push({
        id: 'p7',
        full_name: 'Отключённый',
        role: 'curator',
        city_id: BISHKEK,
        status: 'deactivated',
      })
    })
    open('/admin/locations?tab=cities')
    const bishkek = (await screen.findByRole('rowheader', { name: 'Бишкек' })).closest('tr')!
    expect(within(bishkek).queryByText(/Отключённый/)).not.toBeInTheDocument()
    const karakol = screen.getByRole('rowheader', { name: 'Каракол' }).closest('tr')!
    expect(
      within(karakol)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['0', c.noCurator, '0', c.edit])
  })

  it('бренды: число локаций у каждого', async () => {
    open('/admin/locations?tab=brands')
    for (const name of ['Нават', 'Капито']) {
      const row = (await screen.findByRole('rowheader', { name })).closest('tr')!
      const cells = within(row).getAllByRole('cell')
      expect(cells[cells.length - 2]).toHaveTextContent(/^1$/)
    }
  })
})

// Находки проверки интерфейса (#10): окно, фокус, связи между справочниками.
describe('справочники: окно и форма', () => {
  it('введённое не теряется молча: закрытие с изменениями спрашивает подтверждение', async () => {
    open('/admin/locations?tab=cities')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: c.add.cities }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText(c.field.name), 'Каракол')
    await user.click(within(dialog).getByRole('button', { name: c.cancel }))
    expect(within(dialog).getByText(c.leaveConfirm)).toBeInTheDocument()
    // Повторный Esc по привычке введённое не сбрасывает (в jsdom Esc — это событие cancel).
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: c.leaveStay }))
    expect(within(dialog).getByLabelText(c.field.name)).toHaveValue('Каракол')
    expect(within(dialog).getByLabelText(c.field.name)).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: c.cancel }))
    await user.click(within(dialog).getByRole('button', { name: c.leaveSure }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('без изменений окно закрывается сразу, фокус возвращается на кнопку', async () => {
    open('/admin/locations?tab=cities')
    const user = userEvent.setup()
    const button = await screen.findByRole('button', { name: 'Изменить: Ош' })
    await user.click(button)
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: c.cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('у локации с заданиями город и бренд заблокированы', async () => {
    api.loadCatalog.mockResolvedValue({
      data: (() => {
        const data = catalog()
        data.locations[0]!.tasks = 2
        return data
      })(),
      error: null,
    })
    open()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Изменить: Нават · Ахунбаева, 129' }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(c.field.city)).toBeDisabled()
    expect(within(dialog).getByLabelText(c.field.brand)).toBeDisabled()
    expect(within(dialog).getByText(c.field.locked)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(c.field.address)).toBeEnabled()
  })

  it('единственный куратор города: варианта «Без куратора» нет', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: c.add.locations }))
    const dialog = await screen.findByRole('dialog')
    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Бишкек')
    const curator = within(dialog).getByLabelText(c.field.curator)
    expect(curator).toHaveValue('p1')
    expect(within(curator).queryByRole('option', { name: c.field.curatorNone })).toBeNull()
    // В Оше два куратора: выбор «без куратора» остаётся.
    await user.selectOptions(within(dialog).getByLabelText(c.field.city), 'Ош')
    expect(within(curator).getByRole('option', { name: c.field.curatorNone })).toBeInTheDocument()
  })

  it('без городов и брендов форма локации подсказывает, где их завести', async () => {
    api.loadCatalog.mockResolvedValue({
      data: { ...catalog(), cities: [], brands: [], locations: [] },
      error: null,
    })
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: c.add.locations }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(c.field.noCities)).toBeInTheDocument()
    expect(within(dialog).getByText(c.field.noBrands)).toBeInTheDocument()
  })

  it('запись пропала до сохранения — окно говорит об этом, а не закрывается', async () => {
    api.saveRecord.mockResolvedValue('not_found')
    open('/admin/locations?tab=cities')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Изменить: Ош' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    expect(await within(dialog).findByText(c.errors.not_found)).toBeInTheDocument()
  })

  it('ошибка загрузки не говорит о сохранении', async () => {
    api.loadCatalog.mockResolvedValueOnce({ data: null, error: 'server' })
    open()
    expect(await screen.findByText(c.errors.load)).toBeInTheDocument()
  })

  it('поиск локаций сохраняется при смене вкладки', async () => {
    open()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(c.search), 'Ленина')
    await user.click(screen.getByRole('tab', { name: /Бренды/ }))
    await user.click(screen.getByRole('tab', { name: /Локации/ }))
    expect(screen.getByLabelText(c.search)).toHaveValue('Ленина')
  })
})

// Логотип бренда для отчёта заведению: превью, загрузка, замена и удаление.
describe('справочники: логотип бренда', () => {
  function withCatalog(change: (data: Catalog) => void) {
    const data = catalog()
    change(data)
    api.loadCatalog.mockResolvedValue({ data, error: null })
  }

  async function editDialog(name: string) {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: `Изменить: ${name}` }))
    return { user, dialog: await screen.findByRole('dialog') }
  }

  const png = (size = 10) => {
    const bytes = new Uint8Array(size)
    bytes.set([0x89, 0x50, 0x4e, 0x47].slice(0, size))
    return new File([bytes], 'logo.png', { type: 'image/png' })
  }
  /** Превью-картинка (а не пустая рамка, пока файл готовится). */
  const shown = (dialog: HTMLElement) =>
    waitFor(() =>
      expect(within(dialog).getByRole('img', { name: c.field.logoAlt })).toHaveAttribute(
        'src',
        expect.stringMatching(/^blob:/),
      ),
    )
  const fileInput = (dialog: HTMLElement) =>
    dialog.querySelector<HTMLInputElement>('input[type="file"]')!

  it('есть логотип: превью из хранилища, удалить — сохраняется без логотипа', async () => {
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Нават')
    await shown(dialog)
    expect(api.downloadLogo).toHaveBeenCalledWith('b2/old.png')
    expect(within(dialog).getByRole('button', { name: c.field.logoReplace })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: c.field.logoRemove }))
    expect(within(dialog).getByText(c.field.logoNone)).toBeInTheDocument()
    expect(within(dialog).queryByRole('img', { name: c.field.logoAlt })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b2', logo_path: 'b2/old.png' }),
        expect.objectContaining({ name: 'Нават' }),
        { kind: 'remove' },
      ),
    )
  })

  it('нет логотипа: загрузить PNG — превью и сохранение с новым файлом', async () => {
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Капито')
    expect(within(dialog).getByText(c.field.logoNone)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: c.field.logoRemove })).toBeNull()
    expect(api.downloadLogo).not.toHaveBeenCalled()
    const file = png()
    await user.upload(fileInput(dialog), file)
    await shown(dialog)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b1', logo_path: null }),
        expect.objectContaining({ name: 'Капито' }),
        { kind: 'replace', file: { blob: file, ext: 'png' } },
      ),
    )
  })

  it('выбранный файл — изменение: закрытие окна спрашивает подтверждение', async () => {
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Капито')
    await user.upload(fileInput(dialog), png())
    await shown(dialog)
    await user.click(within(dialog).getByRole('button', { name: c.cancel }))
    expect(within(dialog).getByText(c.leaveConfirm)).toBeInTheDocument()
  })

  it.each([
    ['не картинка', new File(['x'], 'logo.gif', { type: 'image/gif' }), c.field.logoProblem.type],
    [
      'больше 1 МБ',
      new File([new Uint8Array(1024 * 1024 + 1)], 'big.png', { type: 'image/png' }),
      c.field.logoProblem.size,
    ],
  ])('%s — объясняет и не сохраняет файл', async (_, file, text) => {
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Капито')
    fireEvent.change(fileInput(dialog), { target: { files: [file] } })
    expect(await within(dialog).findByText(text)).toBeInTheDocument()
    expect(within(dialog).getByText(c.field.logoNone)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b1' }),
        expect.anything(),
        { kind: 'keep' },
      ),
    )
  })

  it('замена логотипа: превью — новый файл, сохраняется замена старого', async () => {
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Нават')
    await shown(dialog)
    const before = within(dialog).getByRole('img', { name: c.field.logoAlt }).getAttribute('src')
    const file = png(20)
    await user.upload(fileInput(dialog), file)
    // Превью показывает выбранный файл, а не сохранённый.
    await waitFor(() => {
      const src = within(dialog).getByRole('img', { name: c.field.logoAlt }).getAttribute('src')
      expect(src).not.toBe(before)
      const made = vi.mocked(URL.createObjectURL).mock
      expect(made.calls.at(-1)?.[0]).toBe(file)
      expect(src).toBe(made.results.at(-1)?.value)
    })
    expect(within(dialog).getByRole('button', { name: c.field.logoReplace })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b2', logo_path: 'b2/old.png' }),
        expect.objectContaining({ name: 'Нават' }),
        { kind: 'replace', file: { blob: file, ext: 'png' } },
      ),
    )
  })

  it('сохранение не удалось — окно открыто, ошибка видна, выбранный логотип не потерян', async () => {
    api.saveBrand.mockResolvedValueOnce('forbidden')
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Капито')
    const file = png()
    await user.upload(fileInput(dialog), file)
    await shown(dialog)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    expect(await within(dialog).findByText(c.errors.forbidden)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBe(dialog)
    await shown(dialog)
    // Повтор отправляет тот же файл; удачно — окно закрывается.
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.saveBrand).toHaveBeenCalledTimes(2)
    expect(api.saveBrand.mock.calls[1]![2]).toEqual({
      kind: 'replace',
      file: { blob: file, ext: 'png' },
    })
  })

  it('выбрали файл и передумали: у бренда без логотипа сохраняется «без изменений»', async () => {
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Капито')
    await user.upload(fileInput(dialog), png())
    await shown(dialog)
    await user.click(within(dialog).getByRole('button', { name: c.field.logoRemove }))
    expect(within(dialog).getByText(c.field.logoNone)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b1', logo_path: null }),
        expect.anything(),
        { kind: 'keep' },
      ),
    )
  })

  it('новый бренд сразу с логотипом', async () => {
    open('/admin/locations?tab=brands')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: c.add.brands }))
    const dialog = await screen.findByRole('dialog', { name: c.add.brands })
    expect(within(dialog).getByText(c.field.logoNone)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText(c.field.name), 'Скайберри')
    const file = png()
    await user.upload(fileInput(dialog), file)
    await shown(dialog)
    await user.click(within(dialog).getByRole('button', { name: c.save }))
    await waitFor(() =>
      expect(api.saveBrand).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ name: 'Скайберри' }),
        { kind: 'replace', file: { blob: file, ext: 'png' } },
      ),
    )
  })

  it('удалить бренд — вместе с логотипом', async () => {
    withCatalog((data) => {
      data.locations = data.locations.filter((l) => l.brand_id !== 'b2')
    })
    open('/admin/locations?tab=brands')
    const { user, dialog } = await editDialog('Нават')
    await user.click(within(dialog).getByRole('button', { name: c.delete }))
    await user.click(within(dialog).getByRole('button', { name: c.deleteSure }))
    await waitFor(() =>
      expect(api.deleteBrand).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b2', logo_path: 'b2/old.png' }),
      ),
    )
  })
})
