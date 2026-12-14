import type { DurationOption, ExperienceConfig, Money, Rates, SlotId } from '../config/types.js'
import { isMoney } from './format.js'

export type PriceLineKind = 'adult' | 'child' | 'group' | 'extra'

export interface PriceLine {
  key: string
  kind: PriceLineKind
  /** id del extra cuando `kind === 'extra'` */
  extraId?: string
  unit: Money
  qty: number
  /** `null` cuando falta la tarifa oficial: nunca 0. */
  subtotal: Money
}

export interface PriceBreakdown {
  lines: PriceLine[]
  /** Total solo si TODAS las líneas tienen tarifa oficial. De lo contrario `null`. */
  total: Money
  complete: boolean
}

export interface PricingInput {
  durationId: string
  slotId: SlotId | ''
  adults: number
  children: number
  extraIds: string[]
}

export function findDuration(exp: ExperienceConfig, durationId: string): DurationOption | undefined {
  return exp.durations.find((d) => d.id === durationId)
}

/** Tarifas efectivas para duración + horario (los ajustes por horario reemplazan campo a campo). */
export function resolveRates(duration: DurationOption, slotId: SlotId | ''): Rates {
  const over = slotId ? duration.slotRates?.[slotId] : undefined
  return {
    adult: over?.adult !== undefined ? over.adult : duration.rates.adult,
    child: over?.child !== undefined ? over.child : duration.rates.child,
    group: over?.group !== undefined ? over.group : duration.rates.group,
  }
}

const line = (key: string, kind: PriceLineKind, unit: Money, qty: number, extraId?: string): PriceLine => ({
  key,
  kind,
  extraId,
  unit,
  qty,
  subtotal: isMoney(unit) ? unit * qty : null,
})

/** Única fuente de verdad para los cálculos de precio. */
export function computePricing(exp: ExperienceConfig, input: PricingInput): PriceBreakdown {
  const duration = findDuration(exp, input.durationId)
  const pax = input.adults + input.children
  if (!duration || pax < 1) return { lines: [], total: null, complete: false }

  const rates = resolveRates(duration, input.slotId)
  const lines: PriceLine[] = []

  if (isMoney(rates.group)) {
    lines.push(line('group', 'group', rates.group, 1))
  } else {
    if (input.adults > 0) lines.push(line('adult', 'adult', rates.adult, input.adults))
    if (input.children > 0) lines.push(line('child', 'child', rates.child, input.children))
  }

  for (const extra of exp.extras) {
    if (!input.extraIds.includes(extra.id)) continue
    lines.push(line(`extra:${extra.id}`, 'extra', extra.price, extra.perPerson ? pax : 1, extra.id))
  }

  const complete = lines.length > 0 && lines.every((l) => l.subtotal !== null)
  const total = complete ? lines.reduce((sum, l) => sum + (l.subtotal ?? 0), 0) : null
  return { lines, total, complete }
}

/** Anticipo que se cobra en línea: porcentaje del total, en pesos enteros. Lo usan el modal y el servidor (misma cifra). */
export const depositAmount = (total: number, percent: number): number => Math.round((total * percent) / 100)

/**
 * Saldo del contrato: lo que falta por cobrar después del pago en línea (total − pagado). Nunca negativo.
 * Es la ÚNICA fórmula del saldo: la usan el modal, la página de retorno, la API y la hoja de Google.
 */
export const balanceDue = (total: number, paid: number): number => Math.max(0, total - paid)

/** Precio "desde" por adulto para la tarjeta del catálogo (null si no hay tarifa configurada). */
export function priceFromAdult(exp: ExperienceConfig, durationId?: string): number | null {
  const list = durationId ? exp.durations.filter((d) => d.id === durationId) : exp.durations
  const prices = list.map((d) => d.rates.adult).filter(isMoney)
  return prices.length ? Math.min(...prices) : null
}
