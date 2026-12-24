import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { signInAs } from './supabase'

// Отчёты заведениям (#37). Данные считает база, здесь их подставляет сам тест.

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

// PNG 1 × 1 — логотип бренда.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const MONTHS = [
  { month: '2026-02-01', periods: 2 },
  { month: '2026-01-01', periods: 2 },
]

const row = (over: Record<string, unknown>) => ({
  location_id: 'l1',
  brand_name: 'Нават',
  address: 'Ахунбаева, 129',
  city_name: 'Бишкек',
  visits: 2,
  planned: 2,
  percent: 88,
  report_id: null,
  state: 'draft',
  reviewed: false,
  manager_email: 'ahunbaeva@example.com',
  sent_at: null,
  ...over,
})

const ROWS = [
  row({ report_id: 'r1', state: 'ready', reviewed: true }),
  row({
    location_id: 'l2',
    address: 'Манаса, 40',
    percent: 82,
    report_id: 'r2',
    state: 'sent',
    reviewed: true,
  }),
  row({ location_id: 'l3', brand_name: 'Капито', address: 'Фрунзе, 112', percent: 63 }),
  row({
    location_id: 'l4',
    address: 'Курманжан Датки, 210',
    visits: 1,
    percent: null,
    state: 'waiting',
  }),
]

const REPORT = {
  id: 'r1',
  month: '2026-02-01',
  status: 'draft',
  location: { id: 'l1', brand_name: 'Нават', address: 'Ахунбаева, 129', city_name: 'Бишкек' },
  periods: [
    { id: 'p1', starts_on: '2026-02-01', ends_on: '2026-02-15', selected: true },
    { id: 'p2', starts_on: '2026-02-16', ends_on: '2026-02-28', selected: true },
  ],
  percent: 88,
  reports: 2,
  previous: 85,
  brand: 81,
  network: 79,
  categories: [
    { id: 'c1', code: 'СО', name: 'обслуживание', percent: 90 },
    { id: 'c2', code: 'СБ', name: 'безопасность', percent: 95 },
  ],
  visits: [
    {
      assignment_id: 'a1',
      starts_on: '2026-02-01',
      ends_on: '2026-02-15',
      started_at: '2026-02-07T13:00:00Z',
      ended_at: null,
      percent: 90,
    },
    {
      assignment_id: 'a2',
      starts_on: '2026-02-16',
      ends_on: '2026-02-28',
      started_at: '2026-02-20T13:00:00Z',
      ended_at: null,
      percent: 86,
    },
  ],
  strengths: [{ text: 'Приветствие по стандарту', percent: 100 }],
  weaknesses: [{ text: 'Подача меню', percent: 40 }],
  notes: [
    {
      key: 'a1:q1',
      visited_at: '2026-02-07T13:00:00Z',
      question: 'Подача меню',
      section: 'Обслуживание',
      note: 'Меню через 7 минут',
      photos: [],
      hidden: false,
    },
    {
      key: 'a2:review',
      visited_at: '2026-02-20T13:00:00Z',
      question: null,
      section: null,
      note: 'Официант Эрмек был вежлив',
      photos: [],
      hidden: true,
    },
  ],
  summary: null,
  recommendations: null,
  reviewed: false,
  show_time: false,
  hidden_notes: ['a2:review', 'old:q9'],
  hidden_photos: [],
  manager_email: 'ahunbaeva@example.com',
  sent_at: null,
}

async function mock(
  page: Page,
  report: Record<string, unknown> = REPORT,
  emails: Record<string, unknown>[] = [],
) {
  const patches: unknown[] = []
  let current = { ...report }
  await page.route('**/rest/v1/venue_report_emails*', (route) => json(route, emails))
  await page.route('**/rest/v1/rpc/venue_months', (route) => json(route, MONTHS))
  await page.route('**/rest/v1/rpc/venue_month', (route) => json(route, ROWS))
  await page.route('**/rest/v1/rpc/venue_report', (route) => json(route, current))
  await page.route('**/rest/v1/rpc/venue_reports_generate', (route) => json(route, 1))
  await page.route('**/rest/v1/rpc/venue_report_mark_sent', (route) => {
    current = { ...current, status: 'sent', sent_at: '2026-03-02T10:00:00Z' }
    return json(route, current)
  })
  await page.route('**/rest/v1/venue_reports*', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    patches.push(body)
    current = { ...current, ...body }
    return route.fulfill({ status: 204 })
  })
  return patches
}

