import { waitUntil } from '@vercel/functions'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { briefingData, runCraby, type ChatTurn, type CrabyAnswer } from '../craby.js'
import { cancelAction, confirmAction } from '../crabyActions.js'
import { serviceFetch, userRpc } from '../admin/supabase.js'
import { logIntegration } from '../integration-log.js'
import { PROMPTS, buildTurns, errorText, sendQuote } from '../telegram/handler.js'
import { chunks } from '../telegram/format.js'
import { withSession } from '../telegram/session.js'
import { eveningHtml, morningHtml } from '../telegram/summary.js'
import { MAX_TEXT, readAndTyping, sendButtons, sendText, validSignature, validVerifyToken, waConfig, WhatsappError, type ReplyButton, type WaConfig } from './cloud.js'
import { actionWa, cardsWa, htmlToWa, toWa } from './format.js'

/**
 * Copiloto en WhatsApp: otro canal para el MISMO Copiloto (runCraby), por un número EXCLUSIVO del equipo con la API oficial de Meta. Mismas
 * instrucciones, herramientas, permisos, topes y acciones con confirmación que en el panel y en Telegram. Aquí solo está lo propio de
 * WhatsApp: quién escribe (su id de WhatsApp, el celular que Meta verifica), los comandos y palabras clave, los botones de confirmar y la
 * memoria de la conversación por persona.
 *
 * Seguridad:
 *  · El aviso solo se acepta con la firma de Meta (X-Hub-Signature-256, con el secreto de la app) y solo para el número de Copiloto. Cada
 *    mensaje se procesa UNA vez (craby_wa_seen, por su id): los reintentos de Meta no repiten nada.
 *  · Sin vínculo activo no muestra ni un dato: solo que el número es del equipo y cómo vincularse.
 *  · Cada mensaje se responde con la sesión de la persona vinculada (telegram/session.ts): ve y hace exactamente lo que en el panel.
 *  · Un botón «Confirmar» solo sirve una vez, solo para quien preparó la acción y antes de 15 minutos; los permisos se vuelven a revisar
 *    al ejecutar. WhatsApp no deja quitar los botones de un mensaje ya enviado: un segundo toque solo recibe «ya se había procesado».
 */

/* ============================== Lo que manda Meta ============================== */

export interface WaInbound {
  from: string
  id: string
  timestamp?: string
  type: string
  text?: { body?: string }
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } }
  button?: { payload?: string; text?: string }
}
interface WaValue {
  messaging_product?: string
  metadata?: { phone_number_id?: string; display_phone_number?: string }
  contacts?: { wa_id?: string; profile?: { name?: string } }[]
  messages?: WaInbound[]
}
export interface WaWebhook { object?: string; entry?: { id?: string; changes?: { field?: string; value?: WaValue }[] }[] }

interface Who { user_id: string; email: string; name: string; role: string; wa_id: string }
type IdentityResult = ({ status: 'ok' } & Who) | { status: 'unlinked' | 'revoked' | 'not_allowed' | 'off' }

/** Preguntas más largas no (igual que en el panel). */
const MAX_QUESTION = 1_500
/** Mensajes anteriores de la conversación que se le pasan a Copiloto. */
const HISTORY = 12
/** Un mensaje que llega con más de 30 minutos de atraso (Meta reintenta hasta 7 días) no se responde: la respuesta ya no serviría. */
const STALE_S = 30 * 60

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null
    throw new ApiError(res.status === 404 ? 503 : 502, /^[a-z_]+$/.test(body?.message ?? '') ? body!.message! : `craby_wa_${fn}`)
  }
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

const remember = (user: string, role: 'user' | 'assistant', text: string) =>
  rpc('craby_wa_remember', { p_user: user, p_role: role, p_text: text.slice(0, 6000) }).catch((e: unknown) => console.error('[whatsapp] memoria', e instanceof Error ? e.message : e))

const codeOf = (e: unknown): string => (e instanceof ApiError ? e.code : e instanceof WhatsappError ? 'whatsapp_failed' : 'server_error')

/* ============================== Textos ============================== */

