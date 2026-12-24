import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { serverVisits, signInAs } from './supabase'

// Проверка отчёта куратором (#24). Данные отчёта подставляет сам тест: маршруты,
// заведённые после signInAs, перехватывают запросы раньше общего макета.

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const base = {
  brand_name: 'Нават',
  address: 'Ахунбаева, 129',
  city_name: 'Бишкек',
  agent_name: 'Арсен М.',
  curator_name: 'Айгерим',
  period_starts_on: '2026-02-01',
  period_ends_on: '2026-02-15',
  score_points: 6,
  score_max: 8,
  check_limit: 2000,
  return_comment: null,
  updated_at: '2026-02-07T15:02:00Z',
}

function fakeReview(page: Page) {
  const state = {
    queue: [
      {
        ...base,
        id: 't1',
        status: 'curator_review',
        submitted_at: '2026-02-07T15:02:00Z',
        receipt_amount: 2340,
        returns: 0,
      },
      {
        ...base,
        id: 't2',
        status: 'curator_review',
        brand_name: 'Капито',
        submitted_at: '2026-02-06T16:15:00Z',
        receipt_amount: 1860,
        returns: 1,
      },
      {
        ...base,
        id: 't3',
        status: 'admin_review',
        brand_name: 'Скайберри',
        submitted_at: '2026-02-05T13:30:00Z',
        receipt_amount: 1990,
        returns: 0,
      },
    ] as Record<string, unknown>[],
    returned: null as null | Record<string, unknown>,
    failReturn: false,
    approved: [] as string[],
  }
  const report = {
    id: 'r1',
    questionnaire_version_id: 'v1',
    waiter_name: 'Эрмек',
    visit_started_at: '2026-02-07T13:10:00Z',
    visit_ended_at: '2026-02-07T14:25:00Z',
    guests: 2,
    review: 'Хорошо, но долго ждали напитки.',
    receipt_amount: 2340,
    receipt_path: null,
    score_points: 6,
    score_max: 8,
    score_details: {
      byCategory: {
        c1: { points: 3, max: 3, percent: 100 },
        c2: { points: 3, max: 5, percent: 60 },
      },
    },
    submitted_at: '2026-02-07T15:02:00Z',
    // Отметки времени (#43): напитки через 18 минут после заказа.
    time_marks: {
      seated: '2026-02-07T13:12:00Z',
      order: '2026-02-07T13:20:00Z',
      drinks: '2026-02-07T13:38:00Z',
    },
  }
  void page.route('**/rest/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/rest/v1/', '')
    const body = () => JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
    const id = (url.searchParams.get('id') ?? url.searchParams.get('assignment_id') ?? '').replace(
      'eq.',
      '',
    )
    switch (path) {
      case 'rpc/review_queue': {
        const task = body().task as string | undefined
        return json(route, task ? state.queue.filter((q) => q.id === task) : state.queue)
      }
      case 'rpc/assignment_history':
        return json(route, [
          {
            created_at: '2026-02-01T04:00:00Z',
            actor_name: 'Айгерим',
            from_value: 'planned',
            to_value: 'assigned',
            comment: null,
          },
          {
            created_at: '2026-02-07T15:02:00Z',
            actor_name: 'Арсен М.',
            from_value: 'in_progress',
            to_value: 'curator_review',
            comment: null,
          },
        ])
      case 'rpc/return_report': {
        if (state.failReturn) {
          state.failReturn = false
          return json(route, { message: 'unavailable' }, 503)
        }
        const b = body()
        state.returned = b
        const task = state.queue.find((q) => q.id === b.assignment)!
        task.status = 'returned'
        return json(route, 'returned')
      }
      case 'rpc/change_assignment': {
        const b = body()
        const next = {
          curator_approve: 'admin_review',
          admin_approve: 'approved',
          admin_return: 'curator_review',
        }[b.action as string]!
        state.approved.push(b.assignment as string)
        const task = state.queue.find((q) => q.id === b.assignment)!
        task.status = next
        if (b.action === 'admin_return')
          Object.assign(task, { admin_returned: true, return_comment: b.comment })
        return json(route, next)
      }
      case 'reports':
        return json(route, id ? report : null)
      case 'sections':
        return json(route, [{ id: 's1', title: 'Обслуживание', position: 1 }])
      case 'questions':
        return json(route, [
          {
            id: 'q1',
            section_id: 's1',
            category_id: 'c1',
            text: 'Официант поприветствовал',
            hints: [],
            not_applicable: 'forbidden',
            photo: 'none',
            note_required_below: null,
            show_if_question_id: null,
            show_if_option_ids: null,
            position: 1,
            timer: null,
            question_options: [
              { id: 'a3', points: 3, label: 'По стандарту', position: 1 },
              { id: 'a0', points: 0, label: 'Нет', position: 2 },
            ],
          },
          {
            id: 'q2',
            section_id: 's1',
            category_id: 'c2',
            text: 'Подача напитков',
            hints: [],
            not_applicable: 'forbidden',
            photo: 'low_score',
            note_required_below: null,
            show_if_question_id: null,
            show_if_option_ids: null,
            position: 2,
            timer: { from: 'order', to: 'drinks', steps: [{ max_minutes: 10, points: 5 }] },
            question_options: [
              { id: 'b5', points: 5, label: 'До 10 минут', position: 1 },
              { id: 'b3', points: 3, label: '10–20 минут', position: 2 },
            ],
          },
        ])
      case 'categories':
        return json(route, [
          { id: 'c1', code: 'СО', name: 'обслуживание' },
          { id: 'c2', code: 'СВ', name: 'время' },
        ])
      case 'answers':
        return json(route, [
          { question_id: 'q1', option_id: 'a3', not_applicable: false, note: null },
          {
            question_id: 'q2',
            option_id: 'b3',
            not_applicable: false,
            note: 'Чай через 18 минут.',
          },
        ])
      case 'photos':
        // Фото визита без вопроса и старое фото, приложенное к вопросу.
        return json(route, [
          { id: 'ph1', question_id: null, storage_path: 't1/agent/ph1.jpg' },
          { id: 'ph2', question_id: 'q2', storage_path: 't1/agent/ph2.jpg' },
        ])
      case 'report_returns':
        return json(route, [])
      case 'assignment_requirements':
        return json(route, [{ id: 'req1', text: 'Горячее + десерт', position: 1, is_done: true }])
    }
    return route.fallback()
  })
  return state
}

