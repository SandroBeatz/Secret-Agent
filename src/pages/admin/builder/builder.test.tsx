import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ru } from '../../../i18n/ru'
import { getQueryClient, queryKeys } from '../../../lib/query'
import type { FullSection, QuestionnaireDetail } from '../../../lib/questionnaires'
import { BuilderPage } from './BuilderPage'

const api = vi.hoisted(() => ({
  loadQuestionnaire: vi.fn(),
  loadVersionContent: vi.fn(),
  editQuestionnaire: vi.fn(),
  saveVersionContent: vi.fn(),
  publishVersion: vi.fn(),
  discardDraft: vi.fn(),
}))
const phone = vi.hoisted(() => ({ value: false }))

vi.mock('../../../lib/questionnaires', async (original) => ({
  ...(await original<typeof import('../../../lib/questionnaires')>()),
  ...api,
}))
vi.mock('../../../lib/media', () => ({ useNarrow: () => phone.value }))

const b = ru.questionnaires.builder

const DETAIL: QuestionnaireDetail = {
  id: 'q1',
  name: 'Нават — основной',
  versions: [
    { id: 'v2', questionnaire_id: 'q1', number: 2, status: 'draft', published_at: null },
    {
      id: 'v1',
      questionnaire_id: 'q1',
      number: 1,
      status: 'published',
      published_at: '2026-12-01T06:00:00Z',
    },
  ],
  brands: ['Нават'],
  pendingBrands: [],
  categories: [
    { id: 'k1', code: 'СО', name: 'Обслуживание' },
    { id: 'k2', code: 'СУ', name: 'Уборка' },
  ],
}

const question = (
  id: string,
  text: string,
  options: [string, number, string][],
  patch: Partial<FullSection['questions'][number]> = {},
) => ({
  id,
  section_id: 's1',
  category_id: 'k1',
  text,
  hints: [],
  not_applicable: 'forbidden' as const,
  photo: 'none' as const,
  note_required_below: null,
  show_if_question_id: null,
  show_if_option_ids: null,
  position: 0,
  question_options: options.map(([oid, points, label], i) => ({
    id: oid,
    points,
    label,
    position: i,
  })),
  ...patch,
})

const CONTENT: FullSection[] = [
  {
    id: 's1',
    title: 'Входная группа',
    position: 0,
    questions: [
      question('x1', 'Есть детская комната', [
        ['o1', 3, 'Да'],
        ['o2', 0, 'Нет'],
      ]),
      question('x2', 'Чисто в детской', [['o3', 2, '']], {
        show_if_question_id: 'x1',
        show_if_option_ids: ['o1'],
      }),
    ],
  },
  {
    id: 's2',
    title: 'Зал',
    position: 1,
    questions: [question('x3', 'Встретили', [['o4', 5, '']])],
  },
]

function open(path = '/admin/questionnaires/q1/edit') {
  const router = createMemoryRouter(
    [
      { path: '/admin/questionnaires/:id/edit', element: <BuilderPage /> },
      { path: '/admin/questionnaires/:id', element: <p>просмотр</p> },
    ],
    { initialEntries: [path] },
  )
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  phone.value = false
  for (const fn of Object.values(api)) fn.mockReset()
  api.loadQuestionnaire.mockResolvedValue({ data: DETAIL, error: null })
  api.loadVersionContent.mockResolvedValue({ data: CONTENT, error: null })
  api.saveVersionContent.mockResolvedValue(null)
  api.publishVersion.mockResolvedValue(null)
  api.discardDraft.mockResolvedValue(null)
})

/** Общий максимум версии в правой колонке. */
const maximum = () =>
  within(screen.getByRole('complementary', { name: b.totals })).getByText(b.maximum).parentElement!

const lastSaved = () =>
  api.saveVersionContent.mock.calls.at(-1)![1] as {
    title: string
    questions: { text: string; show_if_question_id: string | null; options: { points: number }[] }[]
  }[]

