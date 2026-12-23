import { SUPERCHAT_APP, superchatConversationLink, superchatLink, waDigits } from '../../../src/lib/superchatLinks.js'
import { clientConversation } from '../clientChat.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { ourConversation } from '../prospectOwners.js'
import { findContactByPhone, listContactConversations, type SuperchatConversation } from '../superchat.js'
import { requireRole, type Session } from './session.js'
import { userRest } from './supabase.js'
import { isUuid } from './lists.js'

/**
 * La conversación del cliente que hay que abrir: la que está en el buzón de ventas (adonde pasan las ventas pagadas, `SUPERCHAT_WEB_INBOX_ID`);
 * si no hay ninguna allí, la del canal de WhatsApp de Parasail Cartagena (el workspace es compartido con otras marcas). Nunca una marcada como spam.
 */
export function saleConversation(convs: SuperchatConversation[], inboxId: string | undefined, channelId: string | undefined): SuperchatConversation | undefined {
  const inInbox = inboxId ? convs.find((c) => c.status !== 'spam' && c.inbox?.id === inboxId) : undefined
  return inInbox ?? ourConversation(convs, channelId)
}

/** El id de la conversación del cliente en Superchat, o null si no se encontró (o Superchat falló). Solo lee; nunca lanza. */
async function conversationOf(phone: string): Promise<string | null> {
  const digits = waDigits(phone)
  if (!digits) return null
  const contact = await findContactByPhone(`+${digits}`)
  if (!contact || 'error' in contact) return null
  const convs = await listContactConversations(contact.id, 6_000)
  if ('error' in convs) return null
  return saleConversation(convs.results, env.superchatWebInboxId() || undefined, env.superchatChannelId())?.id ?? null
}

const redirect = (to: string): Response =>
  new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })

/**
 * GET /api/admin/ads-sale-chat/<reserva> · Anuncios → Ventas: abre en Superchat la conversación del cliente de esa venta. Las ventas pagadas
 * pasan al buzón de ventas, así que se busca allá (contacto por celular → sus conversaciones) y se lleva DIRECTO a esa conversación
 * (`app.superchat.de/inbox/cv_…`). Si no aparece o Superchat no responde, se cae al «Superchat Link» de siempre (por celular), así el botón
 * nunca queda muerto. Es un enlace normal (la cookie de la sesión viaja sola) que responde con una redirección. Solo el administrador; el
 * celular sale de la reserva, leída con la sesión de quien mira (el panel no lo manda).
 */
export async function adsSaleChat(session: Session, bookingId: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(bookingId)) throw new ApiError(400, 'invalid_data')
  const r = await userRest<{ holder_phone: string | null; holder_name: string | null }[]>(session.token, `bookings?id=eq.${bookingId}&select=holder_phone,holder_name`)
  const b = r.data?.[0]
  if (!b) throw new ApiError(404, 'not_found')
  const fallback = superchatLink(b.holder_phone, b.holder_name)
  if (!fallback) throw new ApiError(404, 'no_phone')
  const direct = env.superchatApiKey() ? superchatConversationLink(await conversationOf(b.holder_phone!)) : null
  return redirect(direct ?? fallback)
}

/**
 * Qué abre el botón de WhatsApp del panel:
 * - `empresa`: la conversación del cliente en el canal de WhatsApp de Parasail Cartagena (enlace directo `inbox/cv_…`);
 * - `new`: el cliente no tiene ninguna conversación en Superchat: el «Superchat Link» por celular la empieza;
 * - `other`: solo tiene conversaciones de OTRA marca (el workspace es compartido). El «Superchat Link» abriría esa: el panel no la abre y
 *   explica cómo escribirle desde Parasail Cartagena;
 * - `unknown`: Superchat no está configurado o no respondió: el «Superchat Link» de siempre, para que el botón nunca quede muerto.
 */
export type ChatMatch = 'empresa' | 'new' | 'other' | 'unknown' | 'missing'

/**
 * POST /api/admin/chat-open `{ phone, name }` · el botón para escribirle a un cliente (administrador y asesores). El «Superchat Link» por
 * celular deja que Superchat escoja la conversación, y como el workspace es compartido con otras marcas, abría chats de otros buzones. Aquí se
 * busca el contacto por celular (solo lectura) y se devuelve el enlace DIRECTO a su conversación en el canal de Parasail Cartagena (con varias, la
 * abierta). Es un POST (y no un enlace con redirección) porque el panel instalado en el iPhone no comparte la sesión con Safari, y así el
 * celular tampoco queda en la dirección.
 */
export async function chatOpen(session: Session, body: unknown): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const b = (body && typeof body === 'object' ? body : {}) as { phone?: unknown; name?: unknown; kind?: unknown; id?: unknown }
  if (b.kind !== undefined) return chatOpenOf(session, b.kind, b.id)
  const phone = typeof b.phone === 'string' ? b.phone.slice(0, 40) : ''
  const name = typeof b.name === 'string' ? b.name.slice(0, 120) : null
  const digits = waDigits(phone)
  const fallback = superchatLink(phone, name)
  if (!digits || !fallback) throw new ApiError(400, 'invalid_data')
  const out = (url: string, match: ChatMatch) => json({ url, match })
  const channel = env.superchatChannelId()
  if (!env.superchatApiKey() || !channel) return out(fallback, 'unknown')
  const contact = await findContactByPhone(`+${digits}`)
  if (contact && 'error' in contact) return out(fallback, 'unknown')
  if (!contact) return out(fallback, 'new')
  const convs = await listContactConversations(contact.id, 6_000)
  if ('error' in convs) return out(fallback, 'unknown')
  const ours = superchatConversationLink(ourConversation(convs.results, channel)?.id)
  if (ours) return out(ours, 'empresa')
  return out(fallback, convs.results.some((c) => c.status !== 'spam') ? 'other' : 'new')
}

/**
 * `{ kind, id }` · el cliente que solo tiene usuario de WhatsApp (sin celular): su chat sale del registro, leído con la sesión de quien mira.
 * `missing`: no se encontró; el panel dice con qué usuario buscarlo en Superchat.
 */
async function chatOpenOf(session: Session, kind: unknown, id: unknown): Promise<Response> {
  if ((kind !== 'quote' && kind !== 'prospect' && kind !== 'booking') || typeof id !== 'string' || !isUuid(id)) throw new ApiError(400, 'invalid_data')
  type Row = { phone?: string | null; wa_handle_id?: string | null; wa_username?: string | null }
  const read = async (path: string) => (await userRest<Row[]>(session.token, path)).data?.[0]
  const cols = 'wa_handle_id,wa_username'
  const r = kind === 'quote' ? await read(`quotes?id=eq.${id}&select=phone,${cols}`)
    : kind === 'prospect' ? await read(`prospects?id=eq.${id}&select=phone:holder_phone,${cols}`)
      // La venta de una cotización sin celular: su chat quedó en la cotización.
      : await read(`quotes?select=phone,${cols},quote_items!inner(booking_id)&quote_items.booking_id=eq.${id}&limit=1`)
  if (!r) throw new ApiError(404, 'not_found')
  const url = superchatConversationLink(await clientConversation({ phone: r.phone, handle: r.wa_handle_id, username: r.wa_username }))
  return json(url ? { url, match: 'empresa' } : { url: superchatLink(r.phone) ?? `${SUPERCHAT_APP}/inbox`, match: 'missing', username: r.wa_username ?? null })
}
