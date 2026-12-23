import { QUOTE_WA_PAY_CHOICE_TEXT, TRANSFER_AFTER_TEXT, TRANSFER_PENDING_MESSAGE } from '../../src/lib/payPlans.js'
import { formatCOP } from '../../src/lib/format.js'
import { transferAccountsText } from '../../src/lib/transferAccounts.js'
import { serviceFetch } from './admin/supabase.js'
import { logIntegration } from './integration-log.js'
import { ownerOrAdminNumbers } from './recipients.js'
import { waitUntil } from '@vercel/functions'
import { env } from './env.js'
import { chatFromSuperchatRef, fetchTemplate, rememberContact, sendMedia, sendTemplate, sendText, waitSent, type SendResult, type TemplateInfo } from './superchat.js'
import { accountFileId, loadActiveTransferAccounts, type TransferConfig } from './transferAccounts.js'
import { todayInColombia } from './validate.js'
import { panelIdsFor, pickTemplate, type TemplateKind } from './templates.js'
import { messages, sendMessages } from './whatsapp-notify.js'

/**
 * Cotización por WhatsApp: cómo quiere pagar el cliente.
 *  · El 4.º mensaje del envío es la plantilla «¿Cómo prefieres pagar?» con dos botones: «En línea» (enlace a /pagar/<código>, que abre el
 *    pago de Bold por el valor exacto) y «Transferencia» (respuesta rápida). Sin la plantilla, o sin aprobar, sale la pregunta en texto.
 *  · Si toca «Transferencia», el aviso de Superchat lo trae como un mensaje del cliente y se le mandan, en orden, los datos para transferir:
 *    las cuentas ACTIVAS de Finanzas → Cuentas para recibir (un mensaje con los datos de todas, la imagen de cada una y el cierre que se
 *    escribió ahí) o, si no hay ninguna activa, la plantilla del panel con los datos y la imagen («01: Pago …») y después la plantilla
 *    «02: Pago mensaje» («🔒 Realiza tu pago y envíanos el comprobante…»). Su asesor recibe el aviso (una sola vez por cotización). Si no se
 *    encuentra su cotización, los datos le llegan igual (pidió transferir) y el aviso va a los administradores.
 */

/** «02: Pago mensaje» en Superchat: lo que sale después de los datos de la cuenta (SUPERCHAT_TEMPLATE_TRANSFER_AFTER; vacío = no se envía). */
export const transferAfterTemplateId = (): string => env.superchatTemplateTransferAfter() ?? ''

/**
 * Las variables de una plantilla, en orden: la del botón de enlace (la que aparece en su dirección, p. ej. `/pagar/{{1}}`) lleva el
 * código de la cotización; las del texto, los valores que se pasen (si faltan, se repite el último). Así sirve la plantilla tal como esté
 * armada en Superchat.
 */
export function templateVariables(info: Pick<TemplateInfo, 'variables' | 'buttons'>, urlValue: string, bodyValues: string[]): string[] {
  const positions = info.variables.map((v) => v.position).sort((a, b) => a - b)
  const inUrl = new Set(positions.filter((p) => info.buttons.some((b) => (b.target ?? '').includes(`{{${p}}}`))))
  let i = 0
  return positions.map((p) => (inUrl.has(p) ? urlValue : bodyValues[Math.min(i++, Math.max(bodyValues.length - 1, 0))] ?? ''))
}

/**
 * Manda la plantilla si Meta ya la aprobó. `null` = no se puede usar como plantilla: sin aprobar, o es una plantilla de texto de Superchat
 * (`generic_template`), que Superchat rechaza como plantilla de WhatsApp; esas se mandan como mensajes normales (ver `sendAsMessages`).
 */
async function sendIfApproved(id: string, to: string, urlValue: string, bodyValues: string[]): Promise<{ sent: SendResult; info: TemplateInfo } | { info: TemplateInfo | null; sent: null }> {
  if (!id) return { info: null, sent: null }
  const info = await fetchTemplate(id)
  if ('error' in info) return { info: null, sent: null }
  if (info.type === 'generic_template' || (info.status && info.status !== 'approved')) return { info, sent: null }
  const sent = await sendTemplate({ to, templateId: id, variables: templateVariables(info, urlValue, bodyValues), ...(info.headerFileId ? { fileId: info.headerFileId } : {}) })
  return { info, sent }
}

