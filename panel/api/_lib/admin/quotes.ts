import { normalizePhone } from '../../../src/lib/campaigns.js'
import { randomUUID } from 'node:crypto'
import { activityWhen, payPlanOf, quoteWaValueMessage } from '../../../src/lib/payPlans.js'
import { QUOTE_WA_STEPS, quotePdfName, quotePdfPath, quoteWaIntro, type QuoteWaStep } from '../../../src/lib/quotes.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { clientUrl, payPlanFor, quoteByToken, quoteCodeOf, quotePdf as renderPdf, type QuoteForClient } from '../quotes.js'
import { chatFromSuperchatRef, findChatByWaUsername, messageStatus, phoneHasChat, rememberContact, routeConversation, sendMedia, sendText, uploadFile, type SendResult } from '../superchat.js'
import { panelIdsFor, pickTemplate } from '../templates.js'
import { sendPayChoice } from '../quotePayChoice.js'
import { sendMessages, shortDate, tourLabels } from '../whatsapp-notify.js'
import { isUuid } from './lists.js'
import { deleteFromSheet, type SheetDeleteResult } from '../sheets.js'
import { todayInColombia } from '../validate.js'
import { requireRole, type Session } from './session.js'
import { serviceFetch, userRest, userRpc } from './supabase.js'

/**
 * Cotizaciones en el panel (asesor y administrador): la ficha con sus productos, el enlace del cliente y las reservas que creó al
 * venderse, el PDF y el envío por WhatsApp (Superchat). Se lee CON el JWT del usuario: el RLS de la base decide quién ve qué (proveedores y
 * demás roles, nada).
 */

const QUOTE_COLS = 'id,number,slug,status,channel,first_name,last_name,phone,document,email,message,notes,valid_until,total_cop,deposit_cop,created_by,created_at,updated_at,sent_at,first_viewed_at,last_viewed_at,views,sold_at,cancelled_at,cancel_reason,group_id,online_paid_cop,online_paid_at,convert_error,wa_sent_at,wa_sends,remind_expiry,expiry_reminded_at,renew_requested_at,wa_username,wa_handle_id,prospect_id,referral_code,confirm_reminded_at'
const ITEM_COLS = 'id,position,product_id,experience_id,name,description,date,start_time,adults,children,infants,per_person,unit_price_cop,discount_cop,total_cop,booking_id,photo_url'

export async function quoteOf(session: Session, id: string): Promise<Record<string, unknown> & { slug: string; created_by: string | null }> {
  requireRole(session, 'admin', 'advisor')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const { data } = await userRest<(Record<string, unknown> & { slug: string; created_by: string | null })[]>(session.token, `quotes?id=eq.${id}&select=${QUOTE_COLS}`)
  if (!data[0]) throw new ApiError(404, 'not_found')
  // La forma de pago va aparte (no en QUOTE_COLS): sin la migración, la ficha igual abre y la cotización queda como «Abono».
  return { ...data[0], pay_plan: await payPlanFor(id) }
}

/**
 * A quién se le escribe por WhatsApp: a su celular o, si el cliente solo dejó su usuario de WhatsApp (escribe sin mostrar su número), al
 * chat de Superchat de ese usuario (`ch_…`): el de la cotización, el del potencial desde el que se hizo o, si no, el que se encuentre en
 * Superchat buscándolo por su usuario (queda guardado en la cotización). Sin ninguno: `no_whatsapp_chat` (el asesor conecta el chat pegando
 * su enlace de Superchat: `quoteConnectChat`).
 *
 * Con celular Y usuario de WhatsApp: el cliente que escribe con su usuario es en Superchat OTRO contacto, sin ese celular. Si el celular no
 * tiene chat con Parasail Cartagena, Superchat no deja mandarle un mensaje libre (400 «No se permite iniciar una conversación», así falló COT-0113):
 * entonces se le escribe a su chat de usuario. Si Superchat no responde, por el celular, como siempre.
 */
export async function recipientOf(session: Session, quote: Record<string, unknown>): Promise<{ to: string; dest: string; phone: string | null }> {
  const phone = normalizePhone(quote.phone)
  const username = typeof quote.wa_username === 'string' && quote.wa_username ? quote.wa_username : null
  const user = username ? `@${username}` : 'su chat de WhatsApp'
  if (phone) {
    const byPhone = { to: phone, dest: `…${phone.slice(-4)}`, phone }
    // Sin usuario ni chat de usuario a la vista: el celular, sin consultar nada.
    if (!username && !validHandle(quote.wa_handle_id) && !(typeof quote.prospect_id === 'string' && isUuid(quote.prospect_id))) return byPhone
    const handle = (await phoneHasChat(phone)) === false ? await chatHandleOf(session, quote, username) : null
    return handle ? { to: handle, dest: user, phone } : byPhone
  }
  const handle = await chatHandleOf(session, quote, username)
  if (!handle) throw new ApiError(400, username ? 'no_whatsapp_chat' : 'invalid_phone')
  return { to: handle, dest: user, phone: null }
}