describe('конструктор', () => {
  it('черновик: разделы, вопросы, максимумы без условных', async () => {
    open()
    expect(await screen.findByRole('heading', { level: 1, name: 'Версия 2 · черновик' }))
    expect(api.loadVersionContent).toHaveBeenCalledWith('v2')
    const sections = screen.getByRole('navigation', { name: b.sections })
    expect(within(sections).getAllByRole('button', { name: /^Переместить/ })).toHaveLength(2)
    expect(screen.getByLabelText(b.sectionTitle)).toHaveValue('Входная группа')
    expect(screen.getByText('2 вопроса · максимум 3')).toBeInTheDocument()
    // 3 за детскую + 5 за зал; условный вопрос в максимум не входит.
    expect(maximum()).toHaveTextContent('8')
    expect(screen.getByRole('button', { name: /Опубликовать с/ })).toBeInTheDocument()
  })

  it('правка вопроса уходит в автосохранение, максимумы пересчитываются сразу', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Есть детская комната' }))
    const points = screen.getByLabelText('Балл варианта 1')
    await user.clear(points)
    await user.type(points, '7')
    expect(maximum()).toHaveTextContent('12')
    expect(screen.getByText(b.unsaved)).toBeInTheDocument()
    await waitFor(() => expect(api.saveVersionContent).toHaveBeenCalled(), { timeout: 3000 })
    expect(api.saveVersionContent.mock.calls.at(-1)![0]).toBe('v2')
    expect(lastSaved()[0]!.questions[0]!.options[0]!.points).toBe(7)
    expect(await screen.findByText(b.saved)).toBeInTheDocument()
  })

  it('штраф вводится со знаком минус', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Есть детская комната' }))
    const points = screen.getByLabelText('Балл варианта 2')
    await user.clear(points)
    await user.type(points, '-5')
    expect(points).toHaveValue('-5')
    expect(points).toHaveClass('points-penalty')
  })

  it('новый вопрос: открыт, шкала 0–3; пресет «Да / Нет»', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: `${b.addQuestion}` }))
    const text = screen.getByLabelText(b.text)
    await user.type(text, 'Новый')
    expect(screen.getByRole('button', { name: b.preset.zeroToThree })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: b.preset.yesNo }))
    expect(screen.getByLabelText('Подпись варианта 1')).toHaveValue('Да')
    expect(screen.getByLabelText('Подпись варианта 2')).toHaveValue('Нет')
    expect(screen.queryByLabelText('Подпись варианта 3')).not.toBeInTheDocument()
  })

  it('перестановка стрелками с ручки', async () => {
    open()
    const user = userEvent.setup()
    const handle = await screen.findByRole('button', { name: 'Переместить: Есть детская комната' })
    handle.focus()
    await user.keyboard('{ArrowDown}')
    const rows = screen.getAllByRole('button', { name: /^(Есть детская комната|Чисто в детской)$/ })
    expect(rows.map((r) => r.textContent)).toEqual(['Чисто в детской', 'Есть детская комната'])
    expect(screen.getByText('Есть детская комната: место 2 из 2')).toBeInTheDocument()
    await waitFor(() => expect(handle).toHaveFocus())
  })

  it('удалённый вопрос ломает условие зависимого, публиковать нельзя', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Есть детская комната' }))
    await user.click(screen.getByRole('button', { name: b.removeQuestion }))
    await user.click(screen.getByRole('button', { name: b.remove }))
    await user.click(screen.getByRole('button', { name: 'Чисто в детской' }))
    expect(screen.getByLabelText(b.showIf)).toHaveAccessibleDescription(b.brokenCondition)

    await user.click(screen.getByRole('button', { name: /Опубликовать с/ }))
    const dialog = await screen.findByRole('dialog', { name: b.problemsTitle })
    expect(
      within(dialog).getByText('Условие вопроса 1 ссылается на удалённый вопрос или вариант'),
    ).toBeInTheDocument()
    expect(api.publishVersion).not.toHaveBeenCalled()

    // «Всегда» чинит условие.
    await user.click(within(dialog).getByRole('button', { name: b.goTo }))
    await user.selectOptions(screen.getByLabelText(b.showIf), '')
    await user.click(screen.getByRole('button', { name: /Опубликовать с/ }))
    expect(
      await screen.findByRole('dialog', { name: 'Опубликовать версию 2?' }),
    ).toBeInTheDocument()
  })

  it('условие: выбрать вопрос и варианты', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /2\. Зал/ }))
    await user.click(screen.getByRole('button', { name: 'Встретили' }))
    await user.selectOptions(screen.getByLabelText(b.showIf), 'x1')
    const group = screen.getByRole('group', { name: b.showIfOptions })
    await user.click(within(group).getByRole('checkbox', { name: 'Нет · 0' }))
    // Зал стал условным: из максимума ушли 5.
    expect(maximum()).toHaveTextContent('3')
    await waitFor(() => expect(api.saveVersionContent).toHaveBeenCalled(), { timeout: 3000 })
    expect(lastSaved()[1]!.questions[0]!.show_if_question_id).toBe('x1')
  })

  it('пустые раздел и текст — в списке проблем, «Перейти» ведёт к ним', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: b.addSection }))
    await waitFor(() => expect(screen.getByLabelText(b.sectionTitle)).toHaveFocus())
    await user.click(screen.getByRole('button', { name: b.addQuestion }))
    await user.click(screen.getByRole('button', { name: /Опубликовать с/ }))
    const dialog = await screen.findByRole('dialog', { name: b.problemsTitle })
    expect(within(dialog).getByText('У раздела 3 нет названия')).toBeInTheDocument()
    expect(within(dialog).getByText('У вопроса 4 нет текста')).toBeInTheDocument()
    await user.click(within(dialog).getAllByRole('button', { name: b.goTo })[1]!)
    expect(screen.getByLabelText(b.text)).toHaveAccessibleDescription('У вопроса 4 нет текста')
    // Пометки появились и в списке разделов.
    expect(screen.getAllByRole('img', { name: b.problemMark }).length).toBeGreaterThan(0)
  })

  it('публикация: сначала сохраняет, потом публикует и открывает просмотр', async () => {
    const router = open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /2\. Зал/ }))
    await user.click(screen.getByRole('button', { name: 'Встретили' }))
    await user.type(screen.getByLabelText(b.text), '!')
    await user.click(screen.getByRole('button', { name: /Опубликовать с/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Опубликовать версию 2?' })
    expect(dialog).toHaveAccessibleDescription(/Задания текущего периода/)
    await user.click(within(dialog).getByRole('button', { name: b.publishConfirm }))
    await waitFor(() => expect(api.publishVersion).toHaveBeenCalledWith('v2'))
    expect(lastSaved()[1]!.questions[0]!.text).toBe('Встретили!')
    expect(api.saveVersionContent.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      api.publishVersion.mock.invocationCallOrder[0]!,
    )
    await waitFor(() => expect(router.state.location.search).toBe('?v=v2'))
  })

  it('публикация не прошла — ошибка в окне, черновик остаётся', async () => {
    api.publishVersion.mockResolvedValue('invalid')
    const router = open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Опубликовать с/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Опубликовать версию 2?' })
    await user.click(within(dialog).getByRole('button', { name: b.publishConfirm }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      ru.questionnaires.errors.invalid,
    )
    expect(router.state.location.pathname).toBe('/admin/questionnaires/q1/edit')
  })

  it('первая публикация — без даты', async () => {
    api.loadQuestionnaire.mockResolvedValue({
      data: { ...DETAIL, versions: [DETAIL.versions[0]!] },
      error: null,
    })
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: b.publish }))
    expect(
      await screen.findByRole('dialog', { name: 'Опубликовать версию 2?' }),
    ).toHaveAccessibleDescription(b.publishFirst)
  })

  it('сохранение не прошло — видно и можно повторить', async () => {
    api.saveVersionContent.mockResolvedValueOnce('network')
    open()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(b.sectionTitle), '!')
    expect(await screen.findByText(b.saveFailed, { exact: false }, { timeout: 3000 }))
    await user.click(screen.getByRole('button', { name: b.retrySave }))
    expect(await screen.findByText(b.saved)).toBeInTheDocument()
    expect(lastSaved()[0]!.title).toBe('Входная группа!')
  })

  it('«Отменить» удаляет черновик после подтверждения', async () => {
    const router = open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: b.discard }))
    const dialog = await screen.findByRole('dialog', { name: b.discardTitle })
    await user.click(within(dialog).getByRole('button', { name: b.discardConfirm }))
    expect(api.discardDraft).toHaveBeenCalledWith('v2')
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/questionnaires/q1'))
  })

  it('удаление раздела — с подтверждением, выбор переходит на соседний', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /2\. Зал/ }))
    await user.click(screen.getByRole('button', { name: b.removeSection }))
    const dialog = await screen.findByRole('dialog', { name: 'Удалить раздел «Зал»?' })
    expect(dialog).toHaveAccessibleDescription('Вместе с ним удалится 1 вопрос.')
    await user.click(within(dialog).getByRole('button', { name: b.remove }))
    expect(screen.getByLabelText(b.sectionTitle)).toHaveValue('Входная группа')
    expect(screen.queryByRole('button', { name: /2\. Зал/ })).not.toBeInTheDocument()
  })

  it('предпросмотр: условный вопрос появляется по ответу, баллы считаются', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: b.preview }))
    const dialog = await screen.findByRole('dialog', { name: b.previewTitle })
    expect(within(dialog).getByText('Набрано 0 из 8')).toBeInTheDocument()
    expect(within(dialog).queryByText(/Чисто в детской/)).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('radio', { name: '3 — Да' }))
    expect(within(dialog).getByText(/Чисто в детской/)).toBeInTheDocument()
    expect(within(dialog).getByText('Набрано 3 из 10')).toBeInTheDocument()
  })

  it('черновика нет — можно начать новую версию', async () => {
    api.loadQuestionnaire
      .mockResolvedValueOnce({ data: { ...DETAIL, versions: [DETAIL.versions[1]!] }, error: null })
      .mockResolvedValue({ data: DETAIL, error: null })
    api.editQuestionnaire.mockResolvedValue({ data: 'v2', error: null })
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: b.startDraft }))
    expect(api.editQuestionnaire).toHaveBeenCalledWith('q1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Версия 2 · черновик' }))
  })

  it('нет такого опросника', async () => {
    api.loadQuestionnaire.mockResolvedValue({ data: null, error: 'not_found' })
    open()
    expect(
      await screen.findByRole('heading', { level: 1, name: ru.questionnaires.detail.notFound }),
    ).toBeInTheDocument()
  })

  it('фокус: новый вопрос — в его текст, после предпросмотра — на кнопку предпросмотра', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: b.addQuestion }))
    await waitFor(() => expect(screen.getByLabelText(b.text)).toHaveFocus())
    await user.click(screen.getByRole('button', { name: b.preview }))
    const dialog = await screen.findByRole('dialog', { name: b.previewTitle })
    await user.click(within(dialog).getByRole('button', { name: b.close }))
    await waitFor(() => expect(screen.getByRole('button', { name: b.preview })).toHaveFocus())
  })

  it('поле балла не принимает буквы и больше четырёх цифр', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Есть детская комната' }))
    const points = screen.getByLabelText('Балл варианта 1')
    await user.clear(points)
    await user.type(points, 'a12345')
    expect(points).toHaveValue('1234')
  })

  it('условие без выбранных вариантов — понятная ошибка', async () => {
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /2\. Зал/ }))
    await user.click(screen.getByRole('button', { name: 'Встретили' }))
    await user.selectOptions(screen.getByLabelText(b.showIf), 'x1')
    await user.click(screen.getByRole('button', { name: /Опубликовать с/ }))
    const dialog = await screen.findByRole('dialog', { name: b.problemsTitle })
    expect(within(dialog).getByText('У условия вопроса 3 не выбраны варианты')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: b.goTo }))
    await waitFor(() => expect(screen.getByLabelText(b.showIf)).toHaveFocus())
  })

  it('на телефоне — только ссылка на просмотр', async () => {
    phone.value = true
    open()
    expect(screen.getByRole('heading', { level: 1, name: b.phoneTitle })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: b.toView })).toHaveAttribute(
      'href',
      '/admin/questionnaires/q1',
    )
  })

  it.each([
    ['network', ru.questionnaires.errors.network],
    ['published', ru.questionnaires.errors.published],
  ] as const)(
    'сохранение перед публикацией не прошло (%s) — не публикует и показывает ошибку сохранения',
    async (code, text) => {
      api.saveVersionContent.mockResolvedValue(code)
      const router = open()
      const user = userEvent.setup()
      // Правка и сразу публикация, не дожидаясь паузы автосохранения.
      await user.type(await screen.findByLabelText(b.sectionTitle), '!')
      await user.click(screen.getByRole('button', { name: /Опубликовать с/ }))
      const dialog = await screen.findByRole('dialog', { name: 'Опубликовать версию 2?' })
      await user.click(within(dialog).getByRole('button', { name: b.publishConfirm }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(text)
      expect(api.saveVersionContent).toHaveBeenCalled()
      expect(api.publishVersion).not.toHaveBeenCalled()
      expect(router.state.location.pathname).toBe('/admin/questionnaires/q1/edit')
    },
  )

  it('правка во время идущего сохранения уходит до публикации', async () => {
    let release!: () => void
    api.saveVersionContent.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(null))),
    )
    open()
    const user = userEvent.setup()
    const title = await screen.findByLabelText(b.sectionTitle)
    await user.type(title, '1')
    await waitFor(() => expect(api.saveVersionContent).toHaveBeenCalledTimes(1), { timeout: 3000 })
    // Первое сохранение висит; дописываем и публикуем.
    await user.type(title, '2')
    await user.click(screen.getByRole('button', { name: /Опубликовать с/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Опубликовать версию 2?' })
    await user.click(within(dialog).getByRole('button', { name: b.publishConfirm }))
    expect(api.publishVersion).not.toHaveBeenCalled()
    release()
    await waitFor(() => expect(api.publishVersion).toHaveBeenCalledWith('v2'))
    expect(lastSaved()[0]!.title).toBe('Входная группа12')
    expect(api.saveVersionContent.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      api.publishVersion.mock.invocationCallOrder[0]!,
    )
  })
})

