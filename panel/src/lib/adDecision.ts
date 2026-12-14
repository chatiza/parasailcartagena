/* Compartido: lo usan la pantalla «Atribución» y el reporte diario (servidor). */
/**
 * «Decisión» de cada campaña, conjunto o anuncio en «Atribución»: Escalar, Optimizar, Pausar o Esperar datos.
 *
 * Regla (ROAS fijo, acordada con el administrador):
 *  · Tráfico a Instagram (PC-TR): no busca ventas → sin decisión de ROAS.
 *  · Menos del gasto mínimo o menos de los días mínimos → «Esperar datos» (todavía no hay con qué decidir).
 *  · ROAS ≥ escalar → Escalar · ROAS ≥ optimizar → Optimizar · por debajo → Pausar.
 * El ROAS es lo vendido a los clientes que entraron por ese anuncio ÷ lo gastado en él.
 */
export type Decision = 'escalar' | 'optimizar' | 'pausar' | 'esperar' | 'trafico'

export interface DecisionRules {
  /** ROAS desde el que se recomienda escalar. */
  scale: number
  /** ROAS desde el que se recomienda optimizar (por debajo, pausar). */
  optimize: number
  /** Gasto mínimo (COP) para decidir. */
  minSpend: number
  /** Días con gasto mínimos para decidir. */
  minDays: number
}

export const DEFAULT_RULES: DecisionRules = { scale: 8, optimize: 4, minSpend: 80_000, minDays: 3 }

export interface DecisionInput {
  spend: number
  sales: number
  revenue: number
  /** Días con gasto en el periodo; `null` si no se sabe (Meta día por día no respondió): entonces no se exige. */
  days: number | null
  traffic?: boolean
}

export interface DecisionResult {
  decision: Decision
  /** Por qué, en una frase (va en el `title` de la etiqueta). */
  why: string
}

const x = (n: number): string => `${n.toLocaleString('es-CO', { maximumFractionDigits: 2 })}x`
const cop = (n: number): string => `$${Math.round(n).toLocaleString('es-CO')}`

/** La decisión de una fila; `null` si no gastó (no hay nada que decidir). */
export function decide(i: DecisionInput, r: DecisionRules = DEFAULT_RULES): DecisionResult | null {
  if (i.traffic) return { decision: 'trafico', why: 'Anuncio de tráfico a Instagram: no busca ventas, no se decide por ROAS.' }
  if (!(i.spend > 0)) return null
  if (i.spend < r.minSpend) return { decision: 'esperar', why: `Lleva ${cop(i.spend)} de ${cop(r.minSpend)} de gasto mínimo para decidir.` }
  if (i.days !== null && i.days < r.minDays) return { decision: 'esperar', why: `Lleva ${i.days} ${i.days === 1 ? 'día' : 'días'} con gasto; se decide desde el día ${r.minDays}.` }
  const roas = i.revenue / i.spend
  if (roas >= r.scale) return { decision: 'escalar', why: `ROAS ${x(roas)}: igual o mayor a ${x(r.scale)}.` }
  if (roas >= r.optimize) return { decision: 'optimizar', why: `ROAS ${x(roas)}: entre ${x(r.optimize)} y ${x(r.scale)}.` }
  return { decision: 'pausar', why: i.sales === 0 ? `Gastó ${cop(i.spend)} sin ventas.` : `ROAS ${x(roas)}: por debajo de ${x(r.optimize)}.` }
}

export const DECISION_LABEL: Record<Decision, string> = {
  escalar: 'Escalar',
  optimizar: 'Optimizar',
  pausar: 'Pausar',
  esperar: 'Esperar',
  trafico: 'Tráfico',
}