const validHandle = (v: unknown): v is string => typeof v === 'string' && /^ch_[A-Za-z0-9]{1,64}$/.test(v)

/** El chat de usuario de WhatsApp del cliente (`ch_…`): el de la cotización, el del potencial o el que aparezca buscándolo por su usuario. */
async function chatHandleOf(session: Session, quote: Record<string, unknown>, username: string | null): Promise<string | null> {
  let handle = validHandle(quote.wa_handle_id) ? quote.wa_handle_id : null
  if (!handle && typeof quote.prospect_id === 'string' && isUuid(quote.prospect_id)) {
    const { data } = await userRest<{ wa_handle_id: string | null }[]>(session.token, `prospects?id=eq.${quote.prospect_id}&select=wa_handle_id`)
    handle = validHandle(data[0]?.wa_handle_id) ? data[0]!.wa_handle_id : null
    // Queda en la cotización: así la confirmación de la compra también sabe a qué chat escribirle.
    if (handle && typeof quote.id === 'string' && isUuid(quote.id)) await saveQuoteChat(quote.id, { wa_handle_id: handle })
  }
  if (!handle && username) handle = await findHandleByUsername(quote, username)
  return handle
}

/**
 * Busca en Superchat el chat del usuario de WhatsApp (en el canal de Parasail Cartagena) y, si aparece, lo deja en la cotización para no buscarlo de
 * nuevo. Si Superchat falla o no lo encuentra: null (el envío dice `no_whatsapp_chat`).
 */
async function findHandleByUsername(quote: Record<string, unknown>, username: string): Promise<string | null> {
  const channel = env.superchatChannelId()
  if (!env.superchatApiKey() || !channel) return null
  const found = await findChatByWaUsername(username, channel)
  if (!found || 'error' in found || !found.handleId) return null
  rememberContact(found.handleId, found.contactId)
  if (typeof quote.id === 'string' && isUuid(quote.id)) await saveQuoteChat(quote.id, { wa_handle_id: found.handleId })
  return found.handleId
}

