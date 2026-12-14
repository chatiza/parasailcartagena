import { addDays, monthLabel, shortDay, todayIso } from '../../format'

/**
 * Periodo de las pestañas de «Anuncios»: un mes calendario (con meta e indicadores) o un rango (Hoy, Ayer, 7 y 15 días, personalizado).
 * Los límites son los de la API y la base: hasta 24 meses atrás, nunca después de hoy y de máximo 400 días.
 */
export type RangeKey = 'today' | 'yesterday' | '7d' | '15d' | 'custom'
export type Period = { kind: 'month'; month: string } | { kind: 'range'; key: RangeKey; from: string; to: string }

export const MAX_DAYS = 400
const MONTHS_BACK = 24

export const monthPeriod = (month: string): Period => ({ kind: 'month', month })

/** Hoy, Ayer, los últimos 7 días o los últimos 15 (siempre terminan hoy, menos «Ayer»). */
export function quickRange(key: Exclude<RangeKey, 'custom'>, today: string = todayIso()): Period {
  if (key === 'today') return { kind: 'range', key, from: today, to: today }
  if (key === 'yesterday') return { kind: 'range', key, from: addDays(today, -1), to: addDays(today, -1) }
  return { kind: 'range', key, from: addDays(today, key === '7d' ? -6 : -14), to: today }
}

/** Lo que se manda a la API (`month` o `from` + `to`). */
export const periodParams = (p: Period): Record<string, string> => (p.kind === 'month' ? { month: p.month } : { from: p.from, to: p.to })
export const periodMonth = (p: Period): string => (p.kind === 'month' ? p.month : p.from.slice(0, 7))
/** Un mes que todavía no empieza no tiene gasto ni ventas. */
export const isFuturePeriod = (p: Period, today: string = todayIso()): boolean => p.kind === 'month' && p.month > today.slice(0, 7)

export function periodText(p: Period): string {
  if (p.kind === 'month') return monthLabel(`${p.month}-01`)
  return p.from === p.to ? shortDay(p.from) : `${shortDay(p.from)} – ${shortDay(p.to)}`
}

/** Valida un rango personalizado; devuelve el texto del problema o null si sirve. */
export function customError(from: string, to: string, today: string = todayIso()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return 'Elige las dos fechas.'
  if (from > to) return 'La fecha de inicio no puede ser después de la de fin.'
  if (to > today) return 'No hay datos de días que todavía no llegan.'
  const limit = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - MONTHS_BACK, 1)).toISOString().slice(0, 10)
  if (from < limit) return 'Solo se consultan los últimos 24 meses.'
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > MAX_DAYS) return `El rango puede tener como máximo ${MAX_DAYS} días.`
  return null
}
