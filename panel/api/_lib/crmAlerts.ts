import { formatCOP } from '../../src/lib/format.js'
import { normalizePhone } from '../../src/lib/campaigns.js'
import { quoteCode } from '../../src/lib/quotes.js'
import { rest } from './store.js'
import { logIntegration } from './integration-log.js'
import { ownerOrAdminNumbers, rowsForRecipient, type AlertRecipient } from './recipients.js'
import { sendMessages, shortDate, type WaMessage } from './whatsapp-notify.js'
import { panelIdsFor, pickTemplate } from './templates.js'

/**
 * Avisos del CRM que salen solos en la tarea de cada 5 minutos (`/api/expire-bookings`):
 *  - 🔥 «El cliente abrió tu cotización»: al WhatsApp del asesor que la hizo (Configuración → Usuarios, o él mismo en Resumen → Hoy). Si no
 *    tiene número, a los administradores (no a la lista de ventas: ahí hay otros asesores). Es la plantilla de pago pendiente al asesor:
 *    no hace falta una nueva. Uno por visita y, si la vuelve a abrir, otro un día después (lo decide `claim_hot_quotes` en la base).
 *  - Recordatorio de vencimiento al cliente: un día antes de que venza la cotización, solo si el asesor lo activó en ella. Con la plantilla
 *    `quoteExpiry` (Comunicación → WhatsApp → Plantillas) y, si no hay, con la de reactivación de potenciales (nombre y plan).
 *  - 🔁 «Pide renovar su cotización»: el cliente lo tocó en su enlace vencido. Al asesor que la hizo (como el de «abrió tu cotización»), con
 *    la misma plantilla. Sale enseguida si es de día (el propio pedido lo intenta) y, si no, aquí a partir de las 7 a. m. (`claim_quote_renew_requests`).
 */

export interface QuoteItemBrief {
  name: string
  date: string | null
  adults: number
  children: number
  experience_id: string | null
}

export interface HotQuote {
  id: string
  number: number
  slug: string | null
  first_name: string
  last_name: string
  phone: string
  /** Usuario de WhatsApp, si el cliente no muestra su número. */
  wa_username?: string | null
  total_cop: number
  valid_until: string
  views: number
  created_by: string | null
  advisor_name: string | null
  advisor_whatsapp: string | null
  items: QuoteItemBrief[]
}

/** Un pedido de renovación del cliente: lo mismo que el aviso «abrió tu cotización» + cuándo lo pidió. */
export interface RenewRequest extends HotQuote {
  renew_requested_at: string
}

export interface ExpiringQuote {
  id: string
  number: number
  slug: string | null
  first_name: string
  phone: string
  /** Sin celular: su usuario de WhatsApp y el chat de Superchat (`ch_…`) por donde se le escribe. */
  wa_username?: string | null
  wa_handle_id?: string | null
  total_cop: number
  valid_until: string
  today: string
  created_by: string | null
  items: QuoteItemBrief[]
}

/** Avisos al asesor desde esta hora y hasta antes de QUIET_TO (hora de Colombia): de noche no se le escribe. */
export const HOT_FROM_HOUR = 7
export const HOT_TO_HOUR = 22

/** «Parasail para el dom 15 nov · 2 personas» (+ «y 1 más» si hay varios productos). */
export function planOf(items: QuoteItemBrief[]): string {
  const first = items[0]
  if (!first) return 'tu plan'
  const pax = first.adults + first.children
  const parts = [first.date ? `para el ${shortDate(first.date)}` : '', pax ? `${pax} ${pax === 1 ? 'persona' : 'personas'}` : ''].filter(Boolean)
  const more = items.length > 1 ? ` y ${items.length - 1} más` : ''
  return `${first.name}${more}${parts.length ? ` ${parts.join(' · ')}` : ''}`
}

const firstName = (full: string): string => full.trim().split(/\s+/)[0] || 'Hola'

/** «hoy (jue 19 nov)» / «mañana (vie 20 nov)». */
export function whenExpires(validUntil: string, today: string): string {
  return `${validUntil <= today ? 'hoy' : 'mañana'} (${shortDate(validUntil)})`
}

/**
 * El aviso al asesor con la plantilla de «pago pendiente» (cliente · detalle · botón para abrir el chat del cliente):
 *   Cliente: Rita Paz · +57 3112000001
 *   Detalle: 🔥 Abrió tu cotización COT-0012 (2.ª vez) · $260.000 · Parasail para el dom 15 nov · 2 personas · vence el mar 24 nov
 */
