import type { Role } from '../app/nav'
import { assignmentError } from './assignments'
import type { NotifyPrefs, PushEvent } from './pushRules'
export { PUSH_EVENTS, eventOn, pushOn, type NotifyPrefs } from './pushRules'
import { getSupabase } from './supabase'

// Настройки и профиль (#29): имя, телефон, пароль, пуши по событиям своей роли.

export interface MyProfile {
  full_name: string
  phone: string | null
  email: string | null
  role: Role
  city_name: string | null
  curator_name: string | null
  notify_prefs: NotifyPrefs
}

export function withEvent(prefs: NotifyPrefs, kind: PushEvent, on: boolean): NotifyPrefs {
  return { ...prefs, events: { ...prefs.events, [kind]: on } }
}

export type ProfileError =
  | 'name_required'
  | 'phone_invalid'
  | 'phone_taken'
  | 'wrong_password'
  | 'weak_password'
  | 'same_password'
  | 'forbidden'
  | 'network'
  | 'server'

interface DbError {
  code?: string
  hint?: string | null
  message?: string
}

export function profileError(error: DbError): ProfileError {
  if (error.code === '28P01') return 'wrong_password'
  if (error.code === '23505') return 'phone_taken'
  if (error.code === '23514') {
    if (error.hint === 'name_required') return 'name_required'
    if (error.hint === 'weak_password') return 'weak_password'
    if (error.hint === 'same_password') return 'same_password'
    // Проверка формата телефона в таблице profiles.
    if (/phone/.test(error.message ?? '')) return 'phone_invalid'
    return 'server'
  }
  const kind = assignmentError(error)
  return kind === 'forbidden' || kind === 'network' ? kind : 'server'
}

type Result<T> = { data: T; error: null } | { data: null; error: ProfileError }

export async function loadMyProfile(): Promise<Result<MyProfile>> {
  const { data, error } = await getSupabase().rpc('my_profile')
  if (error) return { data: null, error: profileError(error) }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return { data: null, error: 'forbidden' }
  return { data: row as MyProfile, error: null }
}

export async function updateMyProfile(
  fullName: string,
  phone: string | null,
): Promise<ProfileError | null> {
  const { error } = await getSupabase().rpc('update_my_profile', {
    full_name: fullName,
    phone: phone ?? '',
  })
  return error ? profileError(error) : null
}

export async function saveNotifyPrefs(prefs: NotifyPrefs): Promise<ProfileError | null> {
  const { error } = await getSupabase().rpc('set_notify_prefs', { prefs: prefs as never })
  return error ? profileError(error) : null
}

export async function changeMyPassword(
  current: string,
  next: string,
): Promise<ProfileError | null> {
  const { error } = await getSupabase().rpc('change_my_password', {
    current_password: current,
    new_password: next,
  })
  return error ? profileError(error) : null
}

/** «АМ» из «Арсен Маматов». */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}
