/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Vitest не отдаёт CSS через ?raw, поэтому читаем файл с диска (тесты идут из корня проекта).
const css = readFileSync('src/styles/tokens.css', 'utf8')

/** Переменные одного блока: имя → значение. */
function vars(block: string): Map<string, string> {
  return new Map([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}

function block(selector: string): string {
  const start = css.indexOf(selector)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start)
  return css.slice(open + 1, css.indexOf('}', open))
}

describe('токены', () => {
  const light = vars(block(':root {'))
  const systemDark = vars(block(":root:not([data-theme='light'])"))
  const chosenDark = vars(block(":root[data-theme='dark']"))

  it('тёмная тема по системе и выбранная вручную одинаковы', () => {
    expect(chosenDark).toEqual(systemDark)
  })

  it('каждый цвет светлой темы есть в тёмной', () => {
    const colorNames = [...light].filter(([, v]) => /#|rgb|inset|block|none/.test(v))
    for (const [name] of colorNames) expect(systemDark.has(name), name).toBe(true)
  })

  it('тёмная тема не вводит переменных, которых нет в светлой', () => {
    for (const name of systemDark.keys()) expect(light.has(name), name).toBe(true)
  })
})
