import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInAs } from './supabase'

test.describe('доска периода', () => {
  test('куратор назначает агента и переназначает отказ', async ({ page }, info) => {
    await signInAs(page, 'curator')
    await page.goto('/curator')
    await expect(page.getByRole('heading', { level: 1, name: 'Доска периода' })).toBeVisible()
    await expect(page.getByText('Период 16–31 декабря', { exact: false })).toBeVisible()
    await expect(
      page.getByText('Данияр К. отказался от Капито, Карпинка, 31: Заболел'),
    ).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    if (info.project.name === 'phone') {
      await expect(page.getByRole('tab', { name: 'Не назначено · 1' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
    } else {
      await expect(page.getByRole('heading', { level: 2, name: /На проверке/ })).toBeVisible()
      await expect(page.getByText('Чек 2 340 сом, выше лимита на 340 сом')).toBeVisible()
    }

    // Назначение: сначала те, кто здесь не был; повтор — с предупреждением.
    await page.getByRole('button', { name: 'Назначить: Капито, Фрунзе, 112' }).click()
    const dialog = page.getByRole('dialog', { name: 'Назначить агента' })
    const agents = dialog.getByRole('group', { name: 'Агент', exact: true }).getByRole('radio')
    await expect(agents).toHaveCount(3)
    await dialog.getByRole('radio', { name: /Бекзат Т\./ }).check()
    await expect(dialog.getByText(/Агент уже был здесь 2 декабря/)).toBeVisible()
    await dialog.getByText('Не были здесь').click()
    await expect(agents).toHaveCount(2)
    await dialog.getByRole('radio', { name: /Алина С\./ }).check()
    await dialog
      .getByLabel('Обязательно в визите')
      .fill('Горячее + десерт\nОплата картой\nПрийти вдвоём')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await dialog.getByRole('button', { name: 'Назначить Алина С.' }).click()
    await expect(page.getByText('Назначено: Алина С.')).toBeVisible()

    // Отказ: переназначаем другому.
    await page
      .getByRole('button', { name: /Переназначить: Капито, Карпинка, 31/ })
      .first()
      .click()
    const again = page.getByRole('dialog', { name: 'Назначить агента' })
    await again.getByRole('radio', { name: /Арсен М\./ }).check()
    await again.getByRole('button', { name: 'Назначить Арсен М.' }).click()
    await expect(page.getByText('Назначено: Арсен М.')).toBeVisible()
    await expect(page.getByText(/отказался от/)).toHaveCount(0)
  })

  test('отмена задания требует причину', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'Хватает проверки на компьютере')
    await signInAs(page, 'curator')
    await page.goto('/curator')
    await page.getByRole('button', { name: /Отменить задание: Нават, Ахунбаева, 129/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Отменить задание?' })
    await dialog.getByRole('button', { name: 'Отменить задание' }).click()
    await expect(dialog.getByText('Напишите причину или комментарий.')).toBeVisible()
    await dialog.getByLabel('Причина').fill('Закрыто на ремонт')
    await dialog.getByRole('button', { name: 'Отменить задание' }).click()
    await expect(page.getByText('Задание отменено')).toBeVisible()
    await expect(page.getByText('Ахунбаева, 129')).toHaveCount(0)
  })
})
