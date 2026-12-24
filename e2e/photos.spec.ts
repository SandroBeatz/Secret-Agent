import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { serverVisits, setNetwork, signInAs } from './supabase'

const PHOTO = 'e2e/fixtures/photo.png'

test.describe('фото визита', () => {
  test('в опроснике только пометка: при низком балле она становится «Нужно фото»', async ({
    page,
  }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1/form/s1')
    const question = page.getByRole('region', { name: 'Меню подали позже 10 минут' })
    await expect(question.getByText('Фото при низком балле')).toBeVisible()
    await expect(question.locator('input[type=file]')).toHaveCount(0)

    // «Да» — штраф −5: балл ниже максимального.
    await question.getByRole('button', { name: /^Да/ }).click()
    await expect(question.getByText('Нужно фото')).toBeVisible()
    await expect(question.getByText('Фото загрузите на последнем шаге')).toBeVisible()
    await expect(question.getByText('Фото при низком балле')).toHaveCount(0)

    await question.getByRole('button', { name: /^Нет/ }).click()
    await expect(question.getByText('Фото при низком балле')).toBeVisible()
    await expect(question.getByText('Нужно фото')).toHaveCount(0)
  })

  test('на шаге «Чек и отзыв»: напоминание, фото без сети уходят позже без вопроса, удаление', async ({
    page,
  }) => {
    await signInAs(page, 'agent')
    serverVisits(page).answers.push({
      report_id: 'r-g1',
      question_id: 'x2',
      option_id: 'o4',
      not_applicable: false,
      note: null,
    })
    await page.goto('/agent/tasks/g1/check')
    const block = page.getByRole('region', { name: 'Фото визита' })
    await expect(block.getByText('Фото к вопросам опросника')).toBeVisible()
    await expect(
      block.getByRole('listitem').filter({ hasText: 'Меню подали позже 10 минут' }),
    ).toBeVisible()
    await expect(block.getByText('0 из 15')).toBeVisible()

    await setNetwork(page, false)
    const gallery = block.getByRole('list', { name: 'Фото визита' })
    await gallery.locator('input[type=file]').setInputFiles([PHOTO, PHOTO])
    await expect(gallery.getByRole('button', { name: /Открыть фото/ })).toHaveCount(2)
    await expect(gallery.getByText('на телефоне')).toHaveCount(2)
    await expect(block.getByText('2 из 15')).toBeVisible()
    expect(serverVisits(page).photos).toHaveLength(0)

    await setNetwork(page, true)
    await expect(gallery.getByText('на телефоне')).toHaveCount(0)
    await expect.poll(() => serverVisits(page).photos.length).toBe(2)
    await expect.poll(() => serverVisits(page).files.length).toBe(2)
    const { photos, files } = serverVisits(page)
    expect(files[0]).toMatch(/^g1\/[0-9a-f-]+\/[0-9a-f-]+\.jpg$/)
    expect(photos[0]).toMatchObject({ report_id: 'r-g1', question_id: null })
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // Просмотр: после закрытия фокус возвращается на фото.
    await gallery.getByRole('button', { name: 'Открыть фото 2' }).click()
    await page.keyboard.press('Escape')
    await expect(gallery.getByRole('button', { name: 'Открыть фото 2' })).toBeFocused()

    // Удаление: фокус переходит на соседнее фото.
    await gallery.getByRole('button', { name: 'Открыть фото 1' }).click()
    const dialog = page.getByRole('dialog', { name: 'Фото' })
    await expect(dialog.getByRole('img', { name: 'Фото' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Удалить фото' }).click()
    await expect(gallery.getByRole('button', { name: /Открыть фото/ })).toHaveCount(1)
    await expect(gallery.getByRole('button', { name: 'Открыть фото 1' })).toBeFocused()
    await expect.poll(() => serverVisits(page).photos.length).toBe(1)
    // Файл удаляется после строки: ждём и его, иначе проверка гонится с отправкой.
    await expect.poll(() => serverVisits(page).files.length).toBe(1)

    // После перезагрузки фото с сервера на месте; чек фото визита не считается.
    await page.reload()
    await expect(
      page.getByRole('list', { name: 'Фото визита' }).getByRole('button', { name: /Открыть фото/ }),
    ).toHaveCount(1)
  })

  test('не больше 15 фото: кнопка пропадает на лимите', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1/check')
    const block = page.getByRole('region', { name: 'Фото визита' })
    const gallery = block.getByRole('list', { name: 'Фото визита' })
    await gallery.locator('input[type=file]').setInputFiles(Array.from({ length: 16 }, () => PHOTO))
    await expect(gallery.getByRole('button', { name: /Открыть фото/ })).toHaveCount(15)
    await expect(block.getByText('Это максимум: 15 фото')).toBeVisible()
    await expect(gallery.locator('input[type=file]')).toHaveCount(0)
    await expect.poll(() => serverVisits(page).photos.length).toBe(15)
  })

  test('файл не картинка — понятная ошибка', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1/check')
    const block = page.getByRole('region', { name: 'Фото визита' })
    await block.locator('input[type=file]').setInputFiles({
      name: 'photo.heic',
      mimeType: 'image/heic',
      buffer: Buffer.from('не картинка'),
    })
    await expect(block.getByRole('alert')).toHaveText(/Не удалось открыть фото/)
  })
})

test.describe('фото визита: закрыли приложение без сети (tester)', () => {
  test('фото, снятые без сети, переживают закрытие вкладки и уходят при следующем запуске', async ({
    page,
    context,
  }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1/check')
    const block = page.getByRole('region', { name: 'Фото визита' })
    await expect(block.getByText('0 из 15')).toBeVisible()
    await setNetwork(page, false)
    await block
      .getByRole('list', { name: 'Фото визита' })
      .locator('input[type=file]')
      .setInputFiles([PHOTO, PHOTO, PHOTO])
    await expect(block.getByText('на телефоне')).toHaveCount(3)
    expect(serverVisits(page).photos).toHaveLength(0)
    await page.close()

    // Новый запуск с сетью: очередь из IndexedDB отправляется сама, без дублей.
    await context.setOffline(false)
    const next = await context.newPage()
    await signInAs(next, 'agent')
    await next.goto('/agent/tasks/g1/check')
    await expect.poll(() => serverVisits(next).photos.length).toBe(3)
    expect(serverVisits(next).photos.every((p) => p.question_id === null)).toBe(true)
    expect(new Set(serverVisits(next).photos.map((p) => p.id)).size).toBe(3)
    const gallery = next.getByRole('list', { name: 'Фото визита' })
    await expect(gallery.getByRole('button', { name: /Открыть фото/ })).toHaveCount(3)
    await expect(gallery.getByText('на телефоне')).toHaveCount(0)
  })
})