/** Guarda en la cotización su chat de Superchat (y el celular, si apareció). Solo el servidor; si falla, el envío sigue. */
async function saveQuoteChat(id: string, patch: { wa_handle_id?: string; phone?: string; wa_username?: string }): Promise<boolean> {
  const res = await serviceFetch(`/rest/v1/quotes?id=eq.${id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify(patch) }).catch(() => null)
  if (!res?.ok) console.error('[cotización] no se guardó el chat de Superchat', res?.status)
  return !!res?.ok
}

/** Por qué no se pudo conectar el chat (el panel lo traduce). */
const CHAT_FAIL = new Set(['chat_link_invalid', 'chat_not_found', 'chat_other_channel', 'no_whatsapp_handle'])

/**
 * POST /api/admin/quotes/:id/chat { link } · conecta la cotización con el chat de Superchat del cliente que solo dejó su usuario de
 * WhatsApp: el asesor pega el enlace de la conversación (o el id `cv_…` / `ct_…`). Solo se acepta un chat del WhatsApp de Parasail Cartagena. Queda
 * guardado el handle de su usuario (por ahí salen la cotización, el PDF, las plantillas y la confirmación de la compra) y, si Superchat
 * tiene su celular y la cotización no, también el celular. También sirve cuando el celular de la cotización no tiene chat con Parasail Cartagena
 * (`phone_no_chat`): si el cliente escribe desde otro número, ese número reemplaza al de la cotización.
 * → { ok: true, username, phone } o { ok: false, reason }.
 */
export async function quoteConnectChat(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  const quote = await quoteOf(session, id)
  if (quote.status === 'cancelled') throw new ApiError(409, 'quote_closed')
  const link = typeof body.link === 'string' ? body.link.trim().slice(0, 500) : ''
  if (!link) throw new ApiError(400, 'invalid_input')
  const channel = env.superchatChannelId()
  if (!env.superchatApiKey() || !channel) throw new ApiError(503, 'superchat_not_configured')
  const chat = await chatFromSuperchatRef(link, channel)
  if ('error' in chat) {
    if (CHAT_FAIL.has(chat.error)) return json({ ok: false, reason: chat.error })
    return json({ ok: false, reason: chat.status === 429 ? 'rate_limited' : 'network_error' })
  }
  // Superchat le pone el usuario «unknown» a los contactos que escriben con su número: ese no es un usuario de WhatsApp.
  const username = chat.username && !/^unknown$/i.test(chat.username) ? chat.username : null
  const handle = username ? chat.handleId : null
  rememberContact(handle, chat.contactId)
  const typed = normalizePhone(quote.phone)
  // El número de la cotización no tiene chat con Parasail Cartagena y el cliente escribe desde otro: queda el de su chat.
  const otherNumber = !!typed && !!chat.phone && chat.phone !== typed && (await phoneHasChat(typed)) === false
  // Su usuario también queda (si la cotización no lo tenía): con él se vuelve a encontrar su contacto de Superchat, que es a donde se le escribe.
  const hasUser = typeof quote.wa_username === 'string' && !!quote.wa_username.trim()
  const patch: { wa_handle_id?: string; phone?: string; wa_username?: string } = {
    ...(handle ? { wa_handle_id: handle } : {}),
    ...(handle && !hasUser && username ? { wa_username: username } : {}),
    ...(chat.phone && (!typed || otherNumber) ? { phone: chat.phone } : {}),
  }
  // Sin usuario de WhatsApp (solo celular) y la cotización ya tiene ese celular: no hay nada que conectar.
  if (!Object.keys(patch).length) return json({ ok: true, username, phone: !!typed })
  if (!(await saveQuoteChat(quote.id as string, patch))) throw new ApiError(503, 'db_unavailable')
  await logIntegration('whatsapp', 'info', `Cotización ${typeof quote.number === 'number' ? quoteCodeOf(quote.number) : ''}: chat de Superchat conectado${username ? ` (@${username})` : ''}${patch.phone ? (otherNumber ? `, con el celular de su chat (…${patch.phone.slice(-4)})` : ', con su celular') : ''}`, {
    detail: { quoteId: quote.id, conversationId: chat.conversationId, by: session.me.id, ...(otherNumber ? { previousPhone: `…${typed!.slice(-4)}` } : {}) },
  })
  return json({ ok: true, username, phone: !!typed || !!patch.phone })
}

type QuoteItemRow = { booking_id: string | null; name: string; date: string | null; start_time: string | null; adults: number; children: number
  infants: number; per_person: boolean; unit_price_cop: number; discount_cop: number; total_cop: number }
type BookingRow = { id: string; plan_name: string | null; date: string; start_time: string | null; adults: number; children: number; infants: number | null
  payable_cop: number | null }

/**
 * Vendida: cada producto se muestra como está HOY su reserva (fecha, hora, personas, plan y valor), no como se cotizó: si después se
 * cambió la reserva, la ficha lo refleja. Igual que el PDF y la página del cliente (quote_by_token).
 */
export function fromBookings<T extends QuoteItemRow>(items: T[], bookings: BookingRow[]): T[] {
  return items.map((it) => {
    const b = bookings.find((x) => x.id === it.booking_id)
    if (!b) return it
    const total = b.payable_cop ?? it.total_cop
    const gross = total + it.discount_cop
    const people = b.adults + b.children
    const perPerson = it.per_person && people > 0 && gross % people === 0
    return {
      ...it, name: b.plan_name?.trim() || it.name, date: b.date ?? it.date, start_time: b.start_time ?? it.start_time,
      adults: b.adults, children: b.children, infants: b.infants ?? it.infants,
      per_person: perPerson, unit_price_cop: perPerson ? gross / people : gross, total_cop: total,
    }
  })
}

/**
 * GET /api/admin/quotes/:id · la cotización, sus productos, el enlace del cliente y las reservas que creó (si ya se vendió). `url` y `pdf`
 * son las direcciones de marca (/cot/<código> y /cot/<código>.pdf): las mismas que recibe el cliente, sin «api» ni «admin».
 */
export async function quoteDetail(session: Session, id: string): Promise<Response> {
  const quote = await quoteOf(session, id)
  const t = session.token
  const { data: items } = await userRest<{ booking_id: string | null }[]>(t, `quote_items?quote_id=eq.${id}&select=${ITEM_COLS}&order=position.asc`)
  const ids = items.map((i) => i.booking_id).filter((b): b is string => !!b)
  const [bookings, seller, send] = await Promise.all([
    ids.length ? userRest<Record<string, unknown>[]>(t, `ops_bookings?id=in.(${ids.join(',')})&select=id,plan_name,date,start_time,adults,children,infants,booking_status,payment_status,payable_cop,paid_cop`) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    session.me.role === 'admin' && quote.created_by
      ? userRest<{ full_name: string }[]>(t, `staff?select=full_name&user_id=eq.${quote.created_by}`)
      : Promise.resolve({ data: quote.created_by === session.me.id ? [{ full_name: session.me.full_name }] : [] }),
    lastSend(t, id),
  ])
  const shown = quote.status === 'sold' ? fromBookings(items as QuoteItemRow[], bookings.data as BookingRow[]) : items
  return json({ quote: { ...quote, created_by_name: seller.data[0]?.full_name ?? null }, items: shown, bookings: bookings.data, url: clientUrl(quote.slug), pdf: quotePdfPath(quote.slug), last_send: send })
}

/** GET /api/admin/quotes/:id/pdf · el mismo PDF que descarga el cliente (abrirlo desde el panel no cuenta como visita del cliente). */
export async function quotePdf(session: Session, id: string): Promise<Response> {
  const quote = await quoteOf(session, id)
  const q = await quoteByToken(quote.slug, false)
  if (!q) throw new ApiError(404, 'not_found')
  const bytes = await renderPdf(q, clientUrl(quote.slug))
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${quotePdfName(q.code, q.state)}"`, 'cache-control': 'no-store' },
  })
}

