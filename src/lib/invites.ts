import { FunctionsHttpError } from '@supabase/supabase-js'
import { getSupabase } from './supabase'

/** Ошибка серверной функции agent-invite. Текст для каждой — в ru.ts, `invite.errors`. */
export type InviteError =
  | 'not_found'
  | 'expired'
  | 'used'
  | 'name_required'
  | 'phone_invalid'
  | 'phone_taken'
  | 'password_short'
  | 'password_weak'
  | 'rate_limited'
  | 'forbidden'
  | 'agent_deactivated'
  | 'network'
  | 'server_error'

export type InviteInfo =
  | { status: 'valid'; full_name: string; phone: string; curator_name: string; city_name: string }
  | { status: 'not_found' | 'expired' | 'used' }

export interface IssuedInvite {
  agent_id: string
  code: string
  expires_at: string
}

type Result<T> = { data: T; error: null } | { data: null; error: InviteError }

async function call<T>(body: Record<string, unknown>): Promise<Result<T>> {
  const { data, error } = await getSupabase().functions.invoke<T>('agent-invite', { body })
  if (!error) return { data: data as T, error: null }
  if (error instanceof FunctionsHttpError) {
    const answer = await (error.context as Response).json().catch(() => null)
    const code = (answer as { error?: unknown } | null)?.error
    return { data: null, error: typeof code === 'string' ? (code as InviteError) : 'server_error' }
  }
  return { data: null, error: 'network' }
}

/** Что показать на экране приглашения. */
export const inviteInfo = (code: string) => call<InviteInfo>({ action: 'info', code })

/** Агент задаёт имя, телефон и пароль. Возвращает телефон для входа. */
export const acceptInvite = (input: {
  code: string
  full_name: string
  phone: string
  password: string
}) => call<{ phone: string }>({ action: 'accept', ...input })

/** Куратор заводит агента и сразу получает ссылку. */
export const createAgent = (input: { full_name: string; phone: string }) =>
  call<IssuedInvite>({ action: 'create', ...input })

/** Новая ссылка агенту: прежняя перестаёт работать. Так же сбрасывается пароль. */
export const issueInvite = (agentId: string) =>
  call<IssuedInvite>({ action: 'issue', agent_id: agentId })

/** Адрес приглашения для отправки агенту. */
export function inviteUrl(code: string, origin = window.location.origin): string {
  return `${origin}/i/${code}`
}
