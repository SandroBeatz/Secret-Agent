import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import '../i18n'

afterEach(cleanup)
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