const HELP = [
  '🪂 *Soy Copiloto*, el copiloto de Parasail Cartagena. Escríbeme como a un compañero:',
  '«¿hay cupo para 5 en el parasail el sábado?», «¿qué reservas de mañana deben saldo?», «déjame un seguimiento con Ana para el viernes», «¿qué anuncio vendió más esta semana?».',
  'También hago cambios en el panel: «registra la venta de Ana, parasail el sábado, abonó 100 mil por Nequi», «Ana llegó», «pásale la reserva de Luis al domingo», «recuérdame mañana llamar a Eva».',
  '',
  '*Atajos* (escríbelos tal cual)',
  '*hoy* · tu día: reservas y pendientes',
  '*pendientes* · seguimientos, cotizaciones y potenciales',
  '*/reservas* · las de hoy (o «/reservas sábado»)',
  '*mañana* · las de mañana y quién debe saldo',
  '*/cupos* · cupos de un producto (ej.: «/cupos parasail sábado»)',
  '*ventas* · cómo vas este mes',
  '*/reporte Ana* · el reporte de una venta para el grupo',
  '*seguimientos* · atrasados y para hoy',
  '*tareas* · tus tareas pendientes',
  '*anuncios* · cómo van los anuncios (administrador)',
  '*/mes* · el mes frente a la meta (administrador)',
  '*nuevo* · empezar una conversación nueva',
  '*desvincular* · quitar este WhatsApp',
  '',
  'Lo que prepare para hacer te llega con botones: *nada se hace hasta que lo confirmes*.',
].join('\n')

const MENU: ReplyButton[] = [
  { id: 'cmd:hoy', title: '📋 Mi día' },
  { id: 'cmd:pendientes', title: '✅ Pendientes' },
  { id: 'cmd:ventas', title: '📈 Mis ventas' },
]

function howToLink(): string {
  const sales = env.whatsappNumber()
  return [
    '🪂 Hola, soy Copiloto. Este número es *solo para el equipo* de Parasail Cartagena.',
    '',
    'Si eres del equipo: en el panel abre Copiloto → *Telegram y WhatsApp* → *Vincular mi WhatsApp* y mándame el código que te da (vence en 10 minutos).',
    ...(sales ? ['', `Si eres cliente, escríbenos aquí y con gusto te atendemos: https://wa.me/${sales}`] : []),
  ].join('\n')
}

const DENIED: Record<string, string> = {
  revoked: '🔒 Tu acceso a Copiloto por WhatsApp está desactivado. Para volver, pide un código nuevo en el panel; si crees que es un error, habla con el administrador.',
  not_allowed: '🔒 Tu cuenta del panel no puede usar Copiloto (solo administradores y asesores activos).',
  off: '😴 Copiloto en WhatsApp está apagado por ahora. El administrador lo enciende en el panel.',
}

const LINK_REPLY: Record<string, string> = {
  invalid_code: '❌ Ese código no sirve o ya venció. Pide uno nuevo en el panel: Copiloto → Telegram y WhatsApp → Vincular mi WhatsApp.',
  too_many_attempts: '⏳ Demasiados intentos con códigos que no sirven. Espera una hora y pide un código nuevo.',
  not_allowed: DENIED.not_allowed!,
  wa_in_use: '⚠️ Este WhatsApp ya está vinculado a otra persona del equipo. Pídele al administrador que lo desvincule primero.',
}

/** El código para vincular, solo o con «Copiloto» delante (así lo deja escrito el enlace del panel). Sin I, O, 0 ni 1. */
const LINK = /^(?:(?:copiloto|craby)\s+)?([A-HJ-NP-Z2-9]{8})$/i

/** Palabras sueltas que funcionan como comando sin la barra (las que no se confunden con una pregunta). */
const KEYWORDS: Record<string, string> = {
  hoy: 'hoy', 'mi día': 'hoy', 'mi dia': 'hoy', pendientes: 'pendientes', manana: 'manana', mañana: 'manana', ventas: 'ventas', 'mis ventas': 'ventas',
  seguimientos: 'seguimientos', tareas: 'tareas', 'mis tareas': 'tareas', anuncios: 'anuncios', nuevo: 'nuevo', ayuda: 'ayuda', menu: 'ayuda', menú: 'ayuda', hola: 'ayuda', desvincular: 'desvincular',
}

/** «/cupos parasail sábado» → ['cupos', 'parasail sábado']; «Hoy» → ['hoy', '']; una pregunta normal → null. */
export function parseCommand(text: string): [string, string] | null {
  const slash = /^\/([a-zñ_]+)(?:\s+([\s\S]*))?$/i.exec(text)
  if (slash) return [slash[1]!.toLowerCase().replace('ñ', 'n'), (slash[2] ?? '').trim()]
  const word = KEYWORDS[text.toLowerCase().replace(/[.!¡?¿\u{1F980}\u{1FA82}]+/gu, '').replace(/\s+/g, ' ').trim()]
  return word ? [word, ''] : null
}

