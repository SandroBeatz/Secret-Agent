/** Крутилка. Сама ничего не объявляет: текст для экранного диктора даёт тот, кто её показывает. */
export function Spinner({ size = 24 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />
}