/** Lee la plantilla del panel (o de Vercel) y la manda si Meta ya la aprobó. `null` = no está puesta o no se puede usar. */
async function sendPanelTemplate(kind: TemplateKind, to: string, urlValue: string, bodyValues: string[]): Promise<{ sent: SendResult; info: TemplateInfo } | { info: TemplateInfo | null; sent: null }> {
  const id = pickTemplate(kind, await panelIdsFor([kind]))
  if (!id) return { info: null, sent: null }
  return sendIfApproved(id, to, urlValue, bodyValues)
}

/**
 * Una plantilla como mensajes normales (la conversación está abierta: el cliente acaba de escribir), como sale al mandarla a mano en
 * Superchat: primero su texto y después sus archivos (encabezado y adjuntos). Cada uno espera a que WhatsApp confirme el anterior: la imagen
 * tarda en subir y, sin esperar, llegaría de última. Devuelve si salió algo.
 */
async function sendAsMessages(to: string, info: TemplateInfo): Promise<boolean> {
  let ok = false
  const body = info.body?.trim()
  if (body) {
    const t = await sendText(to, body)
    ok = t.ok
    await waitSent(t.messageId, 8_000)
  }
  for (const file of info.fileIds ?? []) {
    const m = await sendMedia(to, file)
    ok ||= m.ok
    await waitSent(m.messageId, 20_000)
  }
  return ok
}

/** Una plantilla, del tipo que sea: como plantilla si Meta la aprobó y, si no, su texto y sus archivos como mensajes. Devuelve si salió. */
async function sendTemplateOrMessages(r: { sent: SendResult; info: TemplateInfo } | { info: TemplateInfo | null; sent: null }, to: string): Promise<boolean> {
  if (r.sent?.ok) {
    await waitSent(r.sent.messageId, 20_000)
    return true
  }
  if (r.info?.body?.trim() || r.info?.fileIds?.length) return sendAsMessages(to, r.info)
  return false
}

/** El 4.º mensaje del envío: la plantilla con los botones o, si no se puede, la pregunta en texto. */
export async function sendPayChoice(to: string, slug: string, firstName: string, deposit: number): Promise<SendResult> {
  try {
    const r = await sendPanelTemplate('payChoice', to, slug.toLowerCase(), [firstName, formatCOP(deposit)])
    if (r.sent?.ok) return r.sent
  } catch {
    /* sin plantilla: la pregunta en texto */
  }
  return sendText(to, QUOTE_WA_PAY_CHOICE_TEXT)
}

/** ¿Tocó «Transferencia»? (el texto del botón, con o sin emoji, o escrito a mano). */
export function isTransferTap(body: unknown): boolean {
  if (typeof body !== 'string' || body.length > 60) return false
  const t = body.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
  return ['transferencia', 'por transferencia', 'pagar por transferencia', 'transferencia bancaria'].includes(t)
}

interface TransferQuote {
  id: string; number: number; slug: string; first_name: string; last_name: string; phone: string; deposit_cop: number; total_cop: number
  pay_plan: string; created_by: string | null; first: boolean
}

/** Un mensaje que entra, tal como lo trae el aviso de Superchat (solo lo que se usa aquí). */
export interface TapMessage {
  conversation_id?: string
  conversation?: { id?: string }
  from?: { identifier?: string }
  content?: { body?: string }
}

/**
 * Quién tocó el botón y a dónde se le responde. Con celular: su número. El cliente que escribe con su USUARIO de WhatsApp (sin mostrar su
 * número) no trae celular en el aviso: se lee su conversación en Superchat (su contacto `ct_…`, el chat de su usuario `ch_…` y su celular si
 * Superchat lo tiene) y se le responde a su contacto, que es por donde Superchat le entrega.
 */
export interface Tapper {
  /** A dónde se le escriben los datos: `+57…` o su contacto de Superchat `ct_…`. */
  to: string
  /** Su celular en dígitos (sin +), o '' si solo tiene usuario de WhatsApp. */
  digits: string
  /** El chat de su usuario de WhatsApp (`ch_…`), si tiene: así quedan guardadas sus cotizaciones. */
  handle: string | null
  username: string | null
  /** La conversación desde donde escribió (`cv_…`), si se sabe. */
  conversation?: string | null
}

