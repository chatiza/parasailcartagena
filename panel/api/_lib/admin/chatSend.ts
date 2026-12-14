import { normalizePhone } from '../../../src/lib/campaigns.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { sendText } from '../superchat.js'
import { isUuid } from './lists.js'
import { failOf, recipientOf, SEND_TIMING, waitDelivery, withRetry } from './quotes.js'
import { requireRole, type Session } from './session.js'
import { userRest } from './supabase.js'

/**
 * POST /api/admin/chat-send · { kind, id, text } → le envía AL CLIENTE de ese registro un mensaje LIBRE por Superchat (sin plantilla),
 * en su conversación de WhatsApp. Es lo que hacen «Avisar el cambio», el saludo de una cotización, «Escribir» en «Sin pagar», el mensaje
 * de Postventa y «Sugerir respuesta con IA».
 *  · El número NO lo manda el panel: sale del registro, leído con la sesión de quien envía (solo a clientes que esa persona ve).
 *  · Regla de WhatsApp: un mensaje libre solo llega si el cliente escribió en las últimas 24 h. Si no, Superchat lo rechaza o WhatsApp no
 *    lo entrega: responde `window_closed` / `not_delivered` y el panel ofrece abrir el chat (para usar una plantilla).
 *  · Se espera a que WhatsApp lo confirme (como el envío de cotizaciones) y queda anotado en la bitácora de integraciones con quién lo envió.
 */

type Kind = 'booking' | 'quote' | 'prospect' | 'lead' | 'review'
const KIND_LABEL: Record<Kind, string> = { booking: 'reserva', quote: 'cotización', prospect: 'potencial', lead: 'reserva web sin pagar', review: 'calificación' }
const MAX_TEXT = 1000

type Row = Record<string, unknown>
/** El destino del mensaje: el número (o el chat de Superchat de una cotización sin número) y cómo se anota en la bitácora. */
async function recipient(session: Session, kind: Kind, id: string): Promise<{ to: string; dest: string; name: string }> {
  const t = session.token
  const one = async (path: string): Promise<Row> => {
    const { data } = await userRest<Row[]>(t, path)
    if (!data[0]) throw new ApiError(404, 'not_found')
    return data[0]
  }
  const byPhone = (phone: unknown, name: unknown) => {
    const p = normalizePhone(typeof phone === 'string' ? phone : '')
    if (!p) throw new ApiError(400, 'invalid_phone')
    return { to: p, dest: `…${p.slice(-4)}`, name: typeof name === 'string' ? name : '' }
  }
  switch (kind) {
    case 'booking': {
      const b = await one(`ops_bookings?id=eq.${id}&select=holder_phone,holder_name`)
      return byPhone(b.holder_phone, b.holder_name)
    }
    case 'quote': {
      const q = await one(`quotes?id=eq.${id}&select=phone,first_name,last_name,wa_username,wa_handle_id,prospect_id`)
      const r = await recipientOf(session, q)
      return { to: r.to, dest: r.dest, name: `${typeof q.first_name === 'string' ? q.first_name : ''} ${typeof q.last_name === 'string' ? q.last_name : ''}`.trim() }
    }
    case 'prospect': {
      const p = await one(`prospects?id=eq.${id}&select=holder_phone,holder_name,wa_handle_id`)
      const phone = normalizePhone(typeof p.holder_phone === 'string' ? p.holder_phone : '')
      if (phone) return { to: phone, dest: `…${phone.slice(-4)}`, name: String(p.holder_name ?? '') }
      if (typeof p.wa_handle_id === 'string' && /^ch_[A-Za-z0-9]{1,64}$/.test(p.wa_handle_id)) return { to: p.wa_handle_id, dest: 'su chat de WhatsApp', name: String(p.holder_name ?? '') }
      throw new ApiError(400, 'invalid_phone')
    }
    case 'lead': {
      const l = await one(`booking_leads?id=eq.${id}&select=holder_phone,holder_name`)
      return byPhone(l.holder_phone, l.holder_name)
    }
    case 'review': {
      const r = await one(`reviews?id=eq.${id}&select=phone,name`)
      return byPhone(r.phone, r.name)
    }
  }
}

export async function chatSend(session: Session, body: unknown): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const b = (body && typeof body === 'object' ? body : {}) as { kind?: unknown; id?: unknown; text?: unknown }
  const kind = typeof b.kind === 'string' && Object.hasOwn(KIND_LABEL, b.kind) ? (b.kind as Kind) : null
  const text = typeof b.text === 'string' ? b.text.trim() : ''
  if (!kind || typeof b.id !== 'string' || !isUuid(b.id) || !text || text.length > MAX_TEXT) throw new ApiError(400, 'invalid_data')
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')
  const r = await recipient(session, kind, b.id)
  const who = session.me.full_name || 'alguien del equipo'
  const what = `${KIND_LABEL[kind]}${r.name ? ` de ${r.name}` : ''}`

  const sent = await withRetry(() => sendText(r.to, text))
  if (!sent.ok) {
    const reason = failOf(sent)
    await logIntegration('whatsapp', reason === 'window_closed' ? 'warning' : 'error', `Mensaje a ${what} NO enviado por Superchat (${reason}) → ${r.dest} · lo intentó ${who}`, {
      detail: { kind, id: b.id, by: session.me.id, reason: sent.reason, status: sent.status, response: sent.detail },
    })
    return json({ ok: false, reason })
  }
  const delivery = sent.messageId ? await waitDelivery(sent.messageId, SEND_TIMING.textWaitMs) : { state: 'pending' as const, status: null }
  // Fuera de la ventana de 24 h, a veces Superchat lo acepta y WhatsApp lo rechaza segundos después.
  if (delivery.state === 'failed') {
    await logIntegration('whatsapp', 'warning', `Mensaje a ${what}: WhatsApp no lo entregó (¿conversación cerrada?) → ${r.dest} · lo envió ${who}`, {
      detail: { kind, id: b.id, by: session.me.id, message: sent.messageId, status: delivery.status },
    })
    return json({ ok: false, reason: 'not_delivered' })
  }
  await logIntegration('whatsapp', 'info', `Mensaje a ${what} enviado por Superchat → ${r.dest} · lo envió ${who}`, {
    detail: { kind, id: b.id, by: session.me.id, message: sent.messageId, delivered: delivery.state === 'sent' },
  })
  return json({ ok: true, confirmed: delivery.state === 'sent' })
}