/**
 * Esperas del envío (las pruebas las ponen en 0). Entre un mensaje y el siguiente: se espera a que WhatsApp confirme el anterior (así
 * llegan en orden: el PDF tarda más en subir que un texto) y, en el envío de un solo llamado, unos segundos más para que se sienta natural.
 * Si Superchat responde 409 porque llegaron dos mensajes casi a la vez al mismo contacto, se reintenta una vez.
 */
export const SEND_TIMING = { pollMs: 1_000, textWaitMs: 8_000, mediaWaitMs: 20_000, retryAfterMs: 1_500, gapMs: 3_000 }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Por qué no salió un paso, para el asesor (el panel lo traduce). */
export type QuoteSendFail =
  | 'window_closed' | 'not_delivered' | 'rejected' | 'rate_limited' | 'upload_failed' | 'network_error' | 'no_whatsapp_chat' | 'phone_no_chat'
  | 'send_in_progress' | 'quote_just_sent' | 'send_replaced' | 'send_out_of_order' | 'send_not_found'

/** Nombre de cada paso en la bitácora. */
const STEP_NAME: Record<QuoteWaStep, string> = { 1: 'propuesta', 2: 'PDF', 3: 'valor', 4: 'forma de pago' }

/**
 * 409 de Superchat: «Plazo de conversación cerrado» (el cliente no escribe hace más de 24 h; el texto viene en el idioma de la cuenta) o
 * un choque de dos mensajes casi a la vez. Lo primero no se arregla reintentando.
 */
const windowClosed = (r: SendResult): boolean => r.status === 409 && /plazo|cerrad|window|closed|24/i.test(r.detail ?? '')

export async function withRetry(send: () => Promise<SendResult>): Promise<SendResult> {
  const r = await send()
  if (r.ok || r.reason !== 'http_409' || windowClosed(r)) return r
  await sleep(SEND_TIMING.retryAfterMs)
  return send()
}

/**
 * 400 de Superchat «No se permite iniciar una conversación»: ese celular no tiene chat con Parasail Cartagena y un mensaje libre no abre uno. El
 * cliente escribe con su usuario de WhatsApp o desde otro número (o nunca ha escrito). No se arregla reintentando.
 */
export const noChatForPhone = (r: SendResult): boolean => r.status === 400 && /iniciar una conversaci|start(ing)? (a |the )?conversation|initiate/i.test(r.detail ?? '')

export const failOf = (r: SendResult): QuoteSendFail =>
  r.reason === 'network_error' ? 'network_error'
  : r.reason === 'no_whatsapp_chat' ? 'no_whatsapp_chat'
  : noChatForPhone(r) ? 'phone_no_chat'
  : windowClosed(r) ? 'window_closed'
  : r.status === 429 ? 'rate_limited'
  : /fail/i.test(r.reason ?? '') ? 'not_delivered'
  : 'rejected'

/** Espera a que WhatsApp confirme el mensaje: sent (salió), failed (WhatsApp lo rechazó) o pending (Superchat aún no sabe). */
export async function waitDelivery(messageId: string, maxMs: number): Promise<{ state: 'sent' | 'failed' | 'pending'; status: string | null; conversationId?: string }> {
  const until = Date.now() + maxMs
  let status: string | null = null
  let conversationId: string | undefined
  for (;;) {
    await sleep(SEND_TIMING.pollMs)
    const s = await messageStatus(messageId)
    if ('status' in s) {
      status = s.status
      conversationId = s.conversationId ?? conversationId
      if (/fail/i.test(s.status)) return { state: 'failed', status, conversationId }
      if (/^(sent|received|read)$/i.test(s.status)) return { state: 'sent', status, conversationId }
    }
    if (Date.now() >= until) return { state: 'pending', status, conversationId }
  }
}

