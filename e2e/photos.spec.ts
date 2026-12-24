import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { serverVisits, setNetwork, signInAs } from './supabase'

const PHOTO = 'e2e/fixtures/photo.png'

test.describe('фото к вопросам', () => {
  test('снятое без сети фото уходит после появления сети, без дублей; можно удалить', async ({
    page,
  }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1/form/s1')
    const question = page.getByRole('region', { name: 'Меню подали позже 10 минут' })
    await expect(question.getByText('фото желательно', { exact: false })).toBeVisible()

    await setNetwork(page, false)
    const input = question.locator('input[type=file]')
    await input.setInputFiles([PHOTO, PHOTO])
    await expect(question.getByRole('button', { name: /Открыть фото/ })).toHaveCount(2)
    await expect(question.getByText('на телефоне')).toHaveCount(2)
    expect(serverVisits(page).photos).toHaveLength(0)

    await setNetwork(page, true)
    await expect(question.getByText('на телефоне')).toHaveCount(0)
    await expect.poll(() => serverVisits(page).photos.length).toBe(2)
    await expect.poll(() => serverVisits(page).files.length).toBe(2)
    const { photos, files } = serverVisits(page)
    expect(files[0]).toMatch(/^g1\/[0-9a-f-]+\/[0-9a-f-]+\.jpg$/)
    expect(photos[0]).toMatchObject({ report_id: 'r-g1', question_id: 'x2' })
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Просмотр: после закрытия фокус возвращается на фото.
    await question.getByRole('button', { name: 'Открыть фото 2' }).click()
    await page.keyboard.press('Escape')
    await expect(question.getByRole('button', { name: 'Открыть фото 2' })).toBeFocused()

    // Удаление: фокус переходит на соседнее фото.
    await question.getByRole('button', { name: 'Открыть фото 1' }).click()
    const dialog = page.getByRole('dialog', { name: 'Фото' })
    await expect(dialog.getByRole('img', { name: 'Фото' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Удалить фото' }).click()
    await expect(question.getByRole('button', { name: /Открыть фото/ })).toHaveCount(1)
    await expect(question.getByRole('button', { name: 'Открыть фото 1' })).toBeFocused()
    await expect.poll(() => serverVisits(page).photos.length).toBe(1)
    expect(serverVisits(page).files).toHaveLength(1)

    // После перезагрузки фото с сервера на месте.
    await page.reload()
    await expect(
      page
        .getByRole('region', { name: 'Меню подали позже 10 минут' })
        .getByRole('button', { name: /Открыть фото/ }),
    ).toHaveCount(1)
  })

  test('файл не картинка — понятная ошибка', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1/form/s1')
    const question = page.getByRole('region', { name: 'Меню подали позже 10 минут' })
    await question.locator('input[type=file]').setInputFiles({
      name: 'photo.heic',
      mimeType: 'image/heic',
      buffer: Buffer.from('не картинка'),
    })
    await expect(question.getByRole('alert')).toHaveText(/Не удалось открыть фото/)
  })
})
