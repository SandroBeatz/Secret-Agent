import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

// PNG 1 × 1 — логотип для загрузки.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test.describe('справочники админа', () => {
  test('компьютер: добавить город и локацию, отказ в удалении, все вкладки без нарушений', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'Править справочники можно только с компьютера')
    await signInAs(page, 'admin')
    await page.goto('/admin/locations')
    await expect(page.getByRole('heading', { level: 1, name: 'Локации' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: 'Нават · Ахунбаева, 129' })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Новый город.
    await page.getByRole('tab', { name: /Города/ }).click()
    await expect(page).toHaveURL(/tab=cities/)
    await page.getByRole('button', { name: 'Добавить город' }).click()
    const city = page.getByRole('dialog', { name: 'Добавить город' })
    await city.getByLabel('Название').fill('Ош')
    await city.getByRole('button', { name: 'Сохранить' }).click()
    await expect(city.getByText('Такой город уже есть.')).toBeVisible()
    await city.getByLabel('Название').fill('Каракол')
    await city.getByRole('button', { name: 'Сохранить' }).click()
    await expect(city).toBeHidden()
    await expect(page.getByRole('rowheader', { name: 'Каракол' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Города · 3' })).toBeVisible()

    // Новая локация в Оше: куратор там один и подставляется сам.
    await page.getByRole('tab', { name: /Локации/ }).click()
    await page.getByRole('button', { name: 'Добавить локацию' }).click()
    const location = page.getByRole('dialog', { name: 'Добавить локацию' })
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await location.getByLabel('Город').selectOption({ label: 'Ош' })
    await expect(location.getByLabel('Ответственный куратор')).toHaveValue('p-osh')
    await location.getByLabel('Бренд').selectOption({ label: 'Капито' })
    await location.getByLabel('Адрес').fill('Ленина, 33')
    await location.getByRole('button', { name: 'Сохранить' }).click()
    await expect(location).toBeHidden()
    const row = page.getByRole('row').filter({ has: page.getByText('Капито · Ленина, 33') })
    await expect(row.getByText('Нурлан')).toBeVisible()
    await expect(row.getByText(/1\s500\sсом/)).toBeVisible()

    // Та же локация второй раз не заводится.
    await page.getByRole('button', { name: 'Добавить локацию' }).click()
    await location.getByLabel('Город').selectOption({ label: 'Ош' })
    await location.getByLabel('Бренд').selectOption({ label: 'Капито' })
    await location.getByLabel('Адрес').fill('ленина, 33 ')
    await location.getByRole('button', { name: 'Сохранить' }).click()
    await expect(location.getByText('Такая локация уже есть.')).toBeVisible()
    await location.getByRole('button', { name: 'Отмена' }).click()
    await location.getByRole('button', { name: 'Закрыть без сохранения' }).click()
    await expect(location).toBeHidden()

    // Локация из заданий не удаляется, город и бренд у неё не меняются.
    const opener = page.getByRole('button', { name: 'Изменить: Нават · Ахунбаева, 129' })
    await opener.click()
    const edit = page.getByRole('dialog')
    await expect(edit.getByLabel('Город')).toBeDisabled()
    await edit.getByRole('button', { name: 'Удалить' }).click()
    await edit.getByRole('button', { name: 'Да, удалить' }).click()
    await expect(edit.getByText(/Удалить её нельзя — поставьте на паузу/)).toBeVisible()
    await edit.getByRole('button', { name: 'Отмена' }).click()
    await expect(edit).toBeHidden()
    await expect(opener).toBeFocused()

    for (const tab of ['Бренды', 'Категории']) {
      await page.getByRole('tab', { name: new RegExp(tab) }).click()
      await expect(page.getByRole('heading', { level: 1, name: tab })).toBeVisible()
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    }
    await expect(page.getByText('Удалить категорию с вопросами нельзя')).toBeVisible()
  })

  test('логотип бренда: загрузить, увидеть после сохранения, удалить', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Править справочники можно только с компьютера')
    await signInAs(page, 'admin')
    await page.goto('/admin/locations?tab=brands')
    await page.getByRole('button', { name: 'Изменить: Нават' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Логотипа нет')).toBeVisible()
    await dialog.locator('input[type="file"]').setInputFiles({
      name: 'navat.png',
      mimeType: 'image/png',
      buffer: PNG,
    })
    await expect(dialog.getByRole('img', { name: 'Логотип бренда' })).toBeVisible()
    expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([])
    const saved = page.waitForRequest(
      (r) => r.url().includes('/rest/v1/brands') && r.method() === 'PATCH',
    )
    await dialog.getByRole('button', { name: 'Сохранить' }).click()
    const body = (await saved).postDataJSON() as { logo_path: string }
    expect(body.logo_path).toMatch(/^b1\/[0-9a-f-]+\.png$/)
    await expect(dialog).toBeHidden()

    // Окно снова: логотип из хранилища, его можно удалить.
    await page.getByRole('button', { name: 'Изменить: Нават' }).click()
    await expect(dialog.getByRole('img', { name: 'Логотип бренда' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Удалить логотип' }).click()
    await expect(dialog.getByText('Логотипа нет')).toBeVisible()
    const removed = page.waitForRequest(
      (r) => r.url().includes('/storage/v1/object/brand-logos') && r.method() === 'DELETE',
    )
    await dialog.getByRole('button', { name: 'Сохранить' }).click()
    expect((await removed).postDataJSON()).toEqual({ prefixes: [body.logo_path] })
    await expect(dialog).toBeHidden()
  })

  test('телефон: из «Ещё» открывается просмотр без правки', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'Режим просмотра — на телефоне')
    await signInAs(page, 'admin')
    await page.goto('/admin/more')
    await page.getByRole('link', { name: 'Локации' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Локации' })).toBeVisible()
    await expect(page.getByText(/режиме просмотра/)).toBeVisible()
    await expect(page.getByText('Нават · Ахунбаева, 129')).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByText('Активна')).toBeVisible()
    await expect(page.getByRole('button', { name: /Добавить|Изменить/ })).toHaveCount(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(390)
    await page.getByRole('link', { name: 'К разделу «Ещё»' }).click()
    await expect(page).toHaveURL(/\/admin\/more$/)
  })
})