/** Las experiencias de los productos de la cotización (para la etiqueta del tour). Si no se pueden leer: ninguna (la de cotización sale igual). */
async function quoteExperiences(quoteId: string): Promise<string[]> {
  try {
    const res = await serviceFetch(`/rest/v1/quote_items?quote_id=eq.${quoteId}&select=experience_id`)
    if (!res.ok) return []
    return ((await res.json()) as { experience_id: string | null }[]).flatMap((r) => (r.experience_id ? [r.experience_id] : []))
  } catch {
    return []
  }
}

/**
 * Le pone a la conversación de Superchat la etiqueta «Cotizacion» (SUPERCHAT_LABEL_QUOTE_SENT) y la del tour que se le cotizó (Parasail) sin quitarle las que ya tenga, en cuanto le llega el PDF: desde ahí el cliente ya tiene su cotización. Cuando compra, la
 * confirmación le cambia «Cotizacion» por «Confirmada» (ver `customerRoute` en whatsapp-notify). Si falla, el envío sigue (queda en
 * Errores de integración).
 */
export async function labelQuoteSent(c: Pick<SendCtx, 'quoteId' | 'dest'> & { q: Pick<QuoteForClient, 'code'> }, conversationId: string | undefined): Promise<void> {
  const quoteLabel = env.superchatLabelQuoteSent()
  const labels = [...(quoteLabel ? [quoteLabel] : []), ...tourLabels(await quoteExperiences(c.quoteId))]
  if (!labels.length) return
  const r = conversationId ? await routeConversation({ conversationId, addLabelIds: labels }) : { ok: false, reason: 'no_conversation' } as SendResult
  if (!r.ok) {
    await logIntegration('whatsapp', 'warning', `Cotización ${c.q.code}: NO se le pusieron las etiquetas de cotización y tour en Superchat (${r.reason}) → ${c.dest}`, {
      detail: { quoteId: c.quoteId, conversationId, labels, status: r.status, response: r.detail },
    })
  }
}

/** Registro del envío por pasos en la base (quote_wa_step, solo el servidor): qué paso ya salió, cuál falta y cuál falló. */
async function waStep(quoteId: string, run: string, step: QuoteWaStep, event: 'begin' | 'accepted' | 'ok' | 'unconfirmed' | 'failed',
  extra: { by?: string; messageId?: string; reason?: string } = {}): Promise<{ action?: 'send' | 'check' | 'done'; message_id?: string | null; error?: QuoteSendFail; done?: boolean }> {
  const res = await serviceFetch('/rest/v1/rpc/quote_wa_step', {
    method: 'POST',
    body: JSON.stringify({ p_quote: quoteId, p_run: run, p_step: step, p_event: event, p_by: extra.by ?? null, p_message_id: extra.messageId ?? null, p_reason: extra.reason ?? null }),
  })
  if (!res.ok) {
    console.error('[cotización] registro del envío falló', event, step, res.status)
    // Sin poder anotar el paso no se manda nada (no habría cómo evitar repetirlo). Después de enviado, el mensaje ya salió: se sigue.
    if (event === 'begin') throw new ApiError(503, 'db_unavailable')
    return {}
  }
  return (await res.json()) as { action?: 'send' | 'check' | 'done'; message_id?: string | null; error?: QuoteSendFail; done?: boolean }
}

interface SendCtx { session: Session; quoteId: string; to: string; dest: string; q: QuoteForClient; url: string }
export type StepResult = { ok: true; step: QuoteWaStep; confirmed: boolean; done: boolean } | { ok: false; step: QuoteWaStep; reason: QuoteSendFail }

/** Manda el mensaje de un paso. El 2 sube antes el PDF a Superchat y lo manda como archivo adjunto (sin texto). */
async function sendStepMessage(c: SendCtx, step: QuoteWaStep): Promise<SendResult | { ok: false; upload: QuoteSendFail; detail: unknown }> {
  if (step === 1) return withRetry(() => sendText(c.to, quoteWaIntro(c.url)))
  // El valor: lo que dice ESTA cotización (abono, solo comisión o todo en la actividad), con «hoy», «mañana» o «el día de la actividad»
  // según la fecha de la actividad frente al día del envío (hora de Colombia).
  if (step === 3) {
    const when = activityWhen(c.q.items.map((i) => i.date), todayInColombia())
    return withRetry(() => sendText(c.to, quoteWaValueMessage(payPlanOf(c.q.pay_plan), c.q.deposit_cop, c.q.total_cop, when)))
  }
  // Cómo quiere pagar: la plantilla con los botones «En línea» / «Transferencia» (sin plantilla, la pregunta en texto).
  if (step === 4) return withRetry(() => sendPayChoice(c.to, c.q.slug, c.q.first_name.trim().split(/\s+/)[0] || c.q.first_name, c.q.deposit_cop))
  const file = await uploadFile({ bytes: await renderPdf(c.q, c.url), filename: quotePdfName(c.q.code), mimeType: 'application/pdf' })
  if (!file.ok) return { ok: false, upload: file.reason === 'network_error' ? 'network_error' : 'upload_failed', detail: { reason: file.reason, status: file.status, response: file.detail } }
  return withRetry(() => sendMedia(c.to, file.id))
}

