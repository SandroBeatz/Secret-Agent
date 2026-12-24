import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../i18n/ru'
import type {
  BrandRef,
  FullSection,
  QuestionnaireDetail,
  QuestionnaireSummary,
} from '../../lib/questionnaires'
import { QuestionnairePage } from './QuestionnairePage'
import { QuestionnairesPage } from './QuestionnairesPage'

const api = vi.hoisted(() => ({
  loadQuestionnaires: vi.fn(),
  loadQuestionnaire: vi.fn(),
  loadVersionContent: vi.fn(),
  createQuestionnaire: vi.fn(),
  editQuestionnaire: vi.fn(),
  assignBrands: vi.fn(),
}))

vi.mock('../../lib/questionnaires', async (original) => ({
  ...(await original<typeof import('../../lib/questionnaires')>()),
  ...api,
}))
vi.mock('../../lib/media', () => ({ usePhone: () => false }))

const qn = ru.questionnaires

const NAVAT: QuestionnaireSummary = {
  id: 'q1',
  name: 'Нават — основной',
  copiedFrom: null,
  published: {
    id: 'v3',
    questionnaire_id: 'q1',
    number: 3,
    status: 'published',
    published_at: '2027-01-20T06:00:00Z',
  },
  effectiveFrom: new Date('2027-01-31T18:00:00Z'),
  draft: null,
  brands: ['Нават'],
  pendingBrands: [],
  stats: { sections: 7, questions: 56, max: 200 },
}

const SKY: QuestionnaireSummary = {
  id: 'q2',
  name: 'Скайберри',
  copiedFrom: 'Капито и Скайберри',
  published: null,
  effectiveFrom: null,
  draft: { id: 'd1', questionnaire_id: 'q2', number: 1, status: 'draft', published_at: null },
  brands: [],
  pendingBrands: ['Скайберри'],
  stats: { sections: 7, questions: 52, max: 190 },
}

const BRANDS: BrandRef[] = [
  { id: 'b1', name: 'Нават', questionnaire_id: 'q1', next_questionnaire_id: null },
  { id: 'b2', name: 'Капито', questionnaire_id: null, next_questionnaire_id: null },
  { id: 'b3', name: 'Скайберри', questionnaire_id: 'q1', next_questionnaire_id: 'q2' },
]

function open(path = '/admin/questionnaires') {
  const router = createMemoryRouter(
    [
      { path: '/admin/questionnaires', element: <QuestionnairesPage /> },
      { path: '/admin/questionnaires/:id', element: <QuestionnairePage /> },
      { path: '/admin/questionnaires/:id/edit', element: <p>конструктор</p> },
    ],
    { initialEntries: [path] },
  )
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  api.loadQuestionnaires.mockResolvedValue({
    data: { list: [NAVAT, SKY], brands: BRANDS },
    error: null,
  })
})