/* ============================== La conversación ============================== */

async function reply(c: WaConfig, to: string, text: string): Promise<void> {
  for (const part of chunks(text, MAX_TEXT)) await sendText(c, to, part)
}

/** Lo que queda en la memoria de lo que respondió Copiloto (con las acciones que dejó listas, para que sepa qué está pendiente). */
const memo = (a: CrabyAnswer): string =>
  a.reply + (a.actions.length ? `\n\n[Acciones que preparaste, cada una con sus botones para confirmar o cancelar: ${a.actions.map((x) => `«${x.summary}»`).join('; ')}]` : '')

async function ask(c: WaConfig, who: Who, messageId: string, question: string): Promise<void> {
  if (question.length > MAX_QUESTION) {
    await sendText(c, who.wa_id, `Tu mensaje es muy largo (${question.length} caracteres). Resúmelo en menos de ${MAX_QUESTION.toLocaleString('es-CO')}, por favor.`)
    return
  }
  await readAndTyping(c, messageId)
  let answer: CrabyAnswer
  try {
    answer = await withSession(who, async (s) => {
      const history = await rpc<ChatTurn[]>('craby_wa_history', { p_user: who.user_id, p_limit: HISTORY })
      return runCraby(s, buildTurns(history, question), { channel: 'whatsapp' })
    })
  } catch (e) {
    // Si Copiloto no respondió, la pregunta no queda en la memoria (la persona la puede repetir tal cual).
    await sendText(c, who.wa_id, `⚠️ ${errorText(codeOf(e))}`)
    return
  }
  await remember(who.user_id, 'user', question)
  await remember(who.user_id, 'assistant', memo(answer))
  const { text, drafts } = toWa(answer.reply)
  const cards = cardsWa(answer.cards, env.siteUrl())
  await reply(c, who.wa_id, [text, cards].filter(Boolean).join('\n\n'))
  // Cada mensaje para el cliente, solo: se reenvía o se copia con un toque.
  for (const d of drafts) await sendText(c, who.wa_id, d)
  for (const a of answer.actions) {
    await sendButtons(c, who.wa_id, actionWa(a), [{ id: `ok:${a.id}`, title: '✅ Confirmar' }, { id: `no:${a.id}`, title: '✖️ Cancelar' }])
  }
}

/* ============================== Mensajes ============================== */

const identity = (wa: string) => rpc<IdentityResult>('craby_wa_identity', { p_wa: wa })

async function link(c: WaConfig, wa: string, name: string, code: string): Promise<void> {
  const r = await rpc<{ status: string; name?: string; role?: string }>('craby_wa_link_claim', { p_code: code.toUpperCase(), p_wa: wa, p_name: name })
  if (r.status !== 'ok') {
    await sendText(c, wa, LINK_REPLY[r.status] ?? LINK_REPLY.invalid_code!)
    return
  }
  await logIntegration('craby_whatsapp', 'info', `Copiloto en WhatsApp: ${r.name ?? 'una persona'} vinculó su cuenta (+${wa.slice(0, -4)}••••).`)
  const first = (r.name ?? '').split(' ')[0] ?? ''
  await sendText(c, wa, `✅ *Listo${first ? `, ${first}` : ''}.* Tu WhatsApp quedó vinculado a Copiloto como ${r.role === 'admin' ? 'administrador' : 'asesor'}: aquí ves y haces lo mismo que en el panel, ni más ni menos.\n\n${HELP}`)
  await sendButtons(c, wa, '¿Por dónde empezamos?', MENU)
}

/** El texto de un mensaje, o lo que devuelve el botón que tocaron (de Copiloto o de una plantilla). */
function contentOf(m: WaInbound): { text: string; button: string | null } {
  if (m.type === 'text') return { text: (m.text?.body ?? '').trim(), button: null }
  if (m.type === 'interactive') return { text: '', button: m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? null }
  if (m.type === 'button') return { text: '', button: m.button?.payload ?? null }
  return { text: '', button: null }
}