/**
 * Un paso del envío. La base decide si se manda, si ya salió (no se repite) o si Superchat ya lo había aceptado (se revisa su estado en vez
 * de reenviarlo). Después de mandarlo se espera a que WhatsApp lo confirme: así el siguiente nunca le gana al anterior.
 */
async function runStep(c: SendCtx, run: string, step: QuoteWaStep): Promise<StepResult> {
  const begin = await waStep(c.quoteId, run, step, 'begin', { by: c.session.me.id })
  if (begin.error) return { ok: false, step, reason: begin.error }
  if (begin.action === 'done') return { ok: true, step, confirmed: true, done: step === 4 }
  const failed = async (reason: QuoteSendFail, detail: unknown): Promise<StepResult> => {
    await waStep(c.quoteId, run, step, 'failed', { reason })
    await logIntegration('whatsapp', 'error', `Cotización ${c.q.code} por WhatsApp: NO salió el paso ${step} de 4, ${STEP_NAME[step]} (${reason}) → ${c.dest}`, {
      detail: { quoteId: c.quoteId, run, step, ...(detail as object) },
    })
    return { ok: false, step, reason }
  }

  // «Todo en la actividad»: no hay nada que pagar, así que no hay 4.º mensaje (queda como hecho para cerrar el envío).
  if (step === 4 && payPlanOf(c.q.pay_plan) === 'onsite') {
    const end = await waStep(c.quoteId, run, step, 'ok')
    if (end.done) await logIntegration('whatsapp', 'info', `Cotización ${c.q.code} enviada por WhatsApp (propuesta, PDF y valor) → ${c.dest}`, { detail: { quoteId: c.quoteId, run, by: c.session.me.id } })
    return { ok: true, step, confirmed: true, done: true }
  }
  let messageId = begin.message_id ?? undefined
  let conversationId: string | undefined
  if (begin.action === 'send') {
    const sent = await sendStepMessage(c, step)
    if ('upload' in sent) return failed(sent.upload, { step: 'pdf', ...(sent.detail as object) })
    if (!sent.ok) return failed(failOf(sent), { reason: sent.reason, status: sent.status, response: sent.detail })
    messageId = sent.messageId
    conversationId = sent.conversationId
    if (messageId) await waStep(c.quoteId, run, step, 'accepted', { messageId })
  }
  const delivery = messageId ? await waitDelivery(messageId, step === 2 ? SEND_TIMING.mediaWaitMs : SEND_TIMING.textWaitMs) : { state: 'pending' as const, status: null }
  // Fuera de la ventana de 24 h, a veces Superchat lo acepta y WhatsApp lo rechaza segundos después («sending_failed»).
  if (delivery.state === 'failed') return failed('not_delivered', { message: messageId, status: delivery.status })
  const end = await waStep(c.quoteId, run, step, delivery.state === 'sent' ? 'ok' : 'unconfirmed')
  if (step === 2) await labelQuoteSent(c, conversationId ?? ('conversationId' in delivery ? delivery.conversationId : undefined))
  if (step === 4 && end.done) {
    await logIntegration('whatsapp', 'info', `Cotización ${c.q.code} enviada por WhatsApp (propuesta, PDF, valor y forma de pago) → ${c.dest}`, {
      detail: { quoteId: c.quoteId, run, by: c.session.me.id },
    })
  }
  return { ok: true, step, confirmed: delivery.state === 'sent', done: step === 4 }
}

/**
 * POST /api/admin/quotes/:id/send · envía la cotización al WhatsApp del cliente por Superchat, SIN plantilla (la conversación ya está
 * abierta), en 4 mensajes: presentación con el enlace, el PDF, la pregunta de cómo reservar y el abono. Solo cuando salen los 4 la
 * cotización queda «enviada» (cuántas veces y cuándo).
 *   { run, step }  el panel manda los pasos uno a uno (así muestra el progreso) → { ok: true, step, confirmed, done } o { ok: false, step, reason }.
 *                  `run` es el id del envío (lo crea el panel); repetir un paso que ya salió no lo reenvía: así se reintenta solo lo que falta.
 *   {}             los 4 seguidos en este mismo llamado (un panel que aún no se ha recargado) → { ok, confirmed } o { ok: false, step, reason }.
 * Regla de WhatsApp: un mensaje libre solo llega si el cliente escribió en las últimas 24 h; si no, `window_closed` / `not_delivered`.
 */