test('список месяца: статусы, фильтры, сформировать все', async ({ page }) => {
  await signInAs(page, 'admin')
  await mock(page)
  await page.goto('/admin/venue-reports')

  await expect(page.getByRole('heading', { name: 'Отчёты заведениям: февраль' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Все · 4' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Готовы · 1' })).toBeVisible()
  await expect(page.getByText('Ждёт визитов').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Сформировать все · 1' })).toBeEnabled()

  await page.getByRole('tab', { name: 'Отправлены · 1' }).click()
  await expect(page.getByRole('link', { name: 'Нават · Манаса, 40' })).toBeVisible()
  await expect(page.getByText('Ахунбаева, 129')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Все · 4' }).click()
  await page.getByRole('button', { name: 'Сформировать все · 1' }).click()
  await expect(page.getByRole('status')).toHaveText('Сформирован 1 черновик')

  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('отчёт: текст, проверка, скрытое примечание, отправка', async ({ page }) => {
  await signInAs(page, 'admin')
  const patches = await mock(page)
  await page.goto('/admin/venue-reports/r1')

  await expect(
    page.getByRole('heading', { name: 'Нават · Ахунбаева, 129', level: 1 }),
  ).toBeVisible()
  const preview = page.getByRole('region', { name: 'Предпросмотр отчёта' })
  await expect(preview.getByText('88%', { exact: true })).toBeVisible()
  await expect(preview.getByText('+3% к месяцу январь 2026 · Нават в среднем 81%')).toBeVisible()
  await expect(preview.getByText('Меню через 7 минут')).toBeVisible()
  // Скрытое примечание в отчёт не попадает, время визитов скрыто.
  await expect(preview.getByText('Официант Эрмек был вежлив')).toHaveCount(0)
  await expect(preview.getByText('1–15 февраля', { exact: false }).first()).toBeVisible()

  // Без проверки текста готовым не сделать.
  await expect(page.getByRole('button', { name: 'Готов к отправке' })).toBeDisabled()

  await page.getByLabel('Резюме', { exact: true }).fill('Хороший месяц.')
  await expect(preview.getByText('Хороший месяц.')).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить текст' }).click()
  await expect(page.getByRole('status')).toHaveText('Сохранено')
  expect(patches.at(-1)).toMatchObject({ summary: 'Хороший месяц.' })

  await page.getByRole('checkbox', { name: 'Текст проверен' }).check()
  await expect.poll(() => patches.at(-1)).toMatchObject({ reviewed: true })
  await page.getByRole('button', { name: 'Готов к отправке' }).click()
  await expect.poll(() => patches.at(-1)).toMatchObject({ status: 'ready' })

  // Текст поправили и сразу отправляют: правка не должна потеряться.
  await page.getByLabel('Резюме', { exact: true }).fill('Итог месяца.')
  await page.getByRole('button', { name: 'Отметить отправленным' }).click()
  const dialog = page.getByRole('dialog', { name: 'Отметить отчёт отправленным?' })
  await expect(dialog).toContainText('ahunbaeva@example.com')
  await dialog.getByRole('button', { name: 'Отметить отправленным' }).click()
  await expect(page.getByRole('heading', { name: 'Отчёт отправлен' })).toBeVisible()
  expect(patches.at(-1)).toMatchObject({ summary: 'Итог месяца.' })
  await expect(page.getByRole('textbox')).toHaveCount(0)

  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('ИИ: черновик заменяет текст после подтверждения, без ключа — писать вручную', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  const patches = await mock(page, { ...REPORT, summary: 'Старый текст', reviewed: true })
  let answer: { status: number; body: unknown } = {
    status: 200,
    body: { summary: 'Балл вырос до 88%.', recommendations: '— Ускорить подачу меню' },
  }
  await page.route('**/functions/v1/venue-summary', (route) =>
    json(route, answer.body, answer.status),
  )
  await page.goto('/admin/venue-reports/r1')

  await page.getByRole('button', { name: 'Сгенерировать заново' }).click()
  const dialog = page.getByRole('dialog', { name: 'Заменить текст?' })
  await dialog.getByRole('button', { name: 'Заменить' }).click()
  await expect(page.getByRole('status')).toHaveText(
    'Черновик готов: прочитайте, поправьте и отметьте «Текст проверен»',
  )
  await expect(page.getByLabel('Резюме', { exact: true })).toHaveValue('Балл вырос до 88%.')
  await expect(page.getByLabel('Что улучшить')).toHaveValue('— Ускорить подачу меню')
  // Новый текст ещё не проверен.
  expect(patches.at(-1)).toMatchObject({
    summary: 'Балл вырос до 88%.',
    reviewed: false,
    status: 'draft',
  })
  await expect(page.getByRole('checkbox', { name: 'Текст проверен' })).not.toBeChecked()

  answer = { status: 503, body: { error: 'not_configured' } }
  await page.getByRole('button', { name: 'Сгенерировать заново' }).click()
  await page
    .getByRole('dialog', { name: 'Заменить текст?' })
    .getByRole('button', { name: 'Заменить' })
    .click()
  await expect(page.getByRole('alert')).toHaveText('ИИ пока не подключён. Напишите текст вручную.')
  await expect(page.getByLabel('Резюме', { exact: true })).toHaveValue('Балл вырос до 88%.')

  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('письмо: PDF уходит управляющему после подтверждения, статус доставки', async ({ page }) => {
  await signInAs(page, 'admin')
  const emails: Record<string, unknown>[] = []
  await mock(
    page,
    { ...REPORT, status: 'ready', reviewed: true, summary: 'Хороший месяц.' },
    emails,
  )
  const uploads: string[] = []
  await page.route('**/storage/v1/object/venue-pdfs/**', (route) => {
    uploads.push(new URL(route.request().url()).pathname)
    return json(route, { Key: 'ok' })
  })
  let answer: { status: number; body: unknown } = { status: 502, body: { error: 'send_failed' } }
  const calls: Record<string, string>[] = []
  await page.route('**/functions/v1/send-venue-report', (route) => {
    calls.push(route.request().postDataJSON() as Record<string, string>)
    if (answer.status === 200) {
      emails.unshift({
        id: 'e1',
        to_email: 'ahunbaeva@example.com',
        status: 'delivered',
        error: null,
        created_at: '2026-03-02T10:00:00Z',
      })
    }
    return json(route, answer.body, answer.status)
  })
  await page.goto('/admin/venue-reports/r1')

  // Сбой отправки — понятная ошибка, отчёт не отправлен.
  await page.getByRole('button', { name: 'Отправить на email' }).click()
  let dialog = page.getByRole('dialog', { name: 'Отправить отчёт управляющему?' })
  await expect(dialog).toContainText('ahunbaeva@example.com')
  await dialog.getByRole('button', { name: 'Отправить на email' }).click()
  await expect(page.getByRole('alert')).toHaveText('Письмо не отправилось. Попробуйте ещё раз.')
  expect(uploads[0]).toMatch(/venue-pdfs\/r1\/[0-9a-f-]{36}\.pdf$/)

  answer = { status: 200, body: { status: 'sent' } }
  await page.getByRole('button', { name: 'Отправить на email' }).click()
  dialog = page.getByRole('dialog', { name: 'Отправить отчёт управляющему?' })
  await dialog.getByRole('button', { name: 'Отправить на email' }).click()
  await expect(page.getByRole('status')).toHaveText('Письмо отправлено, отчёт отмечен отправленным')
  // Каждая попытка — свой запрос: файл и письмо не перепутаются.
  expect(calls).toHaveLength(2)
  expect(calls[0]!.report).toBe('r1')
  expect(calls[0]!.request).not.toBe(calls[1]!.request)
  expect(uploads[1]).toContain(calls[1]!.request)
  await expect(page.getByText(/Письмо доставлено на ahunbaeva@example.com/)).toBeVisible()

  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('письма: «Отправить готовые» показывает получателей и отправляет по очереди', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  await mock(page, { ...REPORT, status: 'ready', reviewed: true })
  await page.route('**/storage/v1/object/venue-pdfs/**', (route) => json(route, { Key: 'ok' }))
  const sent: string[] = []
  await page.route('**/functions/v1/send-venue-report', (route) => {
    sent.push((route.request().postDataJSON() as { report: string }).report)
    return json(route, { status: 'sent' })
  })
  await page.goto('/admin/venue-reports')

  await page.getByRole('button', { name: 'Отправить готовые · 1' }).click()
  const dialog = page.getByRole('dialog', { name: 'Отправить 1 отчёт?' })
  await expect(dialog).toContainText('Нават · Ахунбаева, 129 → ahunbaeva@example.com')
  await dialog.getByRole('button', { name: 'Отправить', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Отправлен 1 отчёт')
  expect(sent).toEqual(['r1'])

  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('отчёт: время визитов по желанию, один период', async ({ page }) => {
  await signInAs(page, 'admin')
  const patches = await mock(page)
  await page.goto('/admin/venue-reports/r1')
  // Скрытое из другого периода не теряется при переключении.
  await page.getByRole('checkbox', { name: 'Меню через 7 минут' }).uncheck()
  expect(patches.at(-1)).toMatchObject({ hidden_notes: ['a2:review', 'old:q9', 'a1:q1'] })
  await page.getByRole('switch', { name: 'Показать время визитов' }).check()
  expect(patches.at(-1)).toMatchObject({ show_time: true })
  await page.getByRole('checkbox', { name: '16–28 февраля' }).uncheck()
  expect(patches.at(-1)).toMatchObject({ period_ids: ['p1'] })
})

test('PDF: скачивается файл с именем заведения и месяцем', async ({ page }) => {
  await signInAs(page, 'admin')
  await mock(page)
  await page.goto('/admin/venue-reports/r1')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать PDF' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('Отчёт Нават Ахунбаева, 129 2026-02.pdf')
  const path = await file.path()
  const { readFileSync } = await import('node:fs')
  const bytes = readFileSync(path)
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
  // Имени агента нет ни в тексте, ни в свойствах файла.
  expect(bytes.toString('latin1')).not.toContain('Эрмек')
  await expect(page.getByRole('status')).toHaveText('PDF скачан')
})

test('логотип бренда: в шапке отчёта и в PDF; без логотипа — название бренда', async ({ page }) => {
  await signInAs(page, 'admin')
  await mock(page)
  await page.goto('/admin/venue-reports/r1')
  const paper = page.getByRole('article', { name: 'Отчёт для заведения' })
  const top = paper.locator('header')
  // Логотипа у бренда нет: название текстом, логотипа сети нет.
  await expect(top.getByText('Нават', { exact: true })).toBeVisible()
  await expect(top.getByRole('img')).toHaveCount(0)
  await expect(page.locator('img[src*="navat-logo"]')).toHaveCount(0)

  // Логотип появился: тот, что вернула база для этого отчёта.
  const asked: unknown[] = []
  await page.route('**/rest/v1/rpc/venue_report_logo', (route) => {
    asked.push(route.request().postDataJSON())
    return json(route, 'b1/logo.png')
  })
  await page.route('**/storage/v1/object/authenticated/brand-logos/b1/logo.png', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
  )
  await page.reload()
  await expect(top.getByRole('img', { name: 'Логотип Нават' })).toBeVisible()
  expect(asked).toContainEqual({ report: 'r1' })
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  // PDF собирается с логотипом (что он встроен, проверяет src/lib/venuePdf.test.ts).
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать PDF' }).click()
  const { readFileSync } = await import('node:fs')
  const bytes = readFileSync(await (await download).path())
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
  await expect(page.getByRole('status')).toHaveText('PDF скачан')
})

test('фото визита: отдельной записью, каждое фото можно не включать', async ({ page }) => {
  await signInAs(page, 'admin')
  const patches = await mock(page, {
    ...REPORT,
    notes: [
      ...(REPORT.notes as unknown[]),
      {
        key: 'a1:photos',
        visited_at: '2026-02-07T13:00:00Z',
        question: null,
        section: null,
        note: null,
        photos: [
          { id: 'vp1', hidden: false },
          { id: 'vp2', hidden: false },
        ],
        hidden: false,
      },
    ],
  })
  // Пути фото админ берёт из таблицы photos.
  await page.route('**/rest/v1/photos*', (route) =>
    json(route, [
      { id: 'vp1', storage_path: 'g1/agent/vp1.jpg' },
      { id: 'vp2', storage_path: 'g1/agent/vp2.jpg' },
    ]),
  )
  await page.goto('/admin/venue-reports/r1')
  await expect(page.getByRole('checkbox', { name: 'Фото визита' })).toBeChecked()
  const gallery = page.getByRole('list', { name: 'Фото визита' })
  await expect(gallery.getByRole('button', { name: /Открыть фото/ })).toHaveCount(2)
  await page.getByRole('checkbox', { name: 'Фото 2 в отчёт' }).uncheck()
  expect(patches.at(-1)).toMatchObject({ hidden_photos: ['vp2'] })
  // В предпросмотре — подпись без вопроса.
  await expect(page.getByRole('img', { name: 'Фото 1', exact: true })).toBeVisible()
})

test('длинное название категории переносится, процент остаётся целым', async ({ page }) => {
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 })
    await signInAs(page, 'admin')
    await mock(page, {
      ...REPORT,
      categories: [
        {
          id: 'c1',
          code: 'СВ',
          name: 'Качество блюд и напитков (расшифровку уточнить)',
          percent: 95,
        },
        { id: 'c2', code: 'СБ', name: 'безопасность', percent: 90 },
      ],
    })
    await page.goto('/admin/venue-reports/r1')
    const preview = page.getByRole('region', { name: 'Предпросмотр отчёта' })
    const value = preview.getByText('95%', { exact: true })
    await expect(value).toBeVisible()
    // Одна строка: высота числа не больше высоты строки.
    const lineHeight = await value.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
    const box = await value.boundingBox()
    expect(box!.height).toBeLessThanOrEqual(lineHeight + 1)
  }
})

test('отчёт: скелетон на месте шапки, карточек и листа, данные встают туда же', async ({
  page,
  isMobile,
}) => {
  await signInAs(page, 'admin')
  await mock(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/rest/v1/rpc/venue_report', async (route) => {
    await gate
    await route.fallback()
  })
  await page.goto('/admin/venue-reports/r1')
  await expect(page.locator('[data-skeleton]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Отчёт заведению' })).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'К отчётам заведениям' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Загрузка…')
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  // На телефоне лист стоит под карточками: его место зависит от их высоты.
  const selectors = [
    '.page-title h1',
    '.venue-editor .card',
    ...(isMobile ? [] : ['.venue-paper', '.venue-paper-head', '.venue-paper-bars']),
  ]
  const box = (s: string) => page.locator(s).first().boundingBox()
  const before = await Promise.all(selectors.map(box))
  release()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Нават · Ахунбаева, 129' }),
  ).toBeVisible()
  await expect(page.locator('[data-skeleton]')).toHaveCount(0)
  const after = await Promise.all(selectors.map(box))
  selectors.forEach((s, i) => {
    expect(Math.abs(after[i]!.x - before[i]!.x), `${s}: x`).toBeLessThanOrEqual(4)
    // На телефоне рядом с заголовком метка статуса: сколько строк займёт адрес, знают данные.
    if (!isMobile) {
      expect(Math.abs(after[i]!.y - before[i]!.y), `${s}: y`).toBeLessThanOrEqual(4)
    }
  })
})

test('ошибка загрузки отчёта: заголовок страницы и путь назад', async ({ page }) => {
  await signInAs(page, 'admin')
  await mock(page)
  await page.route('**/rest/v1/rpc/venue_report', (route) => json(route, { message: 'x' }, 500))
  await page.goto('/admin/venue-reports/r1')
  await expect(page.getByRole('heading', { level: 1, name: 'Отчёт заведению' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'К отчётам заведениям' })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
})
