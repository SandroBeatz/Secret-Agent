import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, vi } from 'vitest'
import '../i18n'
import { createQueryClient, getQueryClient, setQueryClientForTests } from '../lib/query'
import { QueryWrapper } from './query'

// Экраны грузят данные через TanStack Query: каждый тест получает свежий клиент без повторов,
// а render и renderHook сами оборачивают разметку в QueryClientProvider (как src/main.tsx).
beforeEach(() => {
  const client = createQueryClient()
  client.setDefaultOptions({
    queries: { ...client.getDefaultOptions().queries, retry: false },
    mutations: { ...client.getDefaultOptions().mutations, retry: false },
  })
  setQueryClientForTests(client)
})
vi.mock('@testing-library/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@testing-library/react')>()
  const render = ((ui: ReactNode, options?: object) =>
    actual.render(ui, { wrapper: QueryWrapper, ...options })) as typeof actual.render
  const renderHook = ((hook: (props: unknown) => unknown, options?: object) =>
    actual.renderHook(hook, { wrapper: QueryWrapper, ...options })) as typeof actual.renderHook
  return { ...actual, render, renderHook }
})

afterEach(cleanup)
afterEach(() => getQueryClient().clear())
// Офлайн-кеш, черновики и запомненный аккаунт не переходят из теста в тест.
afterEach(() => localStorage.clear())

// В jsdom у <dialog> нет showModal и close. Ведём себя как браузер: close шлёт событие close.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '')
}
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  if (!this.hasAttribute('open')) return
  this.removeAttribute('open')
  this.dispatchEvent(new Event('close'))
}