export async function onMessage(c: WaConfig, m: WaInbound, profileName: string): Promise<void> {
  const wa = m.from
  if (!/^[1-9]\d{7,14}$/.test(wa)) return
  const { text, button } = contentOf(m)

  const who = await identity(wa)
  // Sin vínculo, o con el acceso revocado: lo único que sirve es un código nuevo del panel.
  if (who.status === 'unlinked' || who.status === 'revoked') {
    const code = LINK.exec(text)
    if (code) return link(c, wa, profileName, code[1]!)
    await sendText(c, wa, who.status === 'unlinked' ? howToLink() : DENIED.revoked!)
    return
  }
  if (who.status !== 'ok') {
    await sendText(c, wa, DENIED[who.status]!)
    return
  }

  if (button) {
    const act = /^(ok|no):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(button)
    if (act) return onDecision(c, who, act[1] === 'ok', act[2]!)
    const cmd = /^cmd:([a-z]+)$/.exec(button)
    if (cmd) return command(c, who, m.id, cmd[1]!, '')
    await sendText(c, wa, 'Ese botón ya no sirve.')
    return
  }
  if (!text) {
    await sendText(c, wa, 'Por ahora solo entiendo mensajes de texto 🙂')
    return
  }
  const cmd = parseCommand(text)
  if (!cmd) return ask(c, who, m.id, text)
  return command(c, who, m.id, cmd[0], cmd[1])
}

async function command(c: WaConfig, who: Who, messageId: string, name: string, arg: string): Promise<void> {
  switch (name) {
    case 'start':
    case 'ayuda':
    case 'help':
    case 'menu':
      await sendText(c, who.wa_id, HELP)
      await sendButtons(c, who.wa_id, '¿Qué quieres ver?', MENU)
      return
    case 'nuevo':
      await rpc('craby_wa_forget', { p_user: who.user_id })
      await sendText(c, who.wa_id, '🧹 Listo, empezamos de cero. ¿En qué te ayudo?')
      return
    case 'hoy':
    case 'dia': {
      await readAndTyping(c, messageId)
      const html = await withSession(who, async (s) => morningHtml(await briefingData(s), false))
      await sendText(c, who.wa_id, htmlToWa(html).replace('/pendientes', '«pendientes»'))
      return
    }
    case 'cierre': {
      await readAndTyping(c, messageId)
      const html = await withSession(who, async (s) => eveningHtml(s, await briefingData(s)))
      await sendText(c, who.wa_id, htmlToWa(html))
      return
    }
    case 'desvincular':
      await withSession(who, (s) => userRpc(s.token, 'craby_wa_unlink', {}))
      await logIntegration('craby_whatsapp', 'info', `Copiloto en WhatsApp: ${who.name} desvinculó su cuenta desde WhatsApp.`)
      await sendText(c, who.wa_id, '👋 Listo: este WhatsApp ya no está vinculado a tu cuenta y borré nuestra conversación. Para volver, pide un código nuevo en el panel.')
      return
  }
  const prompt = PROMPTS[name]
  if (!prompt) {
    await sendText(c, who.wa_id, `No conozco ese comando.\n\n${HELP}`)
    return
  }
  const q = prompt(arg)
  if (!q) {
    await sendText(c, who.wa_id, '¿De qué producto y para qué fecha? Por ejemplo: «/cupos parasail sábado» o «/cupos parasail 2026-12-20».')
    return
  }
  return ask(c, who, messageId, q)
}

/* ============================== Botones de confirmar ============================== */

async function onDecision(c: WaConfig, who: Who, confirm: boolean, id: string): Promise<void> {
  try {
    const out = await withSession(who, async (s): Promise<{ text: string; memo: string }> => {
      if (!confirm) {
        await cancelAction(s, id)
        return { text: '✖️ *Cancelada.* No se hizo nada.', memo: '[Acción: cancelada por el asesor]' }
      }
      const { action, outcome } = await confirmAction(s, id)
      if (outcome.handoff?.kind === 'quote_send') {
        await sendText(c, who.wa_id, '📤 _Enviando la cotización por WhatsApp (4 mensajes)…_')
        const sent = await sendQuote(s, outcome.handoff.quote_id)
        return { text: sent, memo: `[Acción «${action.summary}»: confirmada; resultado del envío: ${sent}]` }
      }
      const link = outcome.open && env.siteUrl() ? `\n${outcome.open.label} en el panel: ${env.siteUrl()}/admin${outcome.open.href}` : ''
      return { text: `✅ *Hecho:* ${action.summary}.\n${outcome.message}${link}`, memo: `[Acción «${action.summary}»: confirmada y hecha (el panel respondió: ${outcome.message})]` }
    })
    await sendText(c, who.wa_id, out.text)
    await remember(who.user_id, 'assistant', out.memo)
  } catch (e) {
    const code = codeOf(e)
    // Los botones de WhatsApp no se pueden quitar: un segundo toque sobre la misma acción solo recibe este aviso.
    if (code === 'action_used') {
      await sendText(c, who.wa_id, 'Esa acción ya se había procesado: no hice nada más.')
      return
    }
    await sendText(c, who.wa_id, `⚠️ *No se hizo:* ${errorText(code)}`)
    if (confirm && code !== 'action_expired' && code !== 'not_found') await remember(who.user_id, 'assistant', `[Acción confirmada pero NO se pudo (${errorText(code)})]`)
  }
}

