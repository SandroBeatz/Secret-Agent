/** После неудачной проверки полей переводит фокус на первое поле с ошибкой: диктор прочтёт её. */
export function focusFirstInvalid(form: HTMLFormElement) {
  requestAnimationFrame(() =>
    form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus(),
  )
}
