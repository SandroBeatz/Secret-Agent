import { assert, assertEquals } from 'jsr:@std/assert@1'
import { cleanCode, CODE_LENGTH, hashCode, newCode } from './code.ts'

Deno.test('код: 16 знаков группами по 4, разные при каждом выпуске', () => {
  const a = newCode()
  assert(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(a), a)
  assert(a !== newCode())
  assertEquals(cleanCode(a)?.length, CODE_LENGTH)
})

Deno.test('код из адреса: регистр и дефисы не важны, мусор отклоняется', () => {
  assertEquals(cleanCode('abcd-efgh-jkmn-pqrs'), 'ABCDEFGHJKMNPQRS')
  assertEquals(cleanCode('ABCD EFGH JKMN PQRS'), 'ABCDEFGHJKMNPQRS')
  assertEquals(cleanCode('ABCD-EFGH-JKMN-PQR'), null)
  assertEquals(cleanCode('ABCD-EFGH-JKMN-PQR0'), null)
  assertEquals(cleanCode(42), null)
})

Deno.test('хеш — 64 шестнадцатеричных знака, как требует база', async () => {
  const h = await hashCode('ABCDEFGHJKMNPQRS')
  assert(/^[0-9a-f]{64}$/.test(h))
  assertEquals(h, await hashCode('ABCDEFGHJKMNPQRS'))
})

Deno.test('код: только знаки без похожих 0/O и 1/I, все знаки алфавита встречаются', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 500; i++) for (const ch of newCode().replaceAll('-', '')) seen.add(ch)
  for (const ch of '01OI') assert(!seen.has(ch), ch)
  // 32 знака по 500×16 выборкам: пропуск хоть одного почти невозможен.
  assertEquals(seen.size, 32)
})

Deno.test('код: похожие знаки и лишняя длина отклоняются, а не исправляются', () => {
  assertEquals(cleanCode('ABCD-EFGH-JKMN-PQRO'), null)
  assertEquals(cleanCode('ABCD-EFGH-JKMN-PQR1'), null)
  assertEquals(cleanCode('ABCD-EFGH-JKMN-PQRI'), null)
  assertEquals(cleanCode('ABCD-EFGH-JKMN-PQRS-T'), null)
  assertEquals(cleanCode(''), null)
  assertEquals(cleanCode(null), null)
  assertEquals(cleanCode(undefined), null)
  assertEquals(cleanCode(['ABCD-EFGH-JKMN-PQRS']), null)
  // Кириллица, похожая на латиницу, — не код.
  assertEquals(cleanCode('АВСD-EFGH-JKMN-PQRS'), null)
  assertEquals(cleanCode('  abcd-efgh-jkmn-pqrs\n'), 'ABCDEFGHJKMNPQRS')
})

Deno.test('хеш считается от очищенного кода: запись ссылки не меняет хеш', async () => {
  const a = await hashCode(cleanCode('abcd-efgh-jkmn-pqrs')!)
  const b = await hashCode(cleanCode('ABCDEFGHJKMNPQRS')!)
  assertEquals(a, b)
  assert(a !== (await hashCode('ABCDEFGHJKMNPQRT')))
})