export function buildHotQuoteMessages(q: HotQuote, to: (string | AlertRecipient)[]): WaMessage[] {
  const phone = normalizePhone(q.phone)
  const digits = (phone ?? q.phone).replace(/\D/g, '')
  const who = [`${q.first_name} ${q.last_name}`.trim(), phone ?? (q.wa_username ? `@${q.wa_username}` : q.phone)].filter(Boolean).join(' · ')
  const times = q.views > 1 ? ` (${q.views}.ª vez)` : ''
  // A la lista de ventas: cada número solo con los productos que tiene encendidos. Si le toca solo una parte, no se pone el total de la
  // cotización (sería el valor de productos que no son suyos). Un producto sin `experience_id` (plan libre) es de «Otros productos».
  const items = q.items.map((i) => ({ ...i, experience_id: i.experience_id ?? 'otro' }))
  return to.flatMap((a) => {
    const { phone: n, products } = typeof a === 'string' ? { phone: a, products: null } : a
    const mine = rowsForRecipient(items, products)
    if (!mine.length) return []
    const all = mine.length === items.length
    const detail = [`🔥 Abrió tu cotización ${quoteCode(q.number)}${times}`, all ? formatCOP(q.total_cop) : '', planOf(all ? q.items : mine), `vence el ${shortDate(q.valid_until)}`].filter(Boolean).join(' · ')
    return [{ kind: 'pendingAdvisor' as const, to: n, variables: [who, detail, digits || '0'], ...(q.wa_username ? { chat: { username: q.wa_username } } : {}) }]
  })
}

/**
 * El aviso al asesor de que el cliente pide renovar su cotización vencida, con la misma plantilla (cliente · detalle · botón del chat):
 *   Cliente: Rita Paz · +57 3112000001
 *   Detalle: 🔁 Pide renovar su cotización COT-0012 (venció el mar 24 nov) · $260.000 · Parasail para el dom 15 nov · 2 personas · Renuévala en el panel: mismo enlace
 */
export function buildRenewRequestMessages(q: RenewRequest, to: string[]): WaMessage[] {
  const phone = normalizePhone(q.phone)
  const digits = (phone ?? q.phone).replace(/\D/g, '')
  const who = [`${q.first_name} ${q.last_name}`.trim(), phone ?? (q.wa_username ? `@${q.wa_username}` : q.phone)].filter(Boolean).join(' · ')
  const detail = [`🔁 Pide renovar su cotización ${quoteCode(q.number)} (venció el ${shortDate(q.valid_until)})`, formatCOP(q.total_cop), planOf(q.items), 'Renuévala en el panel: mismo enlace'].join(' · ')
  return to.map((n) => ({ kind: 'pendingAdvisor' as const, to: n, variables: [who, detail, digits || '0'], ...(q.wa_username ? { chat: { username: q.wa_username } } : {}) }))
}

/**
 * El recordatorio al cliente: con la plantilla propia (nombre, plan, cuándo vence y el código del enlace) o con la de reactivación. A su
 * celular o, si solo dejó su usuario de WhatsApp, a su chat de Superchat.
 */
export function buildExpiryMessage(q: ExpiringQuote, ownTemplate: boolean): WaMessage | null {
  const to = normalizePhone(q.phone) ?? (q.wa_handle_id && /^ch_[A-Za-z0-9]{1,64}$/.test(q.wa_handle_id) ? q.wa_handle_id : null)
  if (!to) return null
  const name = firstName(q.first_name)
  return ownTemplate
    ? { kind: 'quoteExpiry', to, variables: [name, planOf(q.items), whenExpires(q.valid_until, q.today), (q.slug ?? '').toLowerCase() || '-'] }
    : { kind: 'prospectReminder', to, variables: [name, planOf(q.items)] }
}

async function claim<T>(fn: string): Promise<T[]> {
  try {
    const res = await rest(`rpc/${fn}`, { method: 'POST', body: '{}' })
    const rows = (await res.json()) as unknown
    return Array.isArray(rows) ? (rows as T[]) : []
  } catch {
    // Sin la migración (o la base no responde): no hay nada que avisar en esta vuelta.
    return []
  }
}

