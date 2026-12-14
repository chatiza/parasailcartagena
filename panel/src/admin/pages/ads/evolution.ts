import { adCodeOf } from '../../../lib/adCodes'

/**
 * Gráfica «Evolución por código de anuncio» (Atribución): por cada código, el gasto de cada día (Meta, día por día) y lo vendido cada día a los
 * clientes que entraron por ese código (nuestras ventas, por fecha de venta). Con eso salen el ROAS acumulado, el gasto diario y el revenue diario.
 * Solo anuncios de venta (PC-AD…): los de tráfico (PC-TR) no buscan ventas. Se muestran los que más gastaron (máximo 8: más líneas no se leen).
 */
export type EvoMode = 'roas' | 'spend' | 'revenue'

export interface EvoSeries {
  code: string
  spend: number[]
  revenue: number[]
  totalSpend: number
}

export const MAX_SERIES = 8

export function evolution(
  days: string[],
  ads: { ad: string; spend: number[] }[],
  sales: { day: string; code: string | null; net_cop: number }[],
  limit = MAX_SERIES,
): EvoSeries[] {
  const index = new Map(days.map((d, i) => [d, i]))
  const by = new Map<string, EvoSeries>()
  for (const a of ads) {
    const code = adCodeOf(a.ad)
    if (!code || code.startsWith('PC-TR')) continue
    const s = by.get(code) ?? { code, spend: days.map(() => 0), revenue: days.map(() => 0), totalSpend: 0 }
    a.spend.forEach((v, i) => {
      if (i < days.length) s.spend[i]! += v
    })
    s.totalSpend = s.spend.reduce((n, v) => n + v, 0)
    by.set(code, s)
  }
  for (const v of sales) {
    const s = v.code ? by.get(v.code) : undefined
    const i = index.get(v.day)
    if (s && i !== undefined) s.revenue[i]! += v.net_cop
  }
  return [...by.values()].filter((s) => s.totalSpend > 0).sort((a, b) => b.totalSpend - a.totalSpend || a.code.localeCompare(b.code)).slice(0, limit)
}

/** Los valores de una serie en el modo elegido. ROAS acumulado: lo vendido hasta ese día ÷ lo gastado hasta ese día (vacío mientras no haya gasto). */
export function seriesValues(s: EvoSeries, mode: EvoMode): (number | null)[] {
  if (mode === 'spend') return s.spend
  if (mode === 'revenue') return s.revenue
  let spend = 0
  let revenue = 0
  return s.spend.map((v, i) => {
    spend += v
    revenue += s.revenue[i] ?? 0
    return spend > 0 ? revenue / spend : null
  })
}
