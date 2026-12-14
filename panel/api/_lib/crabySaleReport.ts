import { buildSaleReport, type ReportBooking, type ReportPayment } from '../../src/admin/saleReport.js'
import { env } from './env.js'
import { ApiError } from './http.js'
import { logIntegration } from './integration-log.js'
import type { Session } from './admin/session.js'
import { serviceFetch, userRest } from './admin/supabase.js'
import { sendMessage, TelegramError } from './telegram/bot.js'
import { esc } from './telegram/format.js'
import { withSession } from './telegram/session.js'
import { sendText, waConfig, WhatsappError } from './whatsapp/cloud.js'

/**
 * Copiloto te manda el reporte de cada venta: el MISMO texto del botón «Copiar reporte para el grupo» (src/admin/saleReport.ts), para pegarlo
 * en el grupo del proveedor sin entrar al panel.
 *
 *  · Cuándo: al registrarse la venta (venta manual, cotización convertida o pagada por enlace, venta web pagada). Una sola vez por compra:
 *    la base la aparta (craby_sale_report_claim) aunque lleguen varios avisos.
 *  · A quién: a quien vendió y a los administradores, por Telegram y, si su ventana de 24 horas está abierta, por WhatsApp.
 *  · Con los permisos de cada quien: el reporte se arma con SU sesión (ve lo mismo que en el panel al tocar «Copiar reporte»).
 *  · Nunca lanza ni frena la venta: un problema queda en Integraciones.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REPORT_COLS = 'id,date,slot_id,experience_id,adults,children,infants,holder_name,holder_phone,lodging,hotel_name,payable_cop,advisor_name,sale_channel,notes,plan_name,start_time'

interface SaleRow { id: string; group_id: string | null; advisor_id: string | null; holder_document: string | null; holder_name: string | null }
interface Recipient { user_id: string; email: string; name: string; role: string; tg_chat: number | null; wa_id: string | null; wa_window: boolean }

/** Lectura con la llave del servidor. Si la base la rechaza (p. ej. una columna que no existe) LANZA: no se confunde con «no hay venta». */
async function service<T>(path: string): Promise<T> {
  const res = await serviceFetch(path)
  if (!res.ok) throw new ApiError(502, 'craby_sale_read')
  return (await res.json()) as T
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  if (!res.ok) throw new ApiError(res.status === 404 ? 503 : 502, `craby_${fn}`)
  return (await res.json()) as T
}

/** La compra completa de una reserva: todas las del mismo grupo (una cotización o una venta de varias actividades) o la reserva sola. */
export async function saleOf(bookingId: string): Promise<{ key: string; ids: string[]; first: SaleRow } | null> {
  if (!UUID.test(bookingId)) return null
  // Solo columnas que existen en bookings (quien vendió es advisor_id: las ventas manuales y las cotizaciones lo llenan; la web no).
  const cols = 'id,group_id,advisor_id,holder_document,holder_name'
  const b = (await service<SaleRow[]>(`/rest/v1/bookings?id=eq.${bookingId}&select=${cols}`))[0]
  if (!b) return null
  if (!b.group_id) return { key: b.id, ids: [b.id], first: b }
  const all = await service<SaleRow[]>(`/rest/v1/bookings?group_id=eq.${b.group_id}&select=${cols}&order=created_at.asc`)
  return { key: b.group_id, ids: all.map((r) => r.id), first: all.find((r) => r.id === b.group_id) ?? all[0] ?? b }
}

/** El reporte con la sesión de quien lo pide (como «Copiar reporte» en el panel). null si no ve ninguna de esas reservas. */
export async function reportText(s: Session, ids: string[], document: string | null): Promise<string | null> {
  const list = ids.filter((id) => UUID.test(id))
  if (!list.length) return null
  const inList = `in.(${list.join(',')})`
  const [bookings, payments] = await Promise.all([
    userRest<ReportBooking[]>(s.token, `ops_bookings?id=${inList}&select=${REPORT_COLS}`).then((r) => r.data),
    userRest<ReportPayment[]>(s.token, `ops_payments?booking_id=${inList}&select=kind,status,amount_cop,method&order=occurred_at.asc`).then((r) => r.data),
  ])
  if (!bookings.length) return null
  return buildSaleReport({ bookings, payments, document })
}

const firstName = (n: string | null | undefined): string => (n ?? '').trim().split(/\s+/)[0] ?? ''

async function deliver(r: Recipient, text: string, client: string): Promise<{ tg: boolean; wa: boolean }> {
  const out = { tg: false, wa: false }
  const token = env.telegramBotToken()
  if (token && r.tg_chat) {
    // El reporte va en un recuadro: en Telegram se copia con un toque, tal cual (con los * del formato de WhatsApp).
    await sendMessage(token, r.tg_chat, `🧾 <b>Venta nueva${client ? ` · ${esc(client)}` : ''}</b>\nToca el recuadro para copiar el reporte y pégalo en el grupo del proveedor 👇\n\n<pre>${esc(text)}</pre>`)
    out.tg = true
  }
  const wa = waConfig()
  // WhatsApp solo deja escribir libremente si la persona le escribió a Copiloto en las últimas 24 horas.
  if (wa && r.wa_id && r.wa_window) {
    await sendText(wa, r.wa_id, `🧾 *Venta nueva${client ? ` · ${client}` : ''}*\nTe mando el reporte en el siguiente mensaje: reenvíalo o cópialo al grupo del proveedor 👇`)
    await sendText(wa, r.wa_id, text)
    out.wa = true
  }
  return out
}

/**
 * Manda el reporte de la venta de esa reserva a quien vendió y a los administradores. Una sola vez por compra. Nunca lanza.
 */
export async function sendSaleReport(bookingId: string): Promise<{ sent: number }> {
  try {
    if (!env.telegramBotToken() && !waConfig()) return { sent: 0 }
    const sale = await saleOf(bookingId)
    if (!sale) return { sent: 0 }
    const seller = sale.first.advisor_id
    const recipients = await rpc<Recipient[]>('craby_sale_report_recipients', { p_seller: seller && UUID.test(seller) ? seller : null })
    if (!recipients.length) return { sent: 0 }
    if (!(await rpc<boolean>('craby_sale_report_claim', { p_key: sale.key }))) return { sent: 0 }
    let sent = 0
    for (const r of recipients) {
      try {
        const text = await withSession(r, (s) => reportText(s, sale.ids, sale.first.holder_document))
        if (!text) continue
        const d = await deliver(r, text, firstName(sale.first.holder_name))
        if (d.tg || d.wa) sent++
      } catch (e) {
        const why = e instanceof TelegramError ? `Telegram ${e.code}: ${e.description}` : e instanceof WhatsappError ? `WhatsApp ${e.status}/${e.code}: ${e.description}` : e instanceof ApiError ? e.code : 'error'
        await logIntegration('craby', 'warning', `Copiloto no pudo mandarle a ${r.name} el reporte de la venta (${why}).`, { bookingId, detail: { user: r.user_id } })
      }
    }
    return { sent }
  } catch (e) {
    console.error('[craby] reporte de la venta', e instanceof Error ? e.message : e)
    await logIntegration('craby', 'warning', 'Copiloto no pudo preparar el reporte de una venta para el equipo.', { bookingId, detail: { why: e instanceof ApiError ? e.code : 'error' } })
    return { sent: 0 }
  }
}