test.describe('проверка отчёта куратором', () => {
  test('очередь: вкладки, исправленный, чек выше лимита', async ({ page }) => {
    await signInAs(page, 'curator')
    fakeReview(page)
    await page.goto('/curator/review')
    await expect(page.getByRole('heading', { level: 1, name: 'Проверка' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Ждут вас · 2' })).toBeVisible()
    await expect(page.getByText('1 исправлен после возврата')).toBeVisible()
    const rows = page.getByRole('row')
    await expect(rows.filter({ hasText: 'Нават' })).toContainText('выше лимита')
    await expect(rows.filter({ hasText: 'Капито' })).toContainText('Исправлен')
    await page.getByRole('tab', { name: 'Переданы админу · 1' }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Скайберри' })).toContainText(
      'Передан админу',
    )
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })

  test('отчёт: фильтр низких и возврат агенту с отмеченным вопросом', async ({ page }) => {
    await signInAs(page, 'curator')
    const state = fakeReview(page)
    await page.goto('/curator/review/t1')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Нават · Ахунбаева, 129' }),
    ).toBeVisible()
    await expect(page.getByText('75%')).toBeVisible()
    await expect(page.getByText('Горячее + десерт')).toBeVisible()
    await expect(page.getByText('Выше лимита, за счёт агента')).toBeVisible()

    await page.getByText('Только низкие · 1').click()
    await expect(page.getByText('Официант поприветствовал')).toBeHidden()
    await expect(page.getByText('Подача напитков')).toBeVisible()
    await page.getByLabel('Отметить для доработки').check()

    await page.getByRole('button', { name: 'Вернуть агенту' }).click()
    const dialog = page.getByRole('dialog', { name: 'Вернуть на доработку' })
    await expect(dialog.getByLabel('СВ · Подача напитков')).toBeChecked()
    await dialog.getByRole('button', { name: 'Вернуть' }).click()
    await expect(dialog.getByText('Напишите, что нужно поправить.')).toBeVisible()
    await dialog.getByLabel('Комментарий агенту').fill('Уточните время подачи напитков')
    expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([])
    await dialog.getByRole('button', { name: 'Вернуть' }).click()

    await expect(page.getByText('Отчёт возвращён агенту.')).toBeVisible()
    expect(state.returned).toMatchObject({
      assignment: 't1',
      comment: 'Уточните время подачи напитков',
      questions: ['q2'],
    })
    await expect(page.getByRole('button', { name: 'Одобрить и передать админу' })).toBeHidden()
  })

  test('фото визита одной галереей, у старого фото — подпись вопроса', async ({ page }) => {
    await signInAs(page, 'curator')
    fakeReview(page)
    await page.goto('/curator/review/t1')
    const block = page.getByRole('region', { name: 'Фото визита · 2' })
    const gallery = block.getByRole('list', { name: 'Фото визита' })
    await expect(gallery.getByRole('button', { name: 'Открыть фото 1' })).toBeVisible()
    await expect(
      gallery.getByRole('button', { name: 'Открыть фото 2. К вопросу: Подача напитков' }),
    ).toBeVisible()
    // Фильтра «С фото» больше нет, у ответов своих фото нет.
    await expect(page.getByText(/С фото/)).toHaveCount(0)
    await expect(
      page
        .getByRole('listitem')
        .filter({ hasText: 'Подача напитков' })
        .getByRole('button', {
          name: /Открыть фото/,
        }),
    ).toHaveCount(0)
    await gallery.getByRole('button', { name: /Открыть фото 2/ }).click()
    await expect(page.getByRole('dialog', { name: 'Фото' })).toContainText(
      'К вопросу: Подача напитков',
    )
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })

  test('вопрос на время: посчитанные минуты и все отметки визита (#43)', async ({ page }) => {
    await signInAs(page, 'curator')
    fakeReview(page)
    await page.goto('/curator/review/t1')
    const drinks = page.getByRole('listitem').filter({ hasText: 'Подача напитков' })
    await expect(drinks.getByText('Посчитано: 18 мин (19:20 → 19:38)')).toBeVisible()
    // У вопроса без связи с отметками строки нет.
    await expect(
      page.getByRole('listitem').filter({ hasText: 'Официант поприветствовал' }),
    ).not.toContainText('Посчитано')
    const visit = page.getByRole('region', { name: 'Визит' })
    await expect(visit.getByRole('heading', { name: 'Отметки времени' })).toBeVisible()
    await expect(visit.getByText('Сел за стол')).toBeVisible()
    await expect(visit.getByText('19:12')).toBeVisible()
    await expect(visit.getByText('Подали напитки')).toBeVisible()
    // Не поставленные отметки не показываются.
    await expect(visit.getByText('Принесли счёт')).toBeHidden()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })

  test('админ видит посчитанное время на том же экране (#43)', async ({ page }) => {
    await signInAs(page, 'admin')
    fakeReview(page)
    await page.goto('/admin/review/t1')
    await expect(page.getByText('Посчитано: 18 мин (19:20 → 19:38)')).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Визит' }).getByText('Подали напитки'),
    ).toBeVisible()
  })

  test('одобрить и передать админу', async ({ page }) => {
    await signInAs(page, 'curator')
    const state = fakeReview(page)
    await page.goto('/curator/review/t1')
    await page.getByRole('button', { name: 'Одобрить и передать админу' }).click()
    await expect(page.getByText('Отчёт одобрен и передан админу.')).toBeVisible()
    await expect(page.getByText('Отчёт одобрен и ждёт проверки админа.')).toBeHidden()
    expect(state.approved).toEqual(['t1'])
    await expect(page.getByText('Отправлено на проверку')).toBeVisible()
  })
})

test.describe('доработка агентом', () => {
  test('возвращённый отчёт: комментарий, отмеченный вопрос, переход к нему', async ({ page }) => {
    await signInAs(page, 'agent')
    const server = serverVisits(page)
    Object.assign(
      server.tasks.find((x) => x.id === 'g1')!,
      {
        status: 'returned',
        return_comment: 'Уточните, когда подали меню',
      },
    )
    server.returns.push({
      id: 'b1',
      report_id: 'r-g1',
      comment: 'Уточните, когда подали меню',
      question_ids: ['x1'],
      created_at: '2026-12-21T04:15:00Z',
    })
    await page.goto('/agent/tasks/g1')
    await page.getByRole('link', { name: 'Исправить и отправить' }).click()
    const card = page.getByRole('region', { name: 'Нужно поправить' })
    await expect(card).toContainText('Айгерим, куратор')
    await expect(card).toContainText('Уточните, когда подали меню')
    await expect(card.getByRole('link', { name: /Гостя поприветствовали/ })).toContainText(
      'Сейчас: Да',
    )
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await card.getByRole('link', { name: 'Исправить и отправить' }).click()
    await expect(page).toHaveURL(/\/agent\/tasks\/g1\/form\/s1#q-x1$/)
    await expect(page.getByText('Куратор просит поправить')).toHaveCount(1)
  })
})

test.describe('проверка: сбои и навигация', () => {
  test('сбой при возврате не стирает комментарий', async ({ page }) => {
    await signInAs(page, 'curator')
    const state = fakeReview(page)
    state.failReturn = true
    await page.goto('/curator/review/t1')
    await page.getByRole('button', { name: 'Вернуть агенту' }).click()
    const dialog = page.getByRole('dialog', { name: 'Вернуть на доработку' })
    await dialog.getByLabel('Комментарий агенту').fill('Добавьте фото стола')
    await dialog.getByRole('button', { name: 'Вернуть' }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByLabel('Комментарий агенту')).toHaveValue('Добавьте фото стола')
    await dialog.getByRole('button', { name: 'Вернуть' }).click()
    await expect(page.getByText('Отчёт возвращён агенту.')).toBeVisible()
    expect(state.returned).toMatchObject({ comment: 'Добавьте фото стола' })
  })

  test('вкладка очереди сохраняется после открытия отчёта', async ({ page }) => {
    await signInAs(page, 'curator')
    fakeReview(page)
    await page.goto('/curator/review')
    await page.getByRole('tab', { name: 'Переданы админу · 1' }).click()
    await page.getByRole('link', { name: /Скайберри/ }).click()
    await page.getByRole('link', { name: 'К отчётам' }).first().click()
    await expect(page.getByRole('tab', { name: 'Переданы админу · 1' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })
})

test.describe('финальная проверка админом', () => {
  test('очередь админа и принятие отчёта с выплатой', async ({ page }) => {
    await signInAs(page, 'admin')
    const state = fakeReview(page)
    Object.assign(state.queue[0]!, {
      status: 'admin_review',
      curator_approved_at: '2026-02-08T04:15:00Z',
    })
    await page.goto('/admin/review')
    await expect(page.getByRole('tab', { name: 'Ждут вас · 2' })).toBeVisible()
    await expect(page.getByText('У кураторов ещё 1 отчёт')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.getByRole('link', { name: /Нават/ }).click()
    await expect(page.getByText(/Финальная проверка · одобрил Айгерим/)).toBeVisible()
    await expect(page.getByLabel('Отметить для доработки')).toHaveCount(0)
    await page.getByRole('button', { name: 'Принять отчёт' }).click()
    await expect(page.getByText('Отчёт принят. Выплата агенту создана.')).toBeVisible()
    expect(state.queue[0]!.status).toBe('approved')
  })

  test('вернуть куратору с комментарием; куратор видит его', async ({ page }) => {
    await signInAs(page, 'admin')
    const state = fakeReview(page)
    state.queue[0]!.status = 'admin_review'
    await page.goto('/admin/review/t1')
    await page.getByRole('button', { name: 'Вернуть куратору' }).click()
    const dialog = page.getByRole('dialog', { name: 'Вернуть куратору' })
    await dialog.getByLabel('Комментарий куратору').fill('Проверьте сумму чека')
    await dialog.getByRole('button', { name: 'Вернуть' }).click()
    await expect(page.getByText('Отчёт возвращён куратору.')).toBeVisible()
    expect(state.queue[0]).toMatchObject({ status: 'curator_review', admin_returned: true })
  })
})

// Кэш запросов (PR #114, tester): решение по отчёту видно в очереди сразу, без перезагрузки
// страницы, хотя очередь уже открывали и она лежит в кэше.
test.describe('статус отчёта сквозь экраны', () => {
  test('куратор одобрил — в очереди отчёт переехал в «Переданы админу»', async ({ page }) => {
    await signInAs(page, 'curator')
    fakeReview(page)
    await page.goto('/curator/review')
    await expect(page.getByRole('tab', { name: 'Ждут вас · 2' })).toBeVisible()
    await page.getByRole('link', { name: /Нават/ }).click()
    await page.getByRole('button', { name: 'Одобрить и передать админу' }).click()
    await expect(page.getByText('Отчёт одобрен и передан админу.')).toBeVisible()
    await page.getByRole('link', { name: 'К отчётам' }).first().click()
    await expect(page.getByRole('tab', { name: 'Ждут вас · 1' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Переданы админу · 2' })).toBeVisible()
  })

  test('куратор вернул агенту — отчёт во «Возвращены», в «Ждут вас» его нет', async ({ page }) => {
    await signInAs(page, 'curator')
    fakeReview(page)
    await page.goto('/curator/review')
    await expect(page.getByRole('tab', { name: 'Ждут вас · 2' })).toBeVisible()
    await page.getByRole('link', { name: /Нават/ }).click()
    await page.getByRole('button', { name: 'Вернуть агенту' }).click()
    const dialog = page.getByRole('dialog', { name: 'Вернуть на доработку' })
    await dialog.getByLabel('Комментарий агенту').fill('Добавьте фото блюда')
    await dialog.getByRole('button', { name: 'Вернуть' }).click()
    await expect(page.getByText('Отчёт возвращён агенту.')).toBeVisible()
    await page.getByRole('link', { name: 'К отчётам' }).first().click()
    await expect(page.getByRole('tab', { name: 'Ждут вас · 1' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Нават/ })).toHaveCount(0)
  })

  test('админ принял — в его очереди «Ждут вас» отчёта больше нет', async ({ page }) => {
    await signInAs(page, 'admin')
    const state = fakeReview(page)
    Object.assign(state.queue[0]!, {
      status: 'admin_review',
      curator_approved_at: '2026-02-08T04:15:00Z',
    })
    await page.goto('/admin/review')
    await expect(page.getByRole('tab', { name: 'Ждут вас · 2' })).toBeVisible()
    await page.getByRole('link', { name: /Нават/ }).click()
    await page.getByRole('button', { name: 'Принять отчёт' }).click()
    await expect(page.getByText('Отчёт принят. Выплата агенту создана.')).toBeVisible()
    await page.getByRole('link', { name: 'К отчётам' }).first().click()
    await expect(page.getByRole('tab', { name: 'Ждут вас · 1' })).toBeVisible()
  })
})
