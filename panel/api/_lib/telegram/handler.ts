import { waitUntil } from '@vercel/functions'
import { ERRORS } from '../../../src/admin/labels.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { briefingData, runCraby, type ChatTurn, type CrabyAnswer } from '../craby.js'
import { cancelAction, confirmAction } from '../crabyActions.js'
import { quoteSend } from '../admin/quotes.js'
import type { Session } from '../admin/session.js'
import { serviceFetch, userRpc } from '../admin/supabase.js'
import { logIntegration } from '../integration-log.js'
import { answerCallback, clearButtons, editMessage, sendMessage, typing, validSecret, TelegramError, type Keyboard } from './bot.js'
import { actionHtml, cardsHtml, chunks, esc, toHtml } from './format.js'
import { withSession, type Identity } from './session.js'
import { morningHtml } from './summary.js'

/**
 * Copiloto en Telegram: otro canal para el MISMO Copiloto (runCraby): mismas instrucciones, herramientas, permisos, topes y acciones con
 * confirmación. Aquí solo está lo propio de Telegram: quién escribe (por su id de Telegram, nunca por su @nombre), los comandos, los
 * botones de confirmar y la memoria de la conversación por persona.
 *
 * Seguridad:
 *  · El aviso solo se acepta con el secreto de Telegram (cabecera X-Telegram-Bot-Api-Secret-Token), y cada actualización se procesa UNA
 *    vez (telegram_seen): los reintentos y los duplicados no repiten nada.
 *  · Sin vínculo activo, el bot no muestra ni un dato: solo cómo vincularse.
 *  · Cada mensaje se responde con la sesión de la persona vinculada (session.ts): ve y hace exactamente lo que vería y haría en el panel.
 *  · Un botón «Confirmar» solo sirve una vez, solo para quien preparó la acción y antes de 15 minutos; los permisos se vuelven a revisar
 *    al ejecutar.
 */

export interface TgUser { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string }
interface TgChat { id: number; type: string }
export interface TgMessage { message_id: number; from?: TgUser; chat: TgChat; text?: string }
export interface TgCallback { id: string; from: TgUser; message?: TgMessage; data?: string }
export interface TgUpdate { update_id: number; message?: TgMessage; callback_query?: TgCallback }

type IdentityResult = ({ status: 'ok' } & Identity) | { status: 'unlinked' | 'revoked' | 'not_allowed' | 'off' }

/** Preguntas más largas no (igual que en el panel). */
const MAX_QUESTION = 1_500
/** Mensajes anteriores de la conversación que se le pasan a Copiloto. */
const HISTORY = 12

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null
    throw new ApiError(502, /^[a-z_]+$/.test(body?.message ?? '') ? body!.message! : `telegram_${fn}`)
  }
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

const remember = (user: string, role: 'user' | 'assistant', text: string) =>
  rpc('telegram_remember', { p_user: user, p_role: role, p_text: text.slice(0, 6000) }).catch((e: unknown) => console.error('[telegram] memoria', e instanceof Error ? e.message : e))

export function errorText(code: string): string {
  return ERRORS[code] ?? 'Algo falló. Intenta de nuevo en un momento.'
}

const codeOf = (e: unknown): string => (e instanceof ApiError ? e.code : e instanceof TelegramError ? 'telegram_failed' : 'server_error')

/* ============================== Textos ============================== */

const HELP = [
  '🪂 <b>Soy Copiloto</b>, el copiloto de Parasail Cartagena. Escríbeme como a un compañero:',
  '«¿hay cupo para 5 en el parasail el sábado?», «¿qué reservas de mañana deben saldo?», «déjame un seguimiento con Ana para el viernes», «¿qué anuncio vendió más esta semana?».',
  'También hago cambios en el panel: «registra la venta de Ana, parasail el sábado, abonó 100 mil por Nequi», «Ana llegó», «pásale la reserva de Luis al domingo», «recuérdame mañana llamar a Eva».',
  '',
  '<b>Atajos</b>',
  '/hoy · tu día: reservas y pendientes',
  '/pendientes · seguimientos, cotizaciones y potenciales',
  '/reservas · las de hoy (o «/reservas sábado»)',
  '/manana · las de mañana y quién debe saldo',
  '/cupos · cupos de un producto (ej.: «/cupos parasail sábado»)',
  '/ventas · cómo vas este mes',
  '/reporte · el reporte de una venta para el grupo (ej.: «/reporte Ana Ruiz»)',
  '/seguimientos · atrasados y para hoy',
  '/tareas · tus tareas pendientes',
  '/anuncios · cómo van los anuncios (administrador)',
  '/mes · el mes frente a la meta (administrador)',
  '/nuevo · empezar una conversación nueva',
  '/desvincular · quitar este Telegram',
  '',
  'Lo que prepare para hacer te llega con un botón: <b>nada se hace hasta que lo confirmes</b>.',
  'Cada venta nueva te llega con su reporte listo para pegar en el grupo del proveedor.',
].join('\n')

