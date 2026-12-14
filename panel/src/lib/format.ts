import type { Money } from '../config/types.js'

/** Formato colombiano: $150.000. Solo para importes configurados y aprobados. */
export function formatCOP(value: number): string {
  const rounded = Math.round(value)
  const sign = rounded < 0 ? '-' : ''
  return `${sign}$${Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`
}

export const isMoney = (m: Money): m is number => typeof m === 'number' && Number.isFinite(m) && m >= 0