describe('конструктор и кэш запросов', () => {
  it('черновик из кэша не открывается: конструктор ждёт ответа базы', async () => {
    // Просмотр опросника прочитал черновик раньше, а автосохранение с тех пор его изменило.
    const client = getQueryClient()
    client.setQueryData(queryKeys.questionnaires.detail('q1'), DETAIL)
    client.setQueryData(queryKeys.questionnaires.version('v2'), [
      { ...CONTENT[0]!, title: 'Старое название' },
    ])
    let answer: (value: unknown) => void = () => {}
    api.loadVersionContent.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    open()
    await waitFor(() => expect(api.loadVersionContent).toHaveBeenCalledWith('v2'))
    expect(screen.queryByLabelText(b.sectionTitle)).toBeNull()
    expect(screen.queryByDisplayValue('Старое название')).toBeNull()
    answer({ data: CONTENT, error: null })
    expect(await screen.findByLabelText(b.sectionTitle)).toHaveValue('Входная группа')
  })

  it('свежий ответ с ошибкой — ошибка, а не черновик из кэша', async () => {
    getQueryClient().setQueryData(queryKeys.questionnaires.detail('q1'), DETAIL)
    getQueryClient().setQueryData(queryKeys.questionnaires.version('v2'), CONTENT)
    api.loadVersionContent.mockResolvedValue({ data: null, error: 'server' })
    open()
    expect(await screen.findByText(ru.questionnaires.errors.load)).toBeInTheDocument()
    expect(screen.queryByLabelText(b.sectionTitle)).toBeNull()
  })

  it('открытый конструктор не пропадает, если перечитывание потом не удалось', async () => {
    open()
    const user = userEvent.setup()
    const title = await screen.findByLabelText(b.sectionTitle)
    await user.type(title, '!')
    // Например, сохранение с прошлого захода дошло и пометило опросник: ответ — сбой сети.
    api.loadQuestionnaire.mockResolvedValue({ data: null, error: 'network' })
    api.loadVersionContent.mockResolvedValue({ data: null, error: 'network' })
    await act(async () => {
      await getQueryClient().invalidateQueries({ queryKey: queryKeys.questionnaires.all })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(api.loadVersionContent).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText(b.sectionTitle)).toHaveValue('Входная группа!')
    expect(screen.queryByText(ru.questionnaires.errors.network)).toBeNull()
  })

  it('автосохранение помечает просмотр и список опросников устаревшими', async () => {
    const client = getQueryClient()
    client.setQueryData(queryKeys.questionnaires.list(), [])
    open()
    const user = userEvent.setup()
    const title = await screen.findByLabelText(b.sectionTitle)
    await user.type(title, '!')
    await waitFor(() => expect(api.saveVersionContent).toHaveBeenCalled(), { timeout: 3000 })
    await waitFor(() =>
      expect(client.getQueryState(queryKeys.questionnaires.list())?.isInvalidated).toBe(true),
    )
    // Сам конструктор после сохранения не перечитывается: правки живут на экране.
    expect(api.loadVersionContent).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText(b.sectionTitle)).toHaveValue('Входная группа!')
  })
})