/* ============================== El aviso de Meta ============================== */

/** Procesa un mensaje una sola vez. Nunca lanza: un error queda en los registros y en Integraciones. */
export async function processMessage(c: WaConfig, m: WaInbound, profileName: string, now = Date.now()): Promise<void> {
  try {
    if (!m?.id || !m.from) return
    if (!(await rpc<boolean>('craby_wa_seen', { p_message_id: m.id.slice(0, 200) }))) return
    const sentAt = Number(m.timestamp)
    if (Number.isFinite(sentAt) && sentAt > 0 && now / 1000 - sentAt > STALE_S) {
      await logIntegration('craby_whatsapp', 'warning', 'Copiloto en WhatsApp: llegó un mensaje con más de 30 minutos de atraso y no se respondió.', { detail: { sent_at: new Date(sentAt * 1000).toISOString() } })
      return
    }
    await onMessage(c, m, profileName)
  } catch (e) {
    const code = codeOf(e)
    console.error('[whatsapp] no se pudo procesar', code, e instanceof WhatsappError ? e.description : e instanceof Error ? e.message : e)
    await logIntegration('craby_whatsapp', 'error', `Copiloto en WhatsApp: no se pudo responder un mensaje (${e instanceof WhatsappError ? `Meta ${e.status}/${e.code}: ${e.description}` : code})`, { detail: { code } })
    if (!(e instanceof WhatsappError)) await sendText(c, m.from, `⚠️ ${errorText(code)}`).catch(() => undefined)
  }
}

/** Todos los mensajes de un aviso, en orden, solo los del número de Copiloto (una cuenta de Meta puede tener otros números). */
export async function processWebhook(c: WaConfig, body: WaWebhook): Promise<void> {
  if (body.object !== 'whatsapp_business_account') return
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value
      if (change.field !== 'messages' || !v || v.metadata?.phone_number_id !== c.phoneId) continue
      for (const m of v.messages ?? []) {
        const name = (v.contacts ?? []).find((x) => x.wa_id === m.from)?.profile?.name ?? ''
        await processMessage(c, m, name.replace(/\s+/g, ' ').trim().slice(0, 100))
      }
    }
  }
}

const MAX_BODY = 200_000

/**
 * POST /api/admin/whatsapp/webhook · el aviso de Meta (sin sesión ni CSRF: lo autentica la firma). Responde enseguida y procesa después
 * (Meta reintenta si tarda).
 */
export async function whatsappWebhook(request: Request): Promise<Response> {
  const c = waConfig()
  if (!c) throw new ApiError(404, 'not_found')
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw new ApiError(413, 'too_large')
  const raw = await request.text()
  if (raw.length > MAX_BODY) throw new ApiError(413, 'too_large')
  if (!validSignature(request.headers.get('x-hub-signature-256'), raw, c.appSecret)) throw new ApiError(401, 'unauthorized')
  let body: WaWebhook | null = null
  try {
    body = JSON.parse(raw) as WaWebhook
  } catch {
    /* algo que no es JSON: se ignora */
  }
  if (body) waitUntil(processWebhook(c, body))
  return json({ ok: true })
}

/** GET /api/admin/whatsapp/webhook · Meta verifica la dirección al registrarla (devuelve el «challenge» si la clave coincide). */
export function whatsappVerify(params: URLSearchParams): Response {
  const c = waConfig()
  if (!c) throw new ApiError(404, 'not_found')
  const challenge = params.get('hub.challenge') ?? ''
  if (params.get('hub.mode') !== 'subscribe' || !validVerifyToken(params.get('hub.verify_token'), c.appSecret) || !/^[\w-]{1,200}$/.test(challenge)) {
    throw new ApiError(403, 'forbidden')
  }
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
}
