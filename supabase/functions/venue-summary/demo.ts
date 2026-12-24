// Демо-режим ИИ-резюме (проект для презентации, ключа OpenAI нет): текст собирается по шаблону
// из тех же данных, что ушли бы в модель. Только факты из отчёта, ничего не придумывается.
import type { summaryInput } from './prompt.ts'

type Input = ReturnType<typeof summaryInput>

function visits(n: number) {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return `${n} визиту`
  return `${n} визитам`
}

function quoted(list: { text: string }[]) {
  return list.map((q) => `«${q.text}»`).join(', ')
}

export function demoSummary(input: Input): { summary: string; recommendations: string } {
  const place = `${input.venue.brand}, ${input.venue.address}`
  if (input.percent === null || input.visits === 0) {
    return {
      summary: `${place}: проверок за месяц не было, оценить работу заведения пока не по чему.`,
      recommendations: '— Дождаться результатов следующих визитов и вернуться к отчёту.',
    }
  }
  const parts = [`${place}: средний балл за месяц — ${input.percent}% по ${visits(input.visits)}.`]
  const change = input.changeToPreviousMonth
  if (change !== null) {
    parts.push(
      change === 0
        ? 'Результат на уровне прошлого месяца.'
        : `Это на ${Math.abs(change)} п. п. ${change > 0 ? 'выше' : 'ниже'}, чем в прошлом месяце (${input.previousMonthPercent}%).`,
    )
  }
  if (input.brandAveragePercent !== null) {
    const diff = input.percent - input.brandAveragePercent
    parts.push(
      diff === 0
        ? `Балл совпадает со средним по бренду (${input.brandAveragePercent}%).`
        : `Средний балл бренда — ${input.brandAveragePercent}%, заведение ${diff > 0 ? 'выше' : 'ниже'} на ${Math.abs(diff)} п. п.`,
    )
  }
  const strong = input.strongQuestions.slice(0, 3)
  const weak = input.weakQuestions.slice(0, 3)
  if (strong.length > 0) parts.push(`Лучше всего получается: ${quoted(strong)}.`)
  if (weak.length > 0) parts.push(`Требуют внимания: ${quoted(weak)}.`)

  const recommendations = weak.map((q) =>
    q.percent === null
      ? `Разобрать с командой пункт «${q.text}» и отработать стандарт на планёрке.`
      : `Разобрать с командой пункт «${q.text}» (сейчас ${q.percent}%) и отработать стандарт на планёрке.`,
  )
  const categories = input.categories.filter((c) => c.percent !== null)
  const weakest = categories.sort((a, b) => a.percent! - b.percent!)[0]
  if (weakest && weakest.percent! < 90) {
    recommendations.push(
      `Назначить ответственного за направление «${weakest.name}» (${weakest.percent}%) и проверить результат через две недели.`,
    )
  }
  if (input.notes.length > 0) {
    recommendations.push('Обсудить с персоналом замечания проверяющих из этого отчёта.')
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'Сохранить текущий уровень сервиса и отметить команду за хороший результат.',
    )
  }
  return {
    summary: parts.join(' '),
    recommendations: recommendations.map((r) => `— ${r}`).join('\n'),
  }
}
