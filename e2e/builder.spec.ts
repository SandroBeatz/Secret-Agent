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