describe('список опросников', () => {
  it('карточки: статус, версия с датой, бренды, числа', async () => {
    open()
    const navat = await screen.findByRole('article', { name: 'Нават — основной' })
    expect(within(navat).getByText(qn.status.published)).toBeInTheDocument()
    expect(within(navat).getByText('Версия 3 · с 1 февраля 2027 г.')).toBeInTheDocument()
    expect(within(navat).getByText('Бренды: Нават')).toBeInTheDocument()
    expect(within(navat).getByText('56')).toBeInTheDocument()
    expect(within(navat).getByText('200')).toBeInTheDocument()

    const sky = screen.getByRole('article', { name: 'Скайберри' })
    expect(within(sky).getByText(qn.status.draft)).toBeInTheDocument()
    expect(within(sky).getByText('Черновик · копия «Капито и Скайберри»')).toBeInTheDocument()
    expect(
      within(sky).getByText('Бренды: не назначен · после публикации: Скайберри'),
    ).toBeInTheDocument()
  })

  it('копия: источник, название, бренды — и переход к новому черновику', async () => {
    api.createQuestionnaire.mockResolvedValue({ data: 'q9', error: null })
    api.loadQuestionnaire.mockReturnValue(new Promise(() => {}))
    const router = open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: qn.createCopy }))
    const dialog = await screen.findByRole('dialog', { name: qn.copyTitle })
    const source = within(dialog).getByRole('group', { name: qn.source })
    const first = within(source).getByRole('radio', { name: 'Нават — основной · v3' })
    expect(first).toBeChecked()
    expect(first).toHaveAccessibleDescription('7 разделов · 56 вопросов · максимум 200')
    const second = within(source).getByRole('radio', { name: 'Скайберри · v1' })
    expect(second).toHaveAccessibleDescription('7 разделов · 52 вопроса · максимум 190')
    // Нажатие на подсказку выбирает вариант: подпись — вся строка.
    await user.click(within(source).getByText('7 разделов · 52 вопроса · максимум 190'))
    expect(second).toBeChecked()

    await user.click(within(dialog).getByRole('button', { name: qn.createDraft }))
    expect(within(dialog).getByText(qn.errors.name_required)).toBeInTheDocument()
    expect(api.createQuestionnaire).not.toHaveBeenCalled()

    await user.type(within(dialog).getByLabelText(qn.name), 'Капито')
    const capito = within(dialog).getByRole('checkbox', { name: 'Капито' })
    expect(capito).toHaveAccessibleDescription(qn.brandFree)
    expect(within(dialog).getByRole('checkbox', { name: 'Нават' })).toHaveAccessibleDescription(
      'сейчас на «Нават — основной»',
    )
    expect(within(dialog).getByRole('checkbox', { name: 'Скайберри' })).toHaveAccessibleDescription(
      'ждёт публикации «Скайберри»',
    )
    await user.click(capito)
    await user.click(within(dialog).getByRole('button', { name: qn.createDraft }))
    expect(api.createQuestionnaire).toHaveBeenCalledWith({
      name: 'Капито',
      sourceVersion: 'd1',
      brandIds: ['b2'],
    })
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/questionnaires/q9'))
  })

  it('«Копия» на карточке подставляет её источник', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Копия: Скайберри' }))
    expect(
      within(await screen.findByRole('dialog')).getByRole('radio', { name: 'Скайберри · v1' }),
    ).toBeChecked()
  })

  it('новый опросник — без источника', async () => {
    api.createQuestionnaire.mockResolvedValue({ data: null, error: 'forbidden' })
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: qn.createNew }))
    const dialog = await screen.findByRole('dialog', { name: qn.newTitle })
    expect(within(dialog).queryByRole('group', { name: qn.source })).not.toBeInTheDocument()
    await user.type(within(dialog).getByLabelText(qn.name), 'Новый')
    await user.click(within(dialog).getByRole('button', { name: qn.createDraft }))
    expect(api.createQuestionnaire).toHaveBeenCalledWith({
      name: 'Новый',
      sourceVersion: undefined,
      brandIds: [],
    })
    expect(await within(dialog).findByText(qn.errors.forbidden)).toBeInTheDocument()
  })

  it('«Редактировать» открывает конструктор', async () => {
    api.editQuestionnaire.mockResolvedValue({ data: 'v4', error: null })
    api.loadQuestionnaire.mockReturnValue(new Promise(() => {}))
    const router = open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Редактировать: Нават — основной' }))
    expect(api.editQuestionnaire).toHaveBeenCalledWith('q1')
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/questionnaires/q1/edit'),
    )
  })

  it('бренды: свои отмечены и не снимаются, новые назначаются', async () => {
    api.assignBrands.mockResolvedValue(null)
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Бренды: Нават — основной' }))
    const dialog = await screen.findByRole('dialog', { name: qn.assignTitle })
    const save = within(dialog).getByRole('button', { name: qn.save })
    expect(save).toBeDisabled()
    const navat = within(dialog).getByRole('checkbox', { name: 'Нават' })
    expect(navat).toBeChecked()
    expect(navat).toBeDisabled()
    await user.click(within(dialog).getByRole('checkbox', { name: 'Капито' }))
    await user.click(save)
    expect(api.assignBrands).toHaveBeenCalledWith('q1', ['b2'])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.loadQuestionnaires).toHaveBeenCalledTimes(2)
  })

  it('бренд на этом опроснике, который ждёт другой, можно выбрать: ожидание отменится', async () => {
    api.assignBrands.mockResolvedValue(null)
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Бренды: Нават — основной' }))
    const dialog = await screen.findByRole('dialog', { name: qn.assignTitle })
    const sky = within(dialog).getByRole('checkbox', { name: 'Скайберри' })
    expect(sky).not.toBeChecked()
    expect(sky).toBeEnabled()
    expect(sky).toHaveAccessibleDescription('ждёт публикации «Скайберри»')
    await user.click(sky)
    await user.click(within(dialog).getByRole('button', { name: qn.save }))
    expect(api.assignBrands).toHaveBeenCalledWith('q1', ['b3'])
  })

  it('ошибка загрузки и пустой список', async () => {
    api.loadQuestionnaires.mockResolvedValueOnce({ data: null, error: 'server' })
    open()
    const user = userEvent.setup()
    expect(await screen.findByText(qn.errors.load)).toBeInTheDocument()
    api.loadQuestionnaires.mockResolvedValueOnce({ data: { list: [], brands: [] }, error: null })
    await user.click(screen.getByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByText(qn.empty)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: qn.createCopy })).toBeDisabled()
  })
})