describe('конструктор и кэш: уход с экрана и публикация (tester, PR #114)', () => {
  it('ушли до автосохранения: правка сохраняется, и только после этого просмотр устаревает', async () => {
    const client = getQueryClient()
    const router = open()
    const user = userEvent.setup()
    const title = await screen.findByLabelText(b.sectionTitle)
    let saved: (value: unknown) => void = () => {}
    api.saveVersionContent.mockReturnValue(new Promise((resolve) => (saved = resolve)))
    await user.type(title, '?')
    // Ушли раньше паузы автосохранения: сохранение уходит при уходе с экрана.
    await act(() => router.navigate('/admin/questionnaires/q1'))
    expect(api.saveVersionContent).toHaveBeenCalledTimes(1)
    expect(lastSaved()[0]!.title).toBe('Входная группа?')
    client.setQueryData(queryKeys.questionnaires.detail('q1'), DETAIL)
    // Пока сохранение не дошло, просмотр, прочитавший черновик, не помечается.
    expect(client.getQueryState(queryKeys.questionnaires.detail('q1'))?.isInvalidated).toBe(false)
    await act(async () => saved(null))
    await waitFor(() =>
      expect(client.getQueryState(queryKeys.questionnaires.detail('q1'))?.isInvalidated).toBe(true),
    )
  })

  it('публикация помечает список и просмотр опросника устаревшими', async () => {
    const client = getQueryClient()
    client.setQueryData(queryKeys.questionnaires.list(), [])
    const router = open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Опубликовать с/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Опубликовать версию 2?' })
    await user.click(within(dialog).getByRole('button', { name: b.publishConfirm }))
    await waitFor(() => expect(router.state.location.search).toBe('?v=v2'))
    expect(client.getQueryState(queryKeys.questionnaires.list())?.isInvalidated).toBe(true)
  })
})
