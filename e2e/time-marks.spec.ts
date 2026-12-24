import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { serverVisits, setNetwork, signInAs } from './supabase'

// Отметки времени во время визита (#43). В макете вопрос x2 «Меню подали позже 10 минут»
// связан с отметками «Сел за стол» → «Принесли меню»: дольше 10 минут — штраф «Да».

test.describe('отметки времени', () => {
  test('без сети: отметки, исправление, минуты и предложенный балл; агент выбирает другой', async ({
    page,
  }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent')
    await expect(page.getByRole('heading', { level: 2, name: 'Сейчас в работе' })).toBeVisible()
    await page.goto('/agent/tasks/g1/form')
    const card = page.getByRole('region', { name: 'Отметки времени' })
    await expect(card).toBeVisible()

    await setNetwork(page, false)
    await card.getByRole('button', { name: 'Отметить сейчас: Сел за стол' }).click()
    await card.getByRole('button', { name: 'Отметить сейчас: Принесли меню' }).click()
    await expect(card.getByRole('button', { name: 'Отметить сейчас: Сел за стол' })).toBeHidden()

    // Исправить время вручную: визит начался 20 декабря в 13:00 по Бишкеку.
    await card.getByRole('button', { name: /^Исправить отметку «Сел за стол»/ }).click()
    await card.getByLabel('Время: Сел за стол').fill('13:02')
    await card.getByRole('button', { name: 'Готово' }).click()
    await card.getByRole('button', { name: /^Исправить отметку «Принесли меню»/ }).click()
    await card.getByLabel('Время: Принесли меню').fill('13:15')
    await card.getByRole('button', { name: 'Готово' }).click()
    await expect(card.getByText('13:02')).toBeVisible()
    await expect(card.getByText('13:15')).toBeVisible()

    // Отметку можно очистить и поставить заново.
    await card.getByRole('button', { name: /^Исправить отметку «Сел за стол»/ }).click()
    await card.getByRole('button', { name: 'Очистить' }).click()
    await card.getByRole('button', { name: 'Отметить сейчас: Сел за стол' }).click()
    await card.getByRole('button', { name: /^Исправить отметку «Сел за стол»/ }).click()
    await card.getByLabel('Время: Сел за стол').fill('13:02')
    await card.getByRole('button', { name: 'Готово' }).click()
    expect(serverVisits(page).reports.find((r) => r.id === 'r-g1')?.time_marks).toEqual({})
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // На вопросе: минуты и предложенный вариант; агент выбирает другой.
    await page.getByRole('link', { name: 'Продолжить: Входная группа' }).click()
    const question = page.getByRole('region', { name: 'Меню подали позже 10 минут' })
    await expect(question.getByText('От «Сел за стол» до «Принесли меню»: 13 мин')).toBeVisible()
    await expect(question.getByText('Предложено: Да (−5)')).toBeVisible()
    const options = page.getByRole('group', { name: 'Меню подали позже 10 минут' })
    await options.getByRole('button', { name: /Нет/ }).click()
    await expect(options.getByRole('button', { name: /Нет/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // Предложение остаётся: его можно принять одной кнопкой.
    await expect(
      question.getByRole('button', { name: 'Выбрать предложенный вариант: Да (−5)' }),
    ).toBeVisible()

    // Сеть вернулась: отметки и ответ на сервере.
    await setNetwork(page, true)
    await expect(page.getByText('Сохранено', { exact: true })).toBeVisible()
    await expect
      .poll(() => serverVisits(page).reports.find((r) => r.id === 'r-g1')?.time_marks)
      .toEqual({ seated: '2026-12-20T07:02:00.000Z', menu: '2026-12-20T07:15:00.000Z' })
    expect(serverVisits(page).answers.find((a) => a.question_id === 'x2')).toMatchObject({
      option_id: 'o3',
    })

    // «Выбрать» ставит предложенный вариант.
    await question.getByRole('button', { name: 'Выбрать предложенный вариант: Да (−5)' }).click()
    await expect(options.getByRole('button', { name: /Да/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(question.getByText('Выбран предложенный вариант: Да (−5)')).toBeVisible()
  })

  test('без отметок вопрос подсказывает, какие поставить', async ({ page }) => {
    await signInAs(page, 'agent')
    await page.goto('/agent/tasks/g1/form/s1')
    await expect(
      page
        .getByRole('region', { name: 'Меню подали позже 10 минут' })
        .getByText('Поставьте отметки «Сел за стол» и «Принесли меню» на экране разделов'),
    ).toBeVisible()
  })
})