export const claimHotQuotes = () => claim<HotQuote>('claim_hot_quotes')
export const claimQuoteExpiryReminders = () => claim<ExpiringQuote>('claim_quote_expiry_reminders')
export const claimRenewRequests = () => claim<RenewRequest>('claim_quote_renew_requests')

/**
 * Aviso «abrió tu cotización» al asesor que la hizo. Si no tiene WhatsApp, a los administradores (nunca a la lista de ventas: la cotización
 * es de su asesor y los demás no la ven).
 */
export async function notifyHotQuote(q: HotQuote): Promise<void> {
  const to = q.advisor_whatsapp ? [q.advisor_whatsapp] : await ownerOrAdminNumbers(q.created_by)
  if (!to.length) return
  await sendMessages(buildHotQuoteMessages(q, to))
}

/** «Pide renovar su cotización» al asesor que la hizo; si no tiene WhatsApp, a los administradores (como «abrió tu cotización»). */
export async function notifyRenewRequest(q: RenewRequest): Promise<void> {
  const to = q.advisor_whatsapp ? [q.advisor_whatsapp] : await ownerOrAdminNumbers(q.created_by)
  if (!to.length) {
    await logIntegration('whatsapp', 'error', `Cotización ${quoteCode(q.number)}: el cliente pidió renovarla y NO salió el aviso (su asesor no tiene WhatsApp ni hay administradores con número)`, { detail: { quoteId: q.id } })
    return
  }
  await sendMessages(buildRenewRequestMessages(q, to))
}

/** Los pedidos de renovación por avisar, si es de día (de HOT_FROM_HOUR a HOT_TO_HOUR): de noche esperan a la mañana. */
export async function runRenewAlerts(hour: number): Promise<{ renew: number; sends: Promise<unknown>[] }> {
  const rows = hour >= HOT_FROM_HOUR && hour < HOT_TO_HOUR ? await claimRenewRequests() : []
  return { renew: rows.length, sends: rows.map((q) => notifyRenewRequest(q).catch((e: unknown) => console.error('[crm] pedido de renovación', e))) }
}

/** Recordatorio de vencimiento al cliente. Sin plantilla configurada (ni la propia ni la de reactivación) queda en la bitácora. */
export async function notifyQuoteExpiry(q: ExpiringQuote): Promise<void> {
  const panel = await panelIdsFor(['quoteExpiry', 'prospectReminder'])
  const own = !!pickTemplate('quoteExpiry', panel)
  if (!own && !pickTemplate('prospectReminder', panel)) {
    await logIntegration('whatsapp', 'error', `Cotización ${quoteCode(q.number)}: NO salió el recordatorio de vencimiento (no hay plantilla configurada)`, { detail: { quoteId: q.id } })
    return
  }
  const m = buildExpiryMessage(q, own)
  if (!m) {
    await logIntegration('whatsapp', 'error', `Cotización ${quoteCode(q.number)}: NO salió el recordatorio de vencimiento (${q.wa_username ? 'sin chat de WhatsApp en Superchat' : 'celular no válido'})`, { detail: { quoteId: q.id } })
    return
  }
  await sendMessages([m])
}

/**
 * Lo del CRM en la tarea de cada 5 minutos. `hour`: hora de Colombia. Los avisos al asesor van de HOT_FROM_HOUR a HOT_TO_HOUR; el recordatorio
 * al cliente, desde `remindHour` (la misma hora de los recordatorios de potenciales). Devuelve cuántos de cada uno se reclamaron.
 */
export async function runQuoteAlerts(hour: number, remindHour: number): Promise<{ hot: number; expiry: number; renew: number; sends: Promise<unknown>[] }> {
  const hot = hour >= HOT_FROM_HOUR && hour < HOT_TO_HOUR ? await claimHotQuotes() : []
  const expiring = hour >= remindHour && hour < HOT_TO_HOUR ? await claimQuoteExpiryReminders() : []
  const renew = await runRenewAlerts(hour)
  const sends = [
    ...hot.map((q) => notifyHotQuote(q).catch((e: unknown) => console.error('[crm] aviso de cotización abierta', e))),
    ...expiring.map((q) => notifyQuoteExpiry(q).catch((e: unknown) => console.error('[crm] recordatorio de vencimiento', e))),
    ...renew.sends,
  ]
  return { hot: hot.length, expiry: expiring.length, renew: renew.renew, sends }
}
