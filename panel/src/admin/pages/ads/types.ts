/* Tipos y nombres compartidos por las pestañas de «Anuncios». */
import type { Stage } from '../../../lib/funnel'

export interface Kpis {
  month: string
  today: string
  is_current: boolean
  is_future: boolean
  days_in_month: number
  days_elapsed: number
  days_left: number
  goal: { sales_cop: number | null; bookings: number | null } | null
  team: { sales_cop: number; bookings: number; passengers: number }
  previous: { sales_cop: number; bookings: number; until: string }
  by_advisor: { name: string; sales_cop: number; bookings: number }[]
  daily: { day: string; sales_cop: number; bookings: number }[]
}

/** De dónde vino una venta: un anuncio de venta, uno de tráfico, WhatsApp o llamada sin anuncio, o la web. */
export type Origin = 'ad' | 'traffic' | 'whatsapp' | 'call' | 'web' | 'other'
export const ORIGIN_NAME: Record<Origin, string> = {
  ad: 'Anuncios de venta',
  traffic: 'Anuncios de tráfico',
  whatsapp: 'WhatsApp sin anuncio',
  call: 'Llamada sin anuncio',
  web: 'Web',
  other: 'Otros (no vienen de anuncios)',
}

/** Resumen de un periodo (GET /api/admin/ads-summary). */
export interface AdsSummary {
  from: string
  to: string
  sales: { count: number; revenue_cop: number; adults: number; children: number; infants: number }
  from_ads: { count: number; revenue_cop: number }
  by_origin: { origin: Origin; sales: number; revenue_cop: number }[]
  by_experience: { experience: string; sales: number; revenue_cop: number; people: number }[]
  /** Por la experiencia del anuncio por el que ENTRÓ el cliente. */
  by_entry: { entry: string; leads: number; sales: number; revenue_cop: number }[]
  cross: { entry: string; bought: string; sales: number; revenue_cop: number }[]
  by_day: { day: string; sales: number; revenue_cop: number }[]
}

export interface SaleRow {
  id: string
  /** Celular del cliente (de la reserva): abre su conversación en Superchat. */
  phone?: string | null
  day: string
  channel: string
  /** Venta web: de dónde llegó el cliente (canal guardado al reservar o utm_source). Lo agrega el servidor desde la reserva. */
  web_origin?: string | null
  name: string
  product: string
  people: number
  net_cop: number
  code: string | null
  /** La marcó el administrador como «otros» (no viene de un anuncio). Solo con la actualización de la base «ventas otros». */
  other?: boolean
  /** El origen lo puso el administrador a mano (anuncio u «otros»). Solo con la actualización de la base «cambiar origen». */
  manual?: boolean
  /** Código de anuncio del primer cliente de Superchat con ese celular (también en ventas de la web): sugerencia al cambiar el origen. */
  lead_code?: string | null
  /**
   * El «Origen del Lead» del cliente en Superchat cuando NO vino por un anuncio (Web 2, Instagram…): es el origen que se muestra para una venta
   * sin anuncio. Solo con la actualización de la base «origen del lead».
   */
  lead_origin?: string | null
}
/** Las ventas más recientes de un periodo (GET /api/admin/ads-sales). */
export interface AdsSales {
  from: string
  to: string
  total: number
  rows: SaleRow[]
}

/** Los clientes que escribieron en un periodo (GET /api/admin/ads-leads). Sin nombres, mensajes ni etiquetas; del celular, solo los últimos 4 dígitos. */
export interface AdsLeads {
  from: string
  to: string
  total: number
  with_code: number
  /** Cuántos ya tienen su etapa leída de Superchat (el resto cuenta como «otros» hasta la siguiente sincronización). */
  stage_known: number
  by_day: { day: string; leads: number; with_code: number }[]
  /** El código del anuncio, «Web» u «Otro». */
  by_origin: { origin: string; leads: number }[]
  by_stage: { stage: Stage; leads: number }[]
  by_origin_stage: { origin: string; stage: Stage; leads: number }[]
  closed: { sales: number; from_period_leads: number; from_earlier_leads: number; without_lead: number }
  recent: { arrived_at: string; origin: string; stage: Stage; phone_tail: string }[]
}

/** Un cambio de la bitácora: de Meta (automático) o una nota del equipo. */
export interface ChangeRow {
  id: number
  at: string
  source: 'meta' | 'note'
  kind: string
  description: string
  affected: string | null
  object_id: string | null
  object_type: 'campaign' | 'adset' | 'ad' | 'account' | null
}
export interface Changelog {
  from: string
  to: string
  total: number
  rows: ChangeRow[]
}
export const KIND_NAME: Record<string, string> = {
  presupuesto: 'Presupuesto',
  estado: 'Estado',
  publico: 'Segmentación',
  meta_optimizacion: 'Meta de optimización',
  puja: 'Puja',
  creativo: 'Creativo',
  nombre: 'Nombre',
  creacion: 'Creación',
  nota: 'Nota del equipo',
  otro: 'Otro',
}
/** Los cambios que pueden mover resultados: los que tiene sentido comparar (un cambio de nombre u «otro» no). */
export const COMPARABLE = new Set(['presupuesto', 'estado', 'publico', 'meta_optimizacion', 'puja', 'creativo', 'creacion', 'nota'])
/** Día (AAAA-MM-DD) en hora de Colombia de un instante. */
export const dayOf = (iso: string): string => new Date(Date.parse(iso) - 5 * 3_600_000).toISOString().slice(0, 10)

/** Las experiencias de la campaña de ventas, en el orden del tablero (hoy solo Parasail). */
export const EXPERIENCES = ['parasail'] as const
export const EXPERIENCE_NAME: Record<string, string> = { parasail: 'Parasail', otro: 'Otros planes' }
export const experienceName = (id: string): string => EXPERIENCE_NAME[id] ?? id

export const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null)
export const dec = (n: number, d = 2): string => n.toLocaleString('es-CO', { maximumFractionDigits: d })
export const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('es-CO')} ${n === 1 ? one : many}`