const HOW_TO_LINK = [
  '🪂 Hola, soy Copiloto, el copiloto del equipo de Parasail Cartagena.',
  '',
  'Para usarme, vincula tu cuenta desde el panel: abre Copiloto → <b>Telegram</b> → <b>Vincular</b> y mándame el código que te da (vence en 10 minutos).',
].join('\n')

const DENIED: Record<string, string> = {
  revoked: '🔒 Tu acceso a Copiloto por Telegram está desactivado. Si crees que es un error, habla con el administrador.',
  not_allowed: '🔒 Tu cuenta del panel no puede usar Copiloto (solo administradores y asesores activos).',
  off: '😴 Copiloto en Telegram está apagado por ahora. El administrador lo enciende en el panel.',
}

const LINK_REPLY: Record<string, string> = {
  invalid_code: '❌ Ese código no sirve o ya venció. Pide uno nuevo en el panel: Copiloto → Telegram → Vincular.',
  too_many_attempts: '⏳ Demasiados intentos con códigos que no sirven. Espera una hora y pide un código nuevo.',
  not_allowed: DENIED.not_allowed!,
  tg_in_use: '⚠️ Este Telegram ya está vinculado a otra persona del equipo. Pídele al administrador que lo desvincule primero.',
}

/** Atajos que son preguntas a Copiloto (gastan una pregunta del tope del día, como en el panel). `null`: falta un dato. */
export const PROMPTS: Record<string, (arg: string) => string | null> = {
  pendientes: () => '¿Qué tengo pendiente hoy? Seguimientos atrasados y de hoy, cotizaciones que están mirando o por vencer y potenciales sin tomar. Dime por cuál empiezo.',
  reservas: (a) => (a ? `¿Qué reservas hay ${a}? Con su estado de pago.` : '¿Qué reservas hay hoy? Con su estado de pago y quién falta por llegar.'),
  manana: () => '¿Qué reservas hay mañana y cuáles tienen saldo pendiente?',
  cupos: (a) => (a ? `¿Cuántos cupos hay: ${a}?` : null),
  ventas: (a) => (a ? `¿Cómo van las ventas ${a}?` : '¿Cómo van mis ventas de este mes frente a la meta?'),
  seguimientos: () => '¿Qué seguimientos tengo atrasados y para hoy? Ordénalos por prioridad.',
  anuncios: (a) => `¿Cómo van los anuncios ${a || 'este mes'}? Inversión, conversaciones, ventas atribuidas, costo por venta y ROAS por campaña. ¿Cuáles conviene escalar o apagar?`,
  reporte: (a) => (a ? `Mándame el reporte para el grupo del proveedor de la venta de ${a}.` : '¿Cuál fue mi última venta? Mándame su reporte para el grupo del proveedor.'),
  mes: () => '¿Cómo va el mes? Ventas frente a la meta y al mes pasado, por asesor, y qué falta para cerrarlo.',
  tareas: () => '¿Qué tareas tengo pendientes? Primero las atrasadas y las de hoy.',
}

/** El código para vincular: 8 caracteres sin letras ni números que se confunden (sin I, O, 0 ni 1). */
const CODE = /^[A-HJ-NP-Z2-9]{8}$/

const displayName = (u: TgUser): string =>
  [u.first_name, u.last_name].filter(Boolean).join(' ').slice(0, 90) + (u.username ? ` (@${u.username.slice(0, 26)})` : '')

/* ============================== La conversación ============================== */

/**
 * La memoria + la pregunta nueva, como la espera Copiloto: alternada (se juntan los mensajes seguidos del mismo lado, por ejemplo el
 * resultado de una acción), empieza y termina con quien pregunta.
 */
