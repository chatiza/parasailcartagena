import type { PayPlan } from './payPlans.js'
/**
 * Cotizaciones: reglas compartidas por el panel (armar y convertir), la página del cliente (/q/<enlace>) y el PDF del servidor.
 * La base (save_quote) vuelve a calcular y validar todo: esto es para mostrar lo mismo en todas partes.
 */

export interface QuoteItemInput {
  product_id: string | null
  name: string
  description: string
  date: string
  start_time: string
  adults: number
  children: number
  infants: number
  /** true = precio por persona (adultos + niños); false = precio fijo del producto (p. ej. un servicio con valor único). */
  per_person: boolean
  unit_price_cop: number
  discount_cop: number
}

/** Un producto tal como lo ve el cliente (enlace y PDF). */
export interface PublicQuoteItem {
  name: string
  description: string | null
  date: string | null
  start_time: string | null
  adults: number
  children: number
  infants: number
  per_person: boolean
  unit_price_cop: number
  discount_cop: number
  total_cop: number
  /** Foto del producto del catálogo (/photos/… o /fotos/…, siempre de nuestro dominio); los productos libres no tienen. */
  photo?: string | null
}

/** Estado para el cliente: abierta, pagada en línea (falta convertirla), vendida, vencida o anulada. */
export type PublicState = 'open' | 'paid' | 'sold' | 'expired' | 'cancelled'

export interface PublicQuote {
  /** Código corto del enlace: /cot/<slug> y /cot/<slug>.pdf */
  slug: string
  code: string
  created_at: string
  valid_until: string
  state: PublicState
  first_name: string
  last_name: string
  message: string | null
  total_cop: number
  deposit_cop: number
  /** Lo pagado: vendida → en vivo, de sus reservas (abonos manuales, Bold y posteriores, menos reembolsos); si no → lo pagado en línea. */
  paid_cop: number
  /** Lo que falta por pagar (las cotizaciones guardadas antes de este campo lo calculan como total − pagado). */
  balance_cop?: number
  seller: string | null
  items: PublicQuoteItem[]
  /** Forma de pago (src/lib/payPlans.ts). Sin la migración (o en las de antes): 'deposit'. */
  pay_plan?: PayPlan
  /** Vencida: el cliente ya pidió renovarla desde su enlace (en las últimas 24 h) y su asesor ya tiene el aviso. Lo pone el servidor. */
  renew_requested?: boolean
}

export const MAX_ITEMS = 20
/** Días del atajo «En 3 días» de la vigencia (una cotización nueva y «Renovar link de pago» dejan la vigencia en hoy). */
export const DEFAULT_VALID_DAYS = 3
/**
 * Vigencia de una cotización NUEVA: vence el mismo día en que se envía (0 días, pedido de Jaider, 15-dic-2026). El asesor la puede
 * alargar con los atajos o el calendario.
 */
export const NEW_QUOTE_VALID_DAYS = 0

export const quoteCode = (n: number): string => `COT-${String(n).padStart(4, '0')}`
/** Código corto de una cotización: 8 caracteres (sin 0/O ni 1/I). Los de 10 de antes siguen sirviendo: ya se enviaron. */
export const SLUG = /^(?:[2-9A-HJ-NP-Z]{8}|[2-9A-HJ-NP-Z]{10})$/
/**
 * Enlaces de marca del cliente, cortos y en minúscula: https://<dominio>/cot/k7p2qx9m y …/k7p2qx9m.pdf (ver vercel.json). «cot» de cotizada.
 * El código se guarda en mayúscula y se lee sin importar mayúsculas: los enviados antes (en mayúscula, o con /cotizacion/<código>) siguen
 * abriendo.
 */
export const quotePath = (slug: string): string => `/cot/${slug.toLowerCase()}`
export const quotePdfPath = (slug: string): string => `/cot/${slug.toLowerCase()}.pdf`
/**
 * La llave de la dirección: el código corto (/cot/<código>, o /cotizacion/<código> de los enlaces de antes) o el enlace largo de antes
 * (/q/<64 caracteres>). Todos siguen sirviendo.
 */
