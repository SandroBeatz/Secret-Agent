// Копия лежит в supabase/functions/_shared/phone.ts (серверная функция agent-invite).
// Файлы должны совпадать: это проверяет src/lib/phone.test.ts.

/**
 * Номер Кыргызстана в едином формате +996XXXXXXXXX или null, если это не номер.
 * Принимает «0555 12 34 56», «555123456», «+996 555 123 456», «996555123456».
 */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, '')
  let national: string
  if (digits.length === 12 && digits.startsWith('996')) national = digits.slice(3)
  else if (digits.length === 10 && digits.startsWith('0')) national = digits.slice(1)
  // Девять цифр с нулём впереди — это местный формат 0XXX XX XX XX без одной цифры.
  else if (digits.length === 9 && !digits.startsWith('0')) national = digits
  else return null
  return `+996${national}`
}

/** Технический email агента в Supabase Auth: вход по телефону там требует СМС. */
export function agentLoginEmail(phone: string): string {
  return `${phone.slice(1)}@agent.invalid`
}

/** +996555123456 → «+996 555 12 34 56». */
export function formatPhone(phone: string): string {
  const m = /^\+996(\d{3})(\d{2})(\d{2})(\d{2})$/.exec(phone)
  return m ? `+996 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone
}