export function buildTurns(history: unknown, text: string): ChatTurn[] {
  const turns: ChatTurn[] = []
  for (const h of [...(Array.isArray(history) ? history : []), { role: 'user', text }] as { role?: unknown; text?: unknown }[]) {
    const role = h.role === 'user' || h.role === 'assistant' ? h.role : null
    const t = typeof h.text === 'string' ? h.text.trim() : ''
    if (!role || !t) continue
    const last = turns[turns.length - 1]
    if (last?.role === role) last.text = `${last.text}\n\n${t}`.slice(-6000)
    else turns.push({ role, text: t.slice(0, 6000) })
  }
  const out = turns.slice(-16)
  while (out.length && out[0]!.role !== 'user') out.shift()
  return out
}

async function reply(token: string, chatId: number, html: string): Promise<void> {
  for (const part of chunks(html)) await sendMessage(token, chatId, part)
}

/** Lo que queda en la memoria de lo que respondió Copiloto (con las acciones que dejó listas, para que sepa qué está pendiente). */
const memo = (a: CrabyAnswer): string =>
  a.reply + (a.actions.length ? `\n\n[Acciones que preparaste, cada una con su botón para confirmar o cancelar: ${a.actions.map((x) => `«${x.summary}»`).join('; ')}]` : '')

async function ask(token: string, who: Identity, chatId: number, question: string): Promise<void> {
  if (question.length > MAX_QUESTION) {
    await sendMessage(token, chatId, `Tu mensaje es muy largo (${question.length} caracteres). Resúmelo en menos de ${MAX_QUESTION.toLocaleString('es-CO')}, por favor.`)
    return
  }
  const stop = typing(token, chatId)
  let answer: CrabyAnswer
  try {
    answer = await withSession(who, async (s) => {
      const history = await rpc<ChatTurn[]>('telegram_history', { p_user: who.user_id, p_limit: HISTORY })
      return runCraby(s, buildTurns(history, question), { channel: 'telegram' })
    })
  } catch (e) {
    stop()
    // Si Copiloto no respondió, la pregunta no queda en la memoria (la persona la puede repetir tal cual).
    await sendMessage(token, chatId, `⚠️ ${esc(errorText(codeOf(e)))}`)
    return
  }
  stop()
  await remember(who.user_id, 'user', question)
  await remember(who.user_id, 'assistant', memo(answer))
  const cards = cardsHtml(answer.cards, env.siteUrl())
  await reply(token, chatId, [toHtml(answer.reply), cards].filter(Boolean).join('\n\n'))
  for (const a of answer.actions) {
    const keyboard: Keyboard = [[{ text: `✅ ${a.confirm}`, callback_data: `ok:${a.id}` }, { text: '✖️ Cancelar', callback_data: `no:${a.id}` }]]
    await sendMessage(token, chatId, actionHtml(a), keyboard)
  }
}

/* ============================== Mensajes ============================== */

async function identity(tgUser: number): Promise<IdentityResult> {
  return rpc<IdentityResult>('telegram_identity', { p_tg_user: tgUser })
}

async function link(token: string, msg: TgMessage, from: TgUser, code: string): Promise<void> {
  const r = await rpc<{ status: string; name?: string; role?: string }>('telegram_link_claim', { p_code: code.toUpperCase(), p_tg_user: from.id, p_chat: msg.chat.id, p_name: displayName(from) })
  if (r.status !== 'ok') {
    await sendMessage(token, msg.chat.id, LINK_REPLY[r.status] ?? LINK_REPLY.invalid_code!)
    return
  }
  await logIntegration('telegram', 'info', `Copiloto en Telegram: ${r.name ?? 'una persona'} vinculó su cuenta (${displayName(from)}).`)
  const first = (r.name ?? '').split(' ')[0] ?? ''
  await sendMessage(token, msg.chat.id, `✅ <b>Listo${first ? `, ${esc(first)}` : ''}.</b> Tu Telegram quedó vinculado a Copiloto como ${r.role === 'admin' ? 'administrador' : 'asesor'}: aquí ves y haces lo mismo que en el panel, ni más ni menos.\n\n${HELP}`)
}