export async function quoteSend(session: Session, id: string, body: unknown = {}): Promise<Response> {
  const quote = await quoteOf(session, id)
  if (quote.status !== 'open') throw new ApiError(409, 'quote_closed')
  if (quote.online_paid_cop !== null && quote.online_paid_cop !== undefined) throw new ApiError(409, 'quote_paid_online')
  const { to, dest } = await recipientOf(session, quote)
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')
  const q = await quoteByToken(quote.slug, false)
  if (!q) throw new ApiError(404, 'not_found')
  if (q.state === 'expired') throw new ApiError(409, 'quote_expired')
  const url = clientUrl(q.slug)
  // El primer mensaje ES el enlace: sin SITE_URL no se manda nada (antes de empezar, no a medias).
  if (!url) throw new ApiError(503, 'site_url_missing')
  const c: SendCtx = { session, quoteId: quote.id as string, to, dest, q, url }

  const b = (body && typeof body === 'object' ? body : {}) as { run?: unknown; step?: unknown }
  if (b.run === undefined && b.step === undefined) {
    const run = randomUUID()
    let confirmed = true
    for (const step of QUOTE_WA_STEPS) {
      if (step > 1) await sleep(SEND_TIMING.gapMs)
      const r = await runStep(c, run, step)
      if (!r.ok) return json(r)
      confirmed &&= r.confirmed
    }
    return json({ ok: true, confirmed })
  }
  if (typeof b.run !== 'string' || !isUuid(b.run)) throw new ApiError(400, 'invalid_input')
  const step = QUOTE_WA_STEPS.find((s) => s === b.step)
  if (!step) throw new ApiError(400, 'invalid_input')
  return json(await runStep(c, b.run, step))
}

/** «Parasail para el dom 15 nov · 2 personas» (+ «y 1 más» si hay varios productos): la segunda variable de la plantilla de reactivación. */
export function quotePlanText(items: QuoteForClient['items']): string {
  const first = items[0]
  if (!first) return 'tu plan'
  const pax = first.adults + first.children
  const parts = [first.date ? `para el ${shortDate(first.date)}` : '', pax ? `${pax} ${pax === 1 ? 'persona' : 'personas'}` : ''].filter(Boolean)
  const more = items.length > 1 ? ` y ${items.length - 1} más` : ''
  return `${first.name}${more}${parts.length ? ` ${parts.join(' · ')}` : ''}`
}

/**
 * POST /api/admin/quotes/:id/reopen · el cliente no escribe hace más de 24 h y WhatsApp no deja mandarle la cotización (`window_closed`).
 * Se le manda la plantilla aprobada de reactivación (la misma del recordatorio de Potenciales, `prospectReminder`: nombre y plan). Cuando
 * responda, la conversación queda abierta y el asesor completa el envío. Respeta la lista «no contactar» de Campañas.
 *   → { ok: true } o { ok: false, reason }
 */
export async function quoteReopen(session: Session, id: string): Promise<Response> {
  const quote = await quoteOf(session, id)
  if (quote.status !== 'open') throw new ApiError(409, 'quote_closed')
  const { to, dest, phone } = await recipientOf(session, quote)
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')
  if (!pickTemplate('prospectReminder', await panelIdsFor(['prospectReminder']))) return json({ ok: false, reason: 'template_not_configured' })
  if (phone) {
    const optout = await serviceFetch(`/rest/v1/campaign_optouts?phone=eq.${encodeURIComponent(phone)}&select=phone`)
    if (optout.ok && ((await optout.json()) as unknown[]).length) return json({ ok: false, reason: 'opted_out' })
  }
  const q = await quoteByToken(quote.slug, false)
  if (!q) throw new ApiError(404, 'not_found')
  if (q.state === 'expired') throw new ApiError(409, 'quote_expired')
  const name = String(quote.first_name ?? '').trim().split(/\s+/)[0] || 'Hola'
  const [r] = await sendMessages([{ kind: 'prospectReminder', to, variables: [name, quotePlanText(q.items)] }])
  if (!r?.ok) return json({ ok: false, reason: r?.status === 429 ? 'rate_limited' : r?.reason === 'network_error' ? 'network_error' : 'rejected' })
  await logIntegration('whatsapp', 'info', `Cotización ${q.code}: plantilla de reactivación enviada (ventana de 24 h cerrada) → ${dest}`, {
    detail: { quoteId: quote.id, by: session.me.id },
  })
  return json({ ok: true })
}

/**
 * POST /api/admin/quotes/:id/send-pdf · le manda al cliente por WhatsApp SOLO el PDF, como archivo adjunto y sin texto. Lo decide el asesor:
 *   · Cotización ABIERTA («Enviar solo el PDF»): el cliente ya está conversando con el asesor (p. ej. ya le compró y ahora le cotiza otra
 *     cosa), así que no se repiten la presentación, la pregunta de reserva ni el abono: el asesor le escribe a mano lo que quiera. Queda
 *     como compartida (`sent_at`) y la conversación recibe la etiqueta de cotización enviada, como en el envío completo.
 *   · Cotización VENDIDA («Enviar PDF»): el PDF actualizado (con lo abonado y el saldo). No toca la venta.
 * → { ok: true, confirmed } o { ok: false, reason } (200: el panel muestra el motivo).
 */