/** El celular del aviso, si el identificador ES un número (no un usuario ni un chat que tengan dígitos). */
function phoneDigitsOf(identifier: unknown): string {
  if (typeof identifier !== 'string') return ''
  const t = identifier.trim()
  if (!/^\+?[0-9][0-9\s().-]{8,20}$/.test(t)) return ''
  const d = t.replace(/\D/g, '')
  return /^[0-9]{10,15}$/.test(d) ? d : ''
}

/** La conversación del aviso (`cv_…`), si viene. */
export const conversationOf = (m: TapMessage | undefined): string | null =>
  [m?.conversation_id, m?.conversation?.id].find((v): v is string => typeof v === 'string' && /^cv_[A-Za-z0-9]{1,64}$/.test(v)) ?? null

/** Lee en Superchat la conversación donde tocó el botón (solo si es del WhatsApp de Parasail Cartagena). `null` si no se puede. */
async function tapperFromConversation(conversationId: string): Promise<Tapper | null> {
  const channel = env.superchatChannelId()
  if (!channel || !env.superchatApiKey()) return null
  const chat = await chatFromSuperchatRef(conversationId, channel)
  if ('error' in chat) return null
  rememberContact(chat.handleId, chat.contactId)
  const digits = phoneDigitsOf(chat.phone)
  return { to: chat.contactId, digits, handle: chat.handleId, username: chat.username, conversation: chat.conversationId }
}

/**
 * Aviso de Superchat de un mensaje que entra: si es el botón «Transferencia» (o el cliente lo escribió), le llegan los datos para
 * transferir y su asesor recibe el aviso. Sirve con celular o con usuario de WhatsApp. Si no se encuentra su cotización abierta enviada
 * por WhatsApp, los datos le llegan igual (pidió transferir) y el aviso va a los administradores. Devuelve si era eso. Nunca lanza.
 */
export async function handleTransferTap(message: TapMessage | undefined, opts: { background?: boolean } = {}): Promise<boolean> {
  try {
    if (!isTransferTap(message?.content?.body)) return false
    const digits = phoneDigitsOf(message?.from?.identifier)
    const conversation = conversationOf(message)
    let who: Tapper | null = digits ? { to: `+${digits}`, digits, handle: null, username: null, conversation } : null
    let q = digits ? await quoteByPhone(digits) : null
    // Sin celular (usuario de WhatsApp), o con celular pero su cotización quedó en el chat de su usuario: se mira su conversación.
    if (!q && conversation) {
      const chat = await tapperFromConversation(conversation)
      if (chat) {
        if (!who) who = chat
        if (chat.digits && chat.digits !== digits) q = await quoteByPhone(chat.digits)
        if (!q && chat.handle) q = await quoteByHandle(chat.handle)
      }
    }
    if (!who) {
      await logIntegration('whatsapp', 'error', 'Un cliente tocó «Transferencia» pero el aviso de Superchat no trae su número y no se pudo leer su conversación de Parasail Cartagena: no se le pudo responder', { detail: { from: String(message?.from?.identifier ?? '').slice(0, 80), conversation } })
      return false
    }
    // Los mensajes salen uno a uno esperando que WhatsApp confirme cada uno (la imagen tarda): desde el aviso de Superchat, en segundo
    // plano, para responderle rápido.
    const work = sendTransferData(q, who)
    if (opts.background) waitUntil(work)
    else await work
    return true
  } catch (e) {
    console.error('[cotización] transferencia', e)
    return false
  }
}

/** Quién tocó un botón: por su celular o, si escribe con su usuario de WhatsApp, por su conversación de Parasail. `null` si no se sabe. */
export async function whoTapped(message: TapMessage | undefined): Promise<Tapper | null> {
  const digits = phoneDigitsOf(message?.from?.identifier)
  const conversation = conversationOf(message)
  if (digits) return { to: `+${digits}`, digits, handle: null, username: null, conversation }
  return conversation ? tapperFromConversation(conversation) : null
}

/** La cotización abierta de ese celular que se le envió por WhatsApp (la marca: el aviso al asesor sale una vez). `null` si no hay o falla. */
async function quoteByPhone(digits: string): Promise<TransferQuote | null> {
  try {
    const res = await serviceFetch('/rest/v1/rpc/quote_for_transfer', { method: 'POST', body: JSON.stringify({ p_phone: digits }) })
    if (!res.ok) {
      await logIntegration('whatsapp', 'error', `Un cliente tocó «Transferencia» y no se pudo buscar su cotización (HTTP ${res.status})`, { detail: { phone: digits } })
      return null
    }
    return ((await res.json()) as TransferQuote | null) ?? null
  } catch (e) {
    console.error('[cotización] transferencia: buscar la cotización', e)
    return null
  }
}

