import { adCodeOf, experienceOfCode } from '../../../lib/adCodes'
import type { AdAttribution, MetaAdsData } from '../MetaAds'
import { EXPERIENCES, experienceName, ratio, type AdsSummary } from './types'

/** Lo que mide una ventana de fechas (antes o después de un cambio). */
export interface Metrics {
  spend: number
  conversations: number
  costPerConversation: number | null
  leads: number
  sales: number
  revenue: number
  cac: number | null
  roas: number | null
}
/** Las tres fuentes de una ventana: gasto de Meta, ventas y clientes del periodo, y atribución por anuncio. */
export interface WindowData {
  meta: MetaAdsData
  summary: AdsSummary
  attribution: AdAttribution
}

const isTraffic = (ad: string): boolean => (adCodeOf(ad) ?? '').startsWith('PC-TR')

function build(spend: number, conversations: number, leads: number, sales: number, revenue: number): Metrics {
  // Sin gasto no hay costo ni retorno que calcular («—», nunca $ 0).
  return { spend, conversations, costPerConversation: spend > 0 ? ratio(spend, conversations) : null, leads, sales, revenue, cac: spend > 0 ? ratio(spend, sales) : null, roas: ratio(revenue, spend) }
}

/** La cuenta (campaña de ventas, sin tráfico): gasto y conversaciones de Meta, y clientes y ventas que vienen de anuncios de venta. */
export function accountMetrics(w: WindowData): Metrics {
  const ads = w.meta.ads.filter((a) => !isTraffic(a.ad))
  return build(
    ads.reduce((n, a) => n + a.spend, 0),
    ads.reduce((n, a) => n + a.conversations, 0),
    w.summary.by_entry.reduce((n, e) => n + e.leads, 0),
    w.summary.from_ads.count,
    w.summary.from_ads.revenue_cop,
  )
}

/** El objeto que cambió (campaña, conjunto o anuncio de venta); `null` si no es de la campaña de ventas o no tuvo gasto en la ventana. */
export function entityMetrics(w: WindowData, type: string | null, id: string | null): Metrics | null {
  if (!id || !type || type === 'account') return null
  const ads = w.meta.ads.filter((a) => !isTraffic(a.ad) && (type === 'campaign' ? a.campaign_id === id : type === 'adset' ? a.adset_id === id : a.ad_id === id))
  if (ads.length === 0) return null
  const codes = new Set(ads.map((a) => adCodeOf(a.ad)).filter((c): c is string => !!c))
  const mine = w.attribution.by_code.filter((c) => codes.has(c.code))
  return build(
    ads.reduce((n, a) => n + a.spend, 0),
    ads.reduce((n, a) => n + a.conversations, 0),
    mine.reduce((n, c) => n + c.leads, 0),
    mine.reduce((n, c) => n + c.sales, 0),
    mine.reduce((n, c) => n + c.revenue_cop, 0),
  )
}

/** Una fila por experiencia: gasto y conversaciones por el 2.º dígito del código; clientes y ventas por el anuncio de entrada. */
export function experienceMetrics(w: WindowData): { id: string; name: string; m: Metrics }[] {
  return EXPERIENCES.map((e) => {
    const ads = w.meta.ads.filter((a) => experienceOfCode(adCodeOf(a.ad)) === e)
    const entry = w.summary.by_entry.find((x) => x.entry === e)
    return { id: e, name: experienceName(e), m: build(ads.reduce((n, a) => n + a.spend, 0), ads.reduce((n, a) => n + a.conversations, 0), entry?.leads ?? 0, entry?.sales ?? 0, entry?.revenue_cop ?? 0) }
  })
}

const dayMs = 86_400_000
const shift = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * dayMs).toISOString().slice(0, 10)
const daysIn = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs) + 1

export interface Windows {
  before: { from: string; to: string; days: number }
  after: { from: string; to: string; days: number }
  /** La ventana de después tiene todos los días pedidos. */
  complete: boolean
}
/**
 * Ventanas de igual duración a cada lado del día del cambio (el día del cambio queda fuera porque mezcla los dos estados). `null` si el cambio es
 * de hoy: todavía no hay días después. El «después» no pasa de hoy.
 */
export function windowsFor(changeDay: string, days: number, today: string): Windows | null {
  const afterFrom = shift(changeDay, 1)
  if (afterFrom > today) return null
  const afterTo = shift(changeDay, days) < today ? shift(changeDay, days) : today
  return {
    before: { from: shift(changeDay, -days), to: shift(changeDay, -1), days },
    after: { from: afterFrom, to: afterTo, days: daysIn(afterFrom, afterTo) },
    complete: daysIn(afterFrom, afterTo) === days,
  }
}