export async function quoteSendPdf(session: Session, id: string): Promise<Response> {
  const quote = await quoteOf(session, id)
  const sold = quote.status === 'sold'
  if (!sold && quote.status !== 'open') throw new ApiError(409, 'quote_closed')
  if (!sold && quote.online_paid_cop !== null && quote.online_paid_cop !== undefined) throw new ApiError(409, 'quote_paid_online')
  const { to, dest } = await recipientOf(session, quote)
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')
  const q = await quoteByToken(quote.slug, false)
  if (!q) throw new ApiError(404, 'not_found')
  if (!sold && q.state === 'expired') throw new ApiError(409, 'quote_expired')
  const what = sold ? 'vendida: el PDF actualizado' : 'solo el PDF (sin los mensajes de presentación, pregunta y abono)'
  const fail = async (reason: QuoteSendFail, detail: unknown): Promise<Response> => {
    await logIntegration('whatsapp', 'error', `Cotización ${q.code} ${what}: NO salió (${reason}) → ${dest}`, { detail: { quoteId: quote.id, ...(detail as object) } })
    return json({ ok: false, reason })
  }
  const file = await uploadFile({ bytes: await renderPdf(q, clientUrl(q.slug)), filename: quotePdfName(q.code, q.state), mimeType: 'application/pdf' })
  if (!file.ok) return fail(file.reason === 'network_error' ? 'network_error' : 'upload_failed', { reason: file.reason, status: file.status, response: file.detail })
  const sent = await withRetry(() => sendMedia(to, file.id))
  if (!sent.ok) return fail(failOf(sent), { reason: sent.reason, status: sent.status, response: sent.detail })
  const delivery = sent.messageId ? await waitDelivery(sent.messageId, SEND_TIMING.mediaWaitMs) : { state: 'pending' as const, status: null }
  if (delivery.state === 'failed') return fail('not_delivered', { message: sent.messageId, status: delivery.status })
  if (!sold) {
    // Constancia de que el cliente ya la tiene (si falla, el PDF ya salió: no se reporta como error del envío).
    await userRpc(session.token, 'mark_quote_sent', { p_id: quote.id }).catch((e: unknown) => console.error('[cotización] mark_quote_sent falló', e))
    await labelQuoteSent({ quoteId: quote.id as string, dest, q }, sent.conversationId ?? ('conversationId' in delivery ? delivery.conversationId : undefined))
  }
  await logIntegration('whatsapp', 'info', `Cotización ${q.code} ${what} enviado por WhatsApp → ${dest}`, { detail: { quoteId: quote.id, message: sent.messageId, by: session.me.id } })
  return json({ ok: true, confirmed: delivery.state === 'sent' })
}

/**
 * El último envío por WhatsApp de la cotización (para que la ficha muestre el progreso o qué paso falta). Si la tabla aún no existe
 * (sitio publicado antes de la migración) la ficha igual abre.
 */
async function lastSend(token: string, id: string): Promise<Record<string, unknown> | null> {
  try {
    const { data } = await userRest<Record<string, unknown>[]>(token, `quote_wa_sends?quote_id=eq.${id}&select=id,started_at,updated_at,steps,failed_step,failed_reason,failed_at,done_at&order=started_at.desc&limit=1`)
    return data[0] ?? null
  } catch {
    return null
  }
}

/**
 * POST /api/admin/quotes/:id/delete-test { reason, confirm: 'ELIMINAR' } · solo el administrador: borra una cotización de PRUEBA ya vendida (o
 * pagada en línea) junto con sus reservas y sus pagos, todo o nada (admin_delete_test_quote, en la base). Las reservas borradas salen también
 * de la hoja de respaldo. → { deleted_bookings: [...], sheets }
 */
export async function quoteDeleteTest(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(400, 'invalid_data')
  if (body.confirm !== 'ELIMINAR') throw new ApiError(400, 'confirmation_required')
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
  if (reason.length < 3) throw new ApiError(400, 'reason_required')
  const out = await userRpc<{ deleted_bookings: string[] | null }>(session.token, 'admin_delete_test_quote', { p_id: id, p_reason: reason, p_confirm: 'ELIMINAR' })
  const deleted = Array.isArray(out?.deleted_bookings) ? out.deleted_bookings : []
  const sheets: SheetDeleteResult = deleted.length ? await deleteFromSheet(deleted) : { status: 'removed', removed: 0 }
  return json({ deleted_bookings: deleted, sheets })
}
