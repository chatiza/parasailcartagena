import { fetchTemplate, type SendResult } from '../superchat.js'
import { ApiError, json } from '../http.js'
import { quoteByToken } from '../quotes.js'
import { panelIdsFor, pickTemplate } from '../templates.js'
import { manualPhoneE164, messages, sendMessages, shortDate, shortExperienceName } from '../whatsapp-notify.js'
import { isUuid } from './lists.js'
import { quoteOf, quotePlanText, recipientOf } from './quotes.js'
import { requireRole, type Session } from './session.js'
import { serviceFetch } from './supabase.js'

/**
 * Aviso al cliente de RESERVA CANCELADA (plantilla `reserva_cancelada`, sin botones), al anular una reserva o una cotización que no pagó:
 *   «Hola Karina, te informamos que tu reserva de Parasail para el sáb 28 nov · 2 personas fue cancelada por falta de pago…»
 * Sale una sola vez (la base la reclama antes de enviar y la suelta si el envío falla, para poder reintentar) y solo si el cliente no pagó
 * nada: si pagó, «por falta de pago» no sería verdad.
 *   POST /api/admin/bookings/:id/cancel-notice   (administrador: es quien anula reservas)
 *   POST /api/admin/quotes/:id/cancel-notice     (administrador y asesores: anulan cotizaciones)
 * → { ok: true } o { ok: false, reason } (200: el panel muestra el motivo).
 */

type Fail = 'template_not_configured' | 'template_pending' | 'not_cancelled' | 'already_sent' | 'paid' | 'not_found' | 'invalid_phone' | 'rejected' | 'rate_limited' | 'network_error'

const firstName = (full: string): string => full.trim().split(/\s+/)[0] || 'Hola'

/** ¿Hay plantilla y Meta ya la aprobó? Antes de reclamar nada: así un intento sin plantilla no gasta el aviso. */
async function templateReady(): Promise<Fail | null> {
  const id = pickTemplate('cancelCustomer', await panelIdsFor(['cancelCustomer']))
  if (!id) return 'template_not_configured'
  const info = await fetchTemplate(id).catch(() => null)
  if (!info || 'error' in info) return 'network_error'
  return info.status === 'approved' ? null : 'template_pending'
}

async function claim(fn: 'claim_booking_cancel_notice' | 'claim_quote_cancel_notice', id: string, release = false): Promise<Record<string, unknown>> {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify({ p_id: id, p_release: release }) })
  if (!res.ok) throw new ApiError(503, 'db_unavailable')
  return (await res.json()) as Record<string, unknown>
}

const failOf = (r: SendResult | undefined): Fail => (r?.status === 429 ? 'rate_limited' : r?.reason === 'network_error' ? 'network_error' : 'rejected')

/** Envía y, si no salió, suelta la marca para poder reintentar. */
async function send(fn: 'claim_booking_cancel_notice' | 'claim_quote_cancel_notice', id: string, to: string, variables: string[], bookingId?: string): Promise<Response> {
  const [r] = await sendMessages(messages([{ kind: 'cancelCustomer', to, variables }]), bookingId)
  if (r?.ok) return json({ ok: true })
  await claim(fn, id, true).catch(() => undefined)
  return json({ ok: false, reason: failOf(r) })
}

/** «Parasail para el sáb 28 nov · 2 personas». */
export function bookingPlanText(b: { plan_name?: unknown; experience_id?: unknown; date?: unknown; adults?: unknown; children?: unknown }): string {
  const plan = (typeof b.plan_name === 'string' && b.plan_name.trim()) || shortExperienceName(String(b.experience_id ?? ''))
  const pax = (Number(b.adults) || 0) + (Number(b.children) || 0)
  const parts = [typeof b.date === 'string' && b.date ? `para el ${shortDate(b.date)}` : '', pax ? `${pax} ${pax === 1 ? 'persona' : 'personas'}` : ''].filter(Boolean)
  return `${plan}${parts.length ? ` ${parts.join(' · ')}` : ''}`
}

export async function bookingCancelNotice(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const ready = await templateReady()
  if (ready) return json({ ok: false, reason: ready })
  const c = await claim('claim_booking_cancel_notice', id)
  if (c.error) return json({ ok: false, reason: c.error as Fail })
  const to = manualPhoneE164(String(c.holder_phone ?? ''))
  if (!to) {
    await claim('claim_booking_cancel_notice', id, true).catch(() => undefined)
    return json({ ok: false, reason: 'invalid_phone' })
  }
  return send('claim_booking_cancel_notice', id, to, [firstName(String(c.holder_name ?? '')), bookingPlanText(c)], id)
}

export async function quoteCancelNotice(session: Session, id: string): Promise<Response> {
  const quote = await quoteOf(session, id)
  const { to } = await recipientOf(session, quote)
  const q = await quoteByToken(quote.slug, false)
  if (!q) throw new ApiError(404, 'not_found')
  const ready = await templateReady()
  if (ready) return json({ ok: false, reason: ready })
  const c = await claim('claim_quote_cancel_notice', id)
  if (c.error) return json({ ok: false, reason: c.error as Fail })
  return send('claim_quote_cancel_notice', id, to, [firstName(String(quote.first_name ?? '')), quotePlanText(q.items)])
}
