import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

test.describe('конструктор опросника', () => {
  test('правка черновика, проверка перед публикацией, публикация', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'Конструктор работает на компьютере')
    await signInAs(page, 'admin')
    await page.goto('/admin/questionnaires')
    await page.getByRole('button', { name: 'Редактировать: Нават — основной' }).click()
    await expect(page).toHaveURL(/\/admin\/questionnaires\/q1\/edit$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Версия 2 · черновик' })).toBeVisible()
    await expect(page.getByLabel('Название раздела')).toHaveValue('Входная группа')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Новый вопрос: открыт сразу, шкала 0–3, максимум пересчитан.
    await page.getByRole('button', { name: 'Вопрос', exact: true }).click()
    await page.getByLabel('Вопрос', { exact: true }).fill('Чисто у входа')
    await expect(page.locator('.totals-sum strong')).toHaveText('6')
    await page.getByRole('button', { name: 'Да / Нет' }).click()
    await expect(page.getByLabel('Подпись варианта 1')).toHaveValue('Да')
    await page.getByLabel('Балл варианта 1').fill('5')
    await expect(page.locator('.totals-sum strong')).toHaveText('8')
    await expect(page.getByText('Сохранено')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Пустой раздел не даёт опубликовать.
    await page.getByRole('button', { name: 'Раздел', exact: true }).click()
    await expect(page.getByLabel('Название раздела')).toBeFocused()
    await page.getByRole('button', { name: 'Опубликовать с' }).click()
    const problems = page.getByRole('dialog', { name: 'Пока нельзя опубликовать' })
    await expect(problems.getByText('У раздела 2 нет названия')).toBeVisible()
    await expect(problems.getByText('В разделе «2» нет вопросов')).toBeVisible()
    await problems.getByRole('button', { name: 'Закрыть' }).click()
    await page.getByRole('button', { name: 'Удалить раздел' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click()

    // Предпросмотр: баллы считаются по выбранным ответам.
    await page.getByRole('button', { name: 'Предпросмотр как у агента' }).click()
    const preview = page.getByRole('dialog', { name: 'Как видит агент' })
    await expect(preview.getByText('Набрано 0 из 8')).toBeVisible()
    await preview.getByRole('radio', { name: '3 — Да' }).check()
    await expect(preview.getByText('Набрано 3 из 8')).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await preview.getByRole('button', { name: 'Закрыть' }).click()

    await page.getByRole('button', { name: 'Опубликовать с' }).click()
    const confirm = page.getByRole('dialog', { name: 'Опубликовать версию 2?' })
    await confirm.getByRole('button', { name: 'Опубликовать' }).click()
    await expect(page).toHaveURL(/\/admin\/questionnaires\/q1\?v=q1-v2$/)
    await expect(page.getByText('Чисто у входа')).toBeVisible()
    await expect(page.getByText('Максимум: 8')).toBeVisible()
  })

  test('вопрос на время: пара отметок и баллы по минутам (#43)', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'Конструктор работает на компьютере')
    await signInAs(page, 'admin')
    await page.goto('/admin/questionnaires/q1')
    // В опубликованной версии связь видна у вопроса.
    await expect(
      page.getByText('Время по отметкам: от «Сел за стол» до «Принесли меню»'),
    ).toBeVisible()
    await page.goto('/admin/questionnaires')
    await page.getByRole('button', { name: 'Редактировать: Нават — основной' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Версия 2 · черновик' })).toBeVisible()

    await page.getByRole('button', { name: 'Вопрос', exact: true }).click()
    await page.getByLabel('Вопрос', { exact: true }).fill('Напитки подали')
    await page.getByLabel('Считать время по отметкам').check()
    await expect(page.getByLabel('От отметки')).toHaveValue('seated')
    // Шкала 0–3: шаги до 5, 10 и 15 минут, дольше — 0.
    await expect(page.getByLabel('Шаг 3: не дольше, мин')).toHaveValue('15')
    await page.getByLabel('От отметки').selectOption({ label: 'Приняли заказ' })
    await page.getByLabel('До отметки').selectOption({ label: 'Приняли заказ' })
    // Одинаковые отметки не дают опубликовать.
    await page.getByRole('button', { name: 'Опубликовать с' }).click()
    const problems = page.getByRole('dialog', { name: 'Пока нельзя опубликовать' })
    await expect(
      problems.getByText('У вопроса 3 время считается между одной и той же отметкой'),
    ).toBeVisible()
    await problems.getByRole('button', { name: 'Перейти' }).click()
    await expect(page.getByLabel('Считать время по отметкам')).toBeFocused()
    await expect(
      page.locator('.q-timer .field-error', {
        hasText: 'У вопроса 3 время считается между одной и той же отметкой',
      }),
    ).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Автосохранение уходит в save_version_content вместе со связью вопроса.
    const saved = page.waitForRequest(
      (request) =>
        request.url().includes('/rpc/save_version_content') &&
        /"to":"drinks".*"max_minutes":20/.test(request.postData() ?? ''),
    )
    await page.getByLabel('До отметки').selectOption({ label: 'Подали напитки' })
    await page.getByRole('button', { name: 'Удалить шаг 3' }).click()
    await page.getByLabel('Шаг 2: не дольше, мин').fill('20')
    const body = (await saved).postDataJSON() as {
      content: { questions: { text: string; timer: unknown }[] }[]
    }
    const question = body.content[0]!.questions.find((q) => q.text === 'Напитки подали')
    expect(question?.timer).toEqual({
      from: 'order',
      to: 'drinks',
      steps: [
        { max_minutes: 5, points: 3 },
        { max_minutes: 20, points: 2 },
      ],
    })
    await expect(page.locator('.q-timer .field-error')).toBeHidden()
  })

  test('на телефоне — только просмотр', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'Проверка для телефона')
    await signInAs(page, 'admin')
    await page.goto('/admin/questionnaires')
    await expect(page.getByRole('article', { name: 'Нават — основной' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Редактировать/ })).toHaveCount(0)
    await page.goto('/admin/questionnaires/q1/edit')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Конструктор работает на компьютере' }),
    ).toBeVisible()
    await page.getByRole('link', { name: 'Посмотреть опросник' }).click()
    await expect(page).toHaveURL(/\/admin\/questionnaires\/q1$/)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })
})