const DETAIL: QuestionnaireDetail = {
  id: 'q1',
  name: 'Нават — основной',
  versions: [
    { id: 'v4', questionnaire_id: 'q1', number: 4, status: 'draft', published_at: null },
    {
      id: 'v3',
      questionnaire_id: 'q1',
      number: 3,
      status: 'published',
      published_at: '2027-01-20T06:00:00Z',
    },
    {
      id: 'v1',
      questionnaire_id: 'q1',
      number: 1,
      status: 'published',
      published_at: '2026-12-02T06:00:00Z',
    },
  ],
  brands: ['Нават'],
  pendingBrands: [],
  categories: [
    { id: 'c1', code: 'СО', name: 'Система обслуживания' },
    { id: 'c2', code: 'СУ', name: 'Система уборки' },
  ],
}

const CONTENT: FullSection[] = [
  {
    id: 's1',
    title: 'Обслуживание',
    position: 1,
    questions: [
      {
        id: 'x1',
        section_id: 's1',
        category_id: 'c1',
        text: 'Подача меню',
        hints: ['Меню подают в течение 5 минут'],
        not_applicable: 'exclude',
        photo: 'none',
        note_required_below: 3,
        show_if_question_id: null,
        show_if_option_ids: null,
        position: 1,
        question_options: [
          { id: 'o1', points: 0, label: 'Не подали', position: 1 },
          { id: 'o2', points: 5, label: 'С рекомендацией', position: 2 },
        ],
      },
      {
        id: 'x2',
        section_id: 's1',
        category_id: 'c1',
        text: 'Меню позже 10 минут',
        hints: [],
        not_applicable: 'forbidden',
        photo: 'required',
        note_required_below: null,
        show_if_question_id: 'x1',
        show_if_option_ids: ['o1'],
        position: 2,
        question_options: [
          { id: 'o3', points: 0, label: 'Нет', position: 1 },
          { id: 'o4', points: -5, label: 'Да', position: 2 },
        ],
      },
    ],
  },
  {
    id: 's2',
    title: 'Туалетные комнаты',
    position: 2,
    questions: [
      {
        id: 'x3',
        section_id: 's2',
        category_id: 'c2',
        text: 'Чистота зеркал',
        hints: [],
        not_applicable: 'max',
        photo: 'low_score',
        note_required_below: null,
        show_if_question_id: null,
        show_if_option_ids: null,
        position: 1,
        question_options: [
          { id: 'o5', points: 0, label: 'Грязно', position: 1 },
          { id: 'o6', points: 3, label: 'Чисто', position: 2 },
        ],
      },
    ],
  },
]

