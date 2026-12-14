import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '../env.js'

/**
 * WhatsApp Cloud API de Meta (https://developers.facebook.com/docs/whatsapp/cloud-api) para el número EXCLUSIVO de Copiloto (no el de ventas,
 * que sigue en Superchat). La llave (token de usuario del sistema), el id del número y el secreto de la app solo viven en Vercel: no se
 * guardan en la base, no llegan al navegador y NUNCA se escriben en un error ni en los registros (los errores llevan solo el código y el
 * mensaje que devuelve Meta).
 */

const GRAPH = 'https://graph.facebook.com'

export interface WaConfig { token: string; phoneId: string; appSecret: string; appId?: string; wabaId?: string; version: string }

/** La configuración completa, o null si falta algo imprescindible (llave, número o secreto de la app). */
export function waConfig(): WaConfig | null {
  const token = env.crabyWaToken()
  const phoneId = env.crabyWaPhoneId()
  const appSecret = env.crabyWaAppSecret()
  if (!token || !phoneId || !appSecret) return null
  return { token, phoneId, appSecret, appId: env.crabyWaAppId(), wabaId: env.crabyWaWabaId(), version: env.crabyWaGraphVersion() }
}

export class WhatsappError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    readonly description: string,
  ) {
    super(`whatsapp ${status}/${code}: ${description}`)
  }
}

interface GraphError { error?: { message?: string; code?: number; error_subcode?: number; error_data?: { details?: string } } }

/** Una llamada a la API Graph. `auth` es la llave de acceso (va en la cabecera, nunca en la dirección). */
export async function graph<T>(c: Pick<WaConfig, 'version'>, auth: string, path: string, init: { method?: 'GET' | 'POST'; body?: Record<string, unknown> } = {}, timeoutMs = 15_000): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${GRAPH}/${c.version}/${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { authorization: `Bearer ${auth}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    throw new WhatsappError(0, 0, e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network')
  }
  const body = (await res.json().catch(() => null)) as (T & GraphError) | null
  if (!res.ok || body?.error) {
    const err = body?.error
    const detail = err?.error_data?.details ? ` (${err.error_data.details})` : ''
    throw new WhatsappError(res.status, err?.code ?? 0, `${err?.message ?? `http_${res.status}`}${detail}`.slice(0, 240))
  }
  return body as T
}

/* ------------------------------------------ El aviso (webhook) ------------------------------------------ */

/** La firma que Meta pone en cada aviso (cabecera X-Hub-Signature-256: «sha256=<hmac del cuerpo con el secreto de la app>»). */
export function validSignature(header: string | null, rawBody: string, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false
  const a = Buffer.from(header.slice(7), 'hex')
  const b = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest()
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * La «clave de verificación» que Meta manda al registrar el aviso (GET con hub.verify_token). Sale del secreto de la app: no hay otro
 * secreto que guardar. No protege los mensajes (eso lo hace la firma), solo que nadie más registre esta dirección.
 */
export const verifyToken = (appSecret: string): string => createHmac('sha256', appSecret).update('parasail-copiloto-whatsapp-verify').digest('hex').slice(0, 40)

export function validVerifyToken(given: string | null, appSecret: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(verifyToken(appSecret))
  return a.length === b.length && timingSafeEqual(a, b)
}

/* ------------------------------------------ Mandar mensajes ------------------------------------------ */

/** WhatsApp corta el texto en 4.096 caracteres; el de un mensaje con botones, en 1.024; el título de un botón, en 20. */
export const MAX_TEXT = 3_800
export const MAX_BUTTON_BODY = 1_000
const MAX_BUTTON_TITLE = 20

interface Sent { messages?: { id: string }[] }

const send = async (c: WaConfig, payload: Record<string, unknown>): Promise<string | null> =>
  (await graph<Sent>(c, c.token, `${c.phoneId}/messages`, { body: { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload } })).messages?.[0]?.id ?? null

export const sendText = (c: WaConfig, to: string, text: string) => send(c, { to, type: 'text', text: { body: text.slice(0, 4_096), preview_url: false } })

export interface ReplyButton { id: string; title: string }

/** Un mensaje con hasta 3 botones de respuesta (solo dentro de la ventana de 24 horas, que es cuando Copiloto responde). */
export const sendButtons = (c: WaConfig, to: string, text: string, buttons: ReplyButton[]) =>
  send(c, {
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: text.slice(0, 1_024) },
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id.slice(0, 256), title: b.title.slice(0, MAX_BUTTON_TITLE) } })) },
    },
  })

/**
 * Una plantilla aprobada (para escribir fuera de la ventana de 24 horas): variables del cuerpo en orden y, si la plantilla tiene un botón de
 * respuesta rápida, lo que devuelve al tocarlo. Las variables no pueden llevar saltos de línea ni tabulaciones (regla de Meta).
 */
export const sendTemplate = (c: WaConfig, to: string, name: string, lang: string, vars: string[], quickReply?: string) =>
  send(c, {
    to,
    type: 'template',
    template: {
      name,
      language: { code: lang },
      components: [
        { type: 'body', parameters: vars.map((v) => ({ type: 'text', text: oneLine(v).slice(0, 900) || '—' })) },
        ...(quickReply ? [{ type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: quickReply }] }] : []),
      ],
    },
  })

/** Una variable de plantilla: una sola línea, sin tabulaciones ni más de 4 espacios seguidos. */
export const oneLine = (s: string): string => s.replace(/[\t\r\n]+/g, ' · ').replace(/ {2,}/g, ' ').trim()

/** Marca el mensaje como leído y muestra «escribiendo…» (dura hasta 25 s o hasta que Copiloto responda). Nunca lanza. */
export const readAndTyping = (c: WaConfig, messageId: string) =>
  graph(c, c.token, `${c.phoneId}/messages`, { body: { messaging_product: 'whatsapp', status: 'read', message_id: messageId, typing_indicator: { type: 'text' } } }, 5_000)
    .catch(() => undefined)

/* ------------------------------------------ Conectar ------------------------------------------ */

export interface PhoneInfo { id: string; display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string }

export const phoneInfo = (c: WaConfig) => graph<PhoneInfo>(c, c.token, `${c.phoneId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`)

/** Suscribe la app a la cuenta de WhatsApp Business (si no, Meta no manda los mensajes al aviso). */
export const subscribeApp = (c: WaConfig) => graph<{ success?: boolean }>(c, c.token, `${c.wabaId}/subscribed_apps`, { body: {} })

/**
 * Registra la dirección del aviso en la app (solo el campo «messages»). Usa la llave de la APP («id|secreto», en la cabecera); Meta
 * llama enseguida a la dirección con un GET para verificarla.
 */
export const registerWebhook = (c: WaConfig, url: string) =>
  graph<{ success?: boolean }>(c, `${c.appId}|${c.appSecret}`, `${c.appId}/subscriptions`, {
    body: { object: 'whatsapp_business_account', callback_url: url, verify_token: verifyToken(c.appSecret), fields: 'messages' },
  })
