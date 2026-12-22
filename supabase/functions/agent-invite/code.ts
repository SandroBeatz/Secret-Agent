// Код ссылки-приглашения: 16 знаков из 32 (80 бит), без похожих 0/O и 1/I.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 16

export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH))
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length])
  return chars.join('').replace(/(.{4})(?=.)/g, '$1-')
}

/** Код из адреса или ввода: без дефисов и пробелов, заглавными. null — не похоже на код. */
export function cleanCode(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const code = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (code.length !== CODE_LENGTH) return null
  for (const ch of code) if (!ALPHABET.includes(ch)) return null
  return code
}

/** В базе хранится только SHA-256 от кода. */
export async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