describe('просмотр опросника', () => {
  beforeEach(() => {
    api.loadQuestionnaire.mockResolvedValue({ data: DETAIL, error: null })
    api.loadVersionContent.mockResolvedValue({ data: CONTENT, error: null })
  })

  it('подписи версий зависят от сегодняшнего дня', async () => {
    // Подменяем только часы: таймеры настоящие, user-event и ожидания работают как обычно.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2027-03-01T06:00:00Z'))
      open('/admin/questionnaires/q1')
      const select = await screen.findByLabelText(qn.detail.version)
      expect(within(select).getByRole('option', { name: /Версия 3/ })).toHaveTextContent(
        'Версия 3 · действует с 1 февраля 2027 г.',
      )
      expect(within(select).getByRole('option', { name: /Версия 1/ })).toHaveTextContent(
        'Версия 1 · действовала с 2 декабря 2026 г. до 1 февраля 2027 г.',
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('по умолчанию — последняя опубликованная версия: разделы, вопросы, правила, максимумы', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-23T06:00:00Z'))
    open('/admin/questionnaires/q1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Нават — основной' }))
    const select = screen.getByLabelText(qn.detail.version)
    expect(select).toHaveValue('v3')
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'Версия 4 · черновик',
      'Версия 3 · начнёт действовать 1 февраля 2027 г.',
      'Версия 1 · действует с 2 декабря 2026 г.',
    ])
    vi.useRealTimers()
    expect(api.loadVersionContent).toHaveBeenCalledWith('v3')
    expect(await screen.findByText('Максимум: 8')).toBeInTheDocument()
    expect(screen.getByText('СО · 5')).toBeInTheDocument()
    expect(screen.getByText('СУ · 3')).toBeInTheDocument()

    const service = screen.getByRole('region', { name: '1. Обслуживание' })
    expect(within(service).getByText('2 вопроса · максимум 5')).toBeInTheDocument()
    expect(within(service).getByText('5 — С рекомендацией')).toBeInTheDocument()
    expect(within(service).getByText('−5 — Да · штраф')).toBeInTheDocument()
    expect(within(service).getByText(qn.detail.naExclude)).toBeInTheDocument()
    expect(within(service).getByText('Примечание, если меньше 3')).toBeInTheDocument()
    expect(within(service).getByText(qn.detail.photoRequired)).toBeInTheDocument()
    expect(
      within(service).getByText('Показывается, если в «Подача меню» выбрано: Не подали'),
    ).toBeInTheDocument()
    expect(within(service).getByText(/Меню подают в течение 5 минут/)).toBeInTheDocument()
    expect(screen.getByText(/Опубликованную версию не изменить/)).toBeInTheDocument()
  })

  it('любую версию можно открыть: черновик с пометкой', async () => {
    const router = open('/admin/questionnaires/q1')
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText(qn.detail.version), 'v4')
    expect(router.state.location.search).toBe('?v=v4')
    await waitFor(() => expect(api.loadVersionContent).toHaveBeenLastCalledWith('v4'))
    expect(screen.getByText(qn.detail.draftNote)).toBeInTheDocument()
  })

  it('«Редактировать» на просмотре открывает конструктор', async () => {
    api.editQuestionnaire.mockResolvedValue({ data: 'v4', error: null })
    const router = open('/admin/questionnaires/q1')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: qn.edit }))
    expect(api.editQuestionnaire).toHaveBeenCalledWith('q1')
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/questionnaires/q1/edit'),
    )
  })

  it('нет такого опросника', async () => {
    api.loadQuestionnaire.mockResolvedValue({ data: null, error: 'not_found' })
    open('/admin/questionnaires/zz')
    expect(
      await screen.findByRole('heading', { level: 1, name: qn.detail.notFound }),
    ).toBeInTheDocument()
    expect(screen.getByText(qn.detail.notFoundText)).toBeInTheDocument()
  })

  it('«Повторить» после сбоя загрузки версии загружает её снова', async () => {
    api.loadVersionContent.mockResolvedValueOnce({ data: null, error: 'network' })
    open('/admin/questionnaires/q1?v=v3')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: ru.ui.retry }))
    expect(await screen.findByText('Максимум: 8')).toBeInTheDocument()
    expect(api.loadVersionContent).toHaveBeenCalledTimes(2)
  })

  it('пустая версия', async () => {
    api.loadVersionContent.mockResolvedValue({ data: [], error: null })
    open('/admin/questionnaires/q1')
    expect(await screen.findByText(qn.detail.empty)).toBeInTheDocument()
  })
})