export const tokenOf = (path: string): string =>
  /^\/(?:cot|cotizacion)\/([2-9A-HJ-NP-Za-hj-np-z]{8}(?:[2-9A-HJ-NP-Za-hj-np-z]{2})?)(?:[/?#]|$)/.exec(path)?.[1]?.toUpperCase() ?? /^\/q\/([0-9a-f]{64})(?:[/?#]|$)/.exec(path)?.[1] ?? ''

/** Personas que pagan (adultos + niños). Los infantes son gratis y no cuentan. */
export const payingPeople = (i: Pick<QuoteItemInput, 'adults' | 'children'>): number => i.adults + i.children
export const itemGross = (i: Pick<QuoteItemInput, 'adults' | 'children' | 'per_person' | 'unit_price_cop'>): number =>
  i.per_person ? i.unit_price_cop * payingPeople(i) : i.unit_price_cop
export const itemTotal = (i: Pick<QuoteItemInput, 'adults' | 'children' | 'per_person' | 'unit_price_cop' | 'discount_cop'>): number => Math.max(itemGross(i) - i.discount_cop, 0)
export const quoteTotal = (items: Pick<QuoteItemInput, 'adults' | 'children' | 'per_person' | 'unit_price_cop' | 'discount_cop'>[]): number => items.reduce((s, i) => s + itemTotal(i), 0)

/** Lo que falta para que un producto se pueda guardar (o null si está bien). Mismo criterio que la base. */
export function itemProblem(i: QuoteItemInput, today: string): string | null {
  if (i.name.trim().length < 2) return 'Escribe el nombre del producto'
  if (i.adults < 1) return 'Al menos 1 adulto'
  if (i.date && i.date < today) return 'La fecha ya pasó'
  if (i.discount_cop > 0 && i.discount_cop >= itemGross(i)) return 'El descuento supera el valor'
  return null
}

const n = (v: number, one: string, many: string): string => `${v} ${v === 1 ? one : many}`
/** «2 adultos · 1 niño · 1 infante». */
export function peopleLine(i: Pick<PublicQuoteItem, 'adults' | 'children' | 'infants'>): string {
  return [n(i.adults, 'adulto', 'adultos'), i.children ? n(i.children, 'niño', 'niños') : '', i.infants ? n(i.infants, 'infante', 'infantes') : ''].filter(Boolean).join(' · ')
}

/** Cómo se calcula el valor de un producto, en una línea: «3 personas × $130.000» o «Precio del plan». */
export function priceLine(i: Pick<PublicQuoteItem, 'adults' | 'children' | 'per_person' | 'unit_price_cop'>, money: (n: number) => string): string {
  if (!i.per_person) return 'Precio del plan'
  const p = payingPeople(i)
  return `${n(p, 'persona', 'personas')} × ${money(i.unit_price_cop)}`
}

const dateFmt = (iso: string, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', ...o }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`))
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
/** «Sábado 21 de noviembre de 2026». */
export const longDate = (iso: string, withYear = true): string => cap(dateFmt(iso, { weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }).replace(',', ''))
/** «21 nov 2026». */
export const shortDate = (iso: string): string => dateFmt(iso, { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '')
/** «5:00 p. m.» */
export function clock(hhmm: string | null | undefined): string {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return ''
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`
}
/** «Sábado 21 de noviembre · 5:00 p. m.» o «Fecha por definir». */
export const whenLine = (i: Pick<PublicQuoteItem, 'date' | 'start_time'>): string => (i.date ? [longDate(i.date, false), clock(i.start_time)].filter(Boolean).join(' · ') : 'Fecha por definir')

export const copMoney = (v: number): string => `$${Math.round(v).toLocaleString('es-CO')}`

/**
 * Envío de la cotización por WhatsApp (Superchat), uno a la vez y en este orden (textos en src/lib/payPlans.ts):
 *   1. la propuesta con el enlace · 2. el PDF (archivo, sin texto) · 3. el valor: cuánto paga hoy y cuánto al guía ·
 *   4. cómo quiere pagar: la plantilla con los botones «En línea» / «Transferencia» (sin plantilla, una pregunta). En «Todo en la actividad»
 *      no hay nada que pagar: el 4 no se envía.
 */
export const QUOTE_WA_STEPS = [1, 2, 3, 4] as const
export type QuoteWaStep = (typeof QUOTE_WA_STEPS)[number]
export const quoteWaIntro = (url: string): string => `¡Listo! Ya tengo tu propuesta 🪂\n\nAquí ves todos los detalles:\n${url}`
/**
 * Nombre del PDF (WhatsApp, descarga y panel): «Cotizacion-0007.pdf». Sin «COT»: el nombre ya dice que es una cotización. Vendida, ya es
 * la reserva del cliente: «Reserva-0007.pdf».
 */
/** Código que ve el cliente: «COT-0013» mientras es cotización; vendida, ya es su reserva: «N.º 0013» (sin «COT»). */
export const quoteRef = (code: string, state?: string): string => (state === 'sold' ? `N.º ${code.replace(/^COT-/i, '')}` : code)
export const quotePdfName = (code: string, state?: string): string => `${state === 'sold' ? 'Reserva' : 'Cotizacion'}-${code.replace(/^COT-/i, '')}.pdf`

/** Estado de una cotización en el panel (lo que ve el asesor en la lista). */
export type AdminState = 'open' | 'viewed' | 'expired' | 'paid' | 'sold' | 'cancelled'
export function adminState(q: { status: string; valid_until: string; first_viewed_at?: string | null; online_paid_cop?: number | null }, today: string): AdminState {
  if (q.status === 'sold') return 'sold'
  if (q.status === 'cancelled') return 'cancelled'
  if (q.online_paid_cop) return 'paid'
  if (q.valid_until < today) return 'expired'
  return q.first_viewed_at ? 'viewed' : 'open'
}

/** Lo pagado y lo que falta de una cotización, para el PDF y el enlace. `settled` = ya hay un pago (vendida o pagada en línea). */
export function moneyStatus(q: Pick<PublicQuote, 'state' | 'total_cop' | 'paid_cop' | 'balance_cop'>): { settled: boolean; paid: number; balance: number } {
  const paid = Math.max(q.paid_cop || 0, 0)
  const settled = q.state === 'sold' || (q.state === 'paid' && paid > 0)
  return { settled, paid, balance: Math.max(q.balance_cop ?? q.total_cop - paid, 0) }
}