/**
 * Lo mismo que `quote_for_transfer`, para el cliente con usuario de WhatsApp: su cotización abierta que se le envió por el chat de su
 * usuario (`wa_handle_id`) en los últimos 7 días, vigente y con algo que pagar por adelantado. La marca la primera vez (`first`).
 */
async function quoteByHandle(handle: string): Promise<TransferQuote | null> {
  if (!/^ch_[A-Za-z0-9]{1,64}$/.test(handle)) return null
  try {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
    const res = await serviceFetch(`/rest/v1/quotes?wa_handle_id=eq.${handle}&status=eq.open&online_paid_cop=is.null&pay_plan=in.(deposit,commission)`
      + `&deposit_cop=gt.0&valid_until=gte.${todayInColombia()}&wa_sent_at=gt.${encodeURIComponent(since)}`
      + '&select=id,number,slug,first_name,last_name,phone,deposit_cop,total_cop,pay_plan,created_by,transfer_requested_at&order=wa_sent_at.desc&limit=1')
    if (!res.ok) {
      await logIntegration('whatsapp', 'error', `Un cliente tocó «Transferencia» y no se pudo buscar su cotización por su usuario de WhatsApp (HTTP ${res.status})`, { detail: { handle } })
      return null
    }
    const row = ((await res.json()) as (Omit<TransferQuote, 'first'> & { transfer_requested_at: string | null })[])[0]
    if (!row) return null
    let first = false
    if (!row.transfer_requested_at) {
      const mark = await serviceFetch(`/rest/v1/quotes?id=eq.${row.id}&transfer_requested_at=is.null`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ transfer_requested_at: new Date().toISOString() }) })
      first = mark.ok && (((await mark.json().catch(() => [])) as unknown[]) ?? []).length > 0
    }
    return { id: row.id, number: row.number, slug: row.slug, first_name: row.first_name, last_name: row.last_name, phone: row.phone ?? '', deposit_cop: row.deposit_cop, total_cop: row.total_cop, pay_plan: row.pay_plan, created_by: row.created_by, first }
  } catch (e) {
    console.error('[cotización] transferencia: buscar la cotización por usuario', e)
    return null
  }
}

/**
 * Las cuentas de Finanzas → Cuentas para recibir: un mensaje con los datos de todas (fácil de copiar) y después la imagen de cada una que
 * tenga, esperando que WhatsApp confirme cada mensaje. Si el archivo guardado en Superchat ya no sirve, la imagen se sube de nuevo una vez.
 * Devuelve si salieron los datos y las cuentas cuya imagen no salió.
 */
async function sendAccounts(to: string, cfg: TransferConfig): Promise<{ sent: boolean; failedImages: string[] }> {
  const t = await sendText(to, transferAccountsText(cfg.intro, cfg.accounts))
  if (!t.ok) return { sent: false, failedImages: [] }
  await waitSent(t.messageId, 8_000)
  const failedImages: string[] = []
  for (const a of cfg.accounts) {
    if (!a.image_path && !a.superchat_file_id) continue
    let file = await accountFileId(a)
    let m = file ? await sendMedia(to, file) : null
    if (!m?.ok && a.superchat_file_id && a.image_path) {
      file = await accountFileId(a, true)
      if (file) m = await sendMedia(to, file)
    }
    if (m?.ok) await waitSent(m.messageId, 20_000)
    else failedImages.push(a.bank)
  }
  return { sent: true, failedImages }
}

/** ¿La plantilla de datos trae imagen (o archivo) para reenviar? */
const hasFiles = (info: TemplateInfo | null): boolean => !!info && (!!info.headerFileId || !!info.fileIds?.length)

/**
 * Lo que recibe el cliente que eligió transferencia, EN ORDEN: las cuentas activas del panel (datos, imágenes y cierre) o, sin ninguna, la
 * plantilla del panel con los datos de la cuenta (su texto y después la imagen) y después «02: Pago mensaje». Y el aviso al asesor (o a los
 * administradores, sin cotización). Nunca lanza.
 */