export async function onMessage(token: string, msg: TgMessage): Promise<void> {
  const from = msg.from
  // Solo chats privados con una persona (nada de grupos ni otros bots).
  if (msg.chat.type !== 'private' || !from || from.is_bot || from.id !== msg.chat.id) return
  const text = (msg.text ?? '').trim()
  if (!text) {
    await sendMessage(token, msg.chat.id, 'Por ahora solo entiendo mensajes de texto 🙂')
    return
  }
  const cmd = /^\/([a-z_]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i.exec(text)
  const name = cmd?.[1]?.toLowerCase() ?? null
  const arg = (cmd?.[2] ?? '').trim()

  // Vincular: «/start CÓDIGO» (el enlace del panel) o el código solo.
  if (name === 'start' && arg) {
    await link(token, msg, from, arg)
    return
  }
  const who = await identity(from.id)
  if (who.status === 'unlinked' && CODE.test(text.toUpperCase())) {
    await link(token, msg, from, text)
    return
  }
  if (who.status !== 'ok') {
    await sendMessage(token, msg.chat.id, who.status === 'unlinked' ? HOW_TO_LINK : DENIED[who.status]!)
    return
  }

  if (!name) return ask(token, who, msg.chat.id, text)
  switch (name) {
    case 'start':
    case 'ayuda':
    case 'help':
      await sendMessage(token, msg.chat.id, HELP)
      return
    case 'nuevo':
      await rpc('telegram_forget', { p_user: who.user_id })
      await sendMessage(token, msg.chat.id, '🧹 Listo, empezamos de cero. ¿En qué te ayudo?')
      return
    case 'hoy': {
      const html = await withSession(who, async (s) => morningHtml(await briefingData(s), false))
      await sendMessage(token, msg.chat.id, html)
      return
    }
    case 'desvincular':
      await withSession(who, (s) => userRpc(s.token, 'telegram_unlink', {}))
      await logIntegration('telegram', 'info', `Copiloto en Telegram: ${who.name} desvinculó su cuenta desde Telegram.`)
      await sendMessage(token, msg.chat.id, '👋 Listo: este Telegram ya no está vinculado a tu cuenta y borré nuestra conversación. Para volver, pide un código nuevo en el panel.')
      return
  }
  const prompt = PROMPTS[name]
  if (!prompt) {
    await sendMessage(token, msg.chat.id, `No conozco ese comando.\n\n${HELP}`)
    return
  }
  const q = prompt(arg)
  if (!q) {
    await sendMessage(token, msg.chat.id, '¿De qué producto y para qué fecha? Por ejemplo: «/cupos parasail sábado» o «/cupos parasail 2026-12-20».')
    return
  }
  return ask(token, who, msg.chat.id, q)
}

/* ============================== Botones de confirmar ============================== */

const QUOTE_FAIL: Record<string, string> = {
  not_delivered: 'WhatsApp no lo entregó (puede estar fuera de la ventana de 24 horas)',
}

/** Enviar la cotización desde Telegram (y WhatsApp): los mismos 4 mensajes del panel, aquí en el servidor (sin la pantalla de avance). */
export async function sendQuote(s: Session, quoteId: string): Promise<string> {
  const r = (await (await quoteSend(s, quoteId, {})).json()) as { ok: boolean; confirmed?: boolean; step?: number; reason?: string }
  if (r.ok) return r.confirmed ? '📤 Cotización enviada por WhatsApp (los 4 mensajes, Superchat confirmó la entrega).' : '📤 Cotización enviada por WhatsApp. Superchat aún no confirma la entrega de todos los mensajes: revísala en el panel.'
  return `⚠️ No salió el paso ${r.step ?? '?'} de 4 (${QUOTE_FAIL[r.reason ?? ''] ?? ERRORS[r.reason ?? ''] ?? r.reason ?? 'error'}). Revisa la cotización en el panel.`
}

export async function onCallback(token: string, q: TgCallback): Promise<void> {
  const m = /^(ok|no):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(q.data ?? '')
  const chatId = q.message?.chat.id
  const messageId = q.message?.message_id
  if (!m || !chatId || !messageId || q.message?.chat.type !== 'private') {
    await answerCallback(token, q.id, 'Ese botón ya no sirve.')
    return
  }
  const who = await identity(q.from.id)
  if (who.status !== 'ok') {
    await answerCallback(token, q.id, who.status === 'unlinked' ? 'Tu Telegram no está vinculado.' : 'No tienes acceso a Copiloto.')
    return
  }
  const confirm = m[1] === 'ok'
  const id = m[2]!
  await answerCallback(token, q.id, confirm ? 'Confirmando…' : 'Cancelando…')
  // Sin botones mientras se ejecuta (la base igual la toma una sola vez).
  await clearButtons(token, chatId, messageId)
  const original = esc((q.message?.text ?? '').replace(/\n?Vence en 15 minutos\. Nada se hace hasta que confirmes\.$/, ''))
  const summary = (q.message?.text ?? '').split('\n')[0]!.replace(/^\S+ Para confirmar: /, '').slice(0, 300)
  try {
    const out = await withSession(who, async (s): Promise<{ html: string; memo: string }> => {
      if (!confirm) {
        await cancelAction(s, id)
        return { html: '✖️ <b>Cancelada.</b> No se hizo nada.', memo: `[Acción «${summary}»: cancelada por el asesor]` }
      }
      const { action, outcome } = await confirmAction(s, id)
      if (outcome.handoff?.kind === 'quote_send') {
        await editMessage(token, chatId, messageId, `${original}\n\n📤 <i>Enviando la cotización por WhatsApp (4 mensajes)…</i>`)
        const sent = await sendQuote(s, outcome.handoff.quote_id)
        return { html: sent, memo: `[Acción «${action.summary}»: confirmada; resultado del envío: ${sent}]` }
      }
      const link = outcome.open && env.siteUrl() ? `\n<a href="${esc(`${env.siteUrl()}/admin${outcome.open.href}`)}">${esc(outcome.open.label)} en el panel</a>` : ''
      return { html: `✅ <b>Hecho.</b> ${esc(outcome.message)}${link}`, memo: `[Acción «${action.summary}»: confirmada y hecha (el panel respondió: ${outcome.message})]` }
    })
    await editMessage(token, chatId, messageId, `${original}\n\n${out.html}`)
    await remember(who.user_id, 'assistant', out.memo)
  } catch (e) {
    const code = codeOf(e)
    // Un segundo toque sobre la misma acción: el primero ya dejó su resultado en el mensaje, no se pisa.
    if (code === 'action_used') return
    await editMessage(token, chatId, messageId, `${original}\n\n⚠️ <b>No se hizo:</b> ${esc(errorText(code))}`).catch(() => undefined)
    if (confirm && code !== 'action_expired' && code !== 'not_found') await remember(who.user_id, 'assistant', `[Acción «${summary}»: confirmada pero NO se pudo (${errorText(code)})]`)
  }
}

/* ============================== El aviso de Telegram ============================== */

/** Procesa una actualización una sola vez. Nunca lanza: un error queda en los registros y en Integraciones. */
export async function processUpdate(token: string, update: TgUpdate): Promise<void> {
  try {
    if (!(await rpc<boolean>('telegram_seen', { p_update_id: update.update_id }))) return
    if (update.callback_query) await onCallback(token, update.callback_query)
    else if (update.message) await onMessage(token, update.message)
  } catch (e) {
    const code = codeOf(e)
    console.error('[telegram] no se pudo procesar', code, e instanceof TelegramError ? e.description : e instanceof Error ? e.message : e)
    await logIntegration('telegram', 'error', `Copiloto en Telegram: no se pudo responder un mensaje (${e instanceof TelegramError ? `Telegram ${e.code}: ${e.description}` : code})`, { detail: { update: update.update_id, code } })
    const chat = update.message?.chat.type === 'private' ? update.message.chat.id : null
    if (chat && !(e instanceof TelegramError)) await sendMessage(token, chat, `⚠️ ${esc(errorText(code))}`).catch(() => undefined)
  }
}

const MAX_UPDATE = 100_000

/**
 * POST /api/admin/telegram/webhook · el aviso de Telegram (sin sesión ni CSRF: lo autentica el secreto). Responde enseguida y procesa
 * después (Telegram reintenta si tarda).
 */
export async function telegramWebhook(request: Request): Promise<Response> {
  const token = env.telegramBotToken()
  if (!token) throw new ApiError(404, 'not_found')
  if (!validSecret(request.headers.get('x-telegram-bot-api-secret-token'), token)) throw new ApiError(401, 'unauthorized')
  if (Number(request.headers.get('content-length') ?? 0) > MAX_UPDATE) throw new ApiError(413, 'too_large')
  const text = await request.text()
  if (text.length > MAX_UPDATE) throw new ApiError(413, 'too_large')
  let update: TgUpdate | null = null
  try {
    update = JSON.parse(text) as TgUpdate
  } catch {
    /* algo que no es JSON: se ignora */
  }
  if (update && Number.isSafeInteger(update.update_id)) waitUntil(processUpdate(token, update))
  return json({ ok: true })
}
