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