async function sendTransferData(q: TransferQuote | null, who: Tapper): Promise<void> {
  try {
    const { to, digits } = who
    const contact = digits ? `+${digits}` : who.username ? `@${who.username}` : 'su chat de WhatsApp'
    const code = q ? `COT-${String(q.number).padStart(4, '0')}` : ''
    const name = q ? q.first_name.trim().split(/\s+/)[0] || q.first_name : ''
    const subject = q ? `Cotización ${code}` : `El cliente ${contact} (sin cotización abierta enviada por WhatsApp)`

    // 1) Los datos: las cuentas activas de Finanzas → Cuentas para recibir o, sin ninguna, la plantilla «datos para transferir» del panel
    //    (hoy una plantilla de texto de Superchat con imagen).
    let dataSent = false
    let closing: string | null = null
    const accounts = await loadActiveTransferAccounts()
    if (accounts?.accounts.length) {
      try {
        const r = await sendAccounts(to, accounts)
        dataSent = r.sent
        closing = accounts.closing
        if (r.sent && r.failedImages.length) await logIntegration('whatsapp', 'warning', `${subject}: no salió la imagen de ${r.failedImages.join(', ')} (Finanzas → Cuentas para recibir); los datos sí`, { detail: { quoteId: q?.id ?? null } })
      } catch {
        dataSent = false
      }
    } else {
      let dataInfo: TemplateInfo | null = null
      try {
        const r = await sendPanelTemplate('transferData', to, q ? q.slug.toLowerCase() : '', q ? [name, formatCOP(q.deposit_cop)] : [])
        dataInfo = r.info
        dataSent = await sendTemplateOrMessages(r, to)
      } catch {
        dataSent = false
      }
      if (dataSent && !hasFiles(dataInfo)) await logIntegration('whatsapp', 'warning', `${subject}: la plantilla «datos para transferir» no trae imagen que se pueda reenviar; salió solo el texto`, { detail: { quoteId: q?.id ?? null, template: dataInfo?.id ?? null } })
    }

    // 2) El cierre: el del panel con las cuentas; con la plantilla, «02: Pago mensaje» (o su texto, si Superchat no la entrega). Si los
    //    datos no salieron: «en un momento te los comparto».
    if (dataSent && closing !== null) {
      await sendText(to, closing)
    } else if (dataSent) {
      let afterSent = false
      try {
        afterSent = await sendTemplateOrMessages(await sendIfApproved(transferAfterTemplateId(), to, '', []), to)
      } catch {
        afterSent = false
      }
      if (!afterSent) await sendText(to, TRANSFER_AFTER_TEXT)
    } else {
      await sendText(to, TRANSFER_PENDING_MESSAGE)
    }
    await logIntegration('whatsapp', dataSent ? (q ? 'info' : 'warning') : 'error', dataSent
      ? `${subject}: el cliente eligió transferencia y recibió los datos de la cuenta`
      : `${subject}: el cliente eligió transferencia pero NO salieron los datos de la cuenta (revisa Finanzas → Cuentas para recibir o la plantilla «datos para transferir»): hay que mandárselos`, { detail: { quoteId: q?.id ?? null, phone: digits || null, handle: who.handle } })

    // Al asesor dueño (o a los administradores), una sola vez por cotización; si los datos no salieron o no hay cotización, siempre.
    if (!q || q.first || !dataSent) {
      const owners = await ownerOrAdminNumbers(q?.created_by ?? null)
      const what = dataSent ? 'Eligió pagar por transferencia' : 'Eligió transferencia y NO le llegaron los datos: mándaselos'
      const detail = q ? `${what} · ${code} · ${formatCOP(q.deposit_cop)} · pendiente del comprobante` : `${what} · no se encontró su cotización enviada por WhatsApp · pendiente del comprobante`
      const client = q ? `${q.first_name} ${q.last_name}`.trim() + ` · ${q.phone || contact}` : `Cliente · ${contact}`
      // El botón «Abrir chat» lleva su número; sin número (usuario de WhatsApp), «0» como en los recordatorios de potenciales: el asesor
      // lo encuentra en Superchat por su @usuario, que va en el aviso.
      if (owners.length) await sendMessages(messages(owners.map((n) => ({ kind: 'pendingAdvisor' as const, to: n, variables: [client, detail, digits || '0'], chat: { conversation: who.conversation, handle: who.handle, username: who.username } }))))
    }
  } catch (e) {
    console.error('[cotización] transferencia', e)
  }
}
