import { fireEvent } from '@testing-library/react'

/**
 * Elige una fecha en el calendario de la marca (DateField), como lo haría una persona: abre el calendario, pasa de mes con
 * las flechas hasta ver el día y lo toca. `trigger` es el botón del campo (lo que devuelve getByLabelText con la etiqueta).
 * Devuelve el botón del día, para comprobar si estaba deshabilitado (fuera de rango).
 */
export function pickDate(trigger: HTMLElement, iso: string): HTMLElement {
  const wrap = trigger.parentElement!
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
  for (let i = 0; i < 400; i++) {
    const cell = wrap.querySelector<HTMLElement>(`[data-iso="${iso}"]`)
    if (cell) {
      fireEvent.click(cell)
      return cell
    }
    const shown = wrap.querySelector<HTMLElement>('[data-iso]')?.dataset.iso ?? ''
    const nav = wrap.querySelector<HTMLButtonElement>(`button[aria-label="${iso < shown ? 'Mes anterior' : 'Mes siguiente'}"]`)
    if (!nav || nav.disabled) throw new Error(`pickDate: ${iso} queda fuera del calendario`)
    fireEvent.click(nav)
  }
  throw new Error(`pickDate: no se encontró ${iso}`)
}

/** ¿El campo de fecha es obligatorio? (DateField lo marca con un campo oculto `required`). */
export const isDateRequired = (trigger: HTMLElement): boolean => Boolean(trigger.parentElement?.querySelector('input[required]'))
