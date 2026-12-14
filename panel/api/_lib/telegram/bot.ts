import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Bot API de Telegram (https://core.telegram.org/bots/api). La llave del bot solo vive en Vercel (TELEGRAM_BOT_TOKEN): no se guarda en la
 * base, no llega al navegador y NUNCA se escribe en un error ni en los registros (los errores llevan solo el código y la descripción que
 * devuelve Telegram).
 */

const API = 'https://api.telegram.org'

export class TelegramError extends Error {
  constructor(
    readonly code: number,
    readonly description: string,
    readonly retryAfter?: number,
  ) {
    super(`telegram ${code}: ${description}`)
  }
}

interface TgResponse<T> { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } }

export async function tg<T>(token: string, method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    // El mensaje de error de fetch podría llevar la dirección (con la llave): solo se dice que no hubo respuesta.
    throw new TelegramError(0, e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network')
  }
  const body = (await res.json().catch(() => null)) as TgResponse<T> | null
  if (!body?.ok) throw new TelegramError(body?.error_code ?? res.status, (body?.description ?? `http_${res.status}`).slice(0, 200), body?.parameters?.retry_after)
  return body.result as T
}

/**
 * El secreto que Telegram manda en cada aviso (cabecera X-Telegram-Bot-Api-Secret-Token). Sale de la llave del bot: no hay otro secreto
 * que guardar, y si se cambia la llave en @BotFather el secreto cambia con ella (hay que volver a «Conectar»).
 */
export const webhookSecret = (token: string): string => createHmac('sha256', token).update('parasail-telegram-webhook').digest('hex')

export function validSecret(header: string | null, token: string): boolean {
  if (!header) return false
  const a = Buffer.from(header)
  const b = Buffer.from(webhookSecret(token))
  return a.length === b.length && timingSafeEqual(a, b)
}

export interface InlineButton { text: string; callback_data?: string; url?: string }
export type Keyboard = InlineButton[][]

export interface BotInfo { id: number; username: string; first_name: string }
export interface WebhookInfo { url: string; pending_update_count: number; last_error_date?: number; last_error_message?: string; allowed_updates?: string[] }
interface SentMessage { message_id: number }

export const getMe = (token: string) => tg<BotInfo>(token, 'getMe')
export const getWebhookInfo = (token: string) => tg<WebhookInfo>(token, 'getWebhookInfo')

export const setWebhook = (token: string, url: string) =>
  tg<boolean>(token, 'setWebhook', {
    url,
    secret_token: webhookSecret(token),
    // Solo mensajes y botones: nada de grupos, canales ni pagos.
    allowed_updates: ['message', 'callback_query'],
    // Lo que se acumuló mientras no había webhook no se procesa (podrían ser códigos vencidos o preguntas viejas).
    drop_pending_updates: true,
    max_connections: 10,
  })

export const setCommands = (token: string, commands: { command: string; description: string }[]) => tg<boolean>(token, 'setMyCommands', { commands })

const stripTags = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

/**
 * Manda un mensaje (HTML de Telegram). Si Telegram no entiende el formato, lo manda como texto plano: el mensaje nunca se pierde por una
 * etiqueta mal cerrada.
 */
export async function sendMessage(token: string, chatId: number, html: string, keyboard?: Keyboard): Promise<number> {
  const base = { chat_id: chatId, link_preview_options: { is_disabled: true }, ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}) }
  try {
    return (await tg<SentMessage>(token, 'sendMessage', { ...base, text: html, parse_mode: 'HTML' })).message_id
  } catch (e) {
    if (!(e instanceof TelegramError) || e.code !== 400 || !/parse|entit|tag/i.test(e.description)) throw e
    return (await tg<SentMessage>(token, 'sendMessage', { ...base, text: stripTags(html) })).message_id
  }
}

export async function editMessage(token: string, chatId: number, messageId: number, html: string, keyboard?: Keyboard): Promise<void> {
  const base = { chat_id: chatId, message_id: messageId, link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: keyboard ?? [] } }
  try {
    await tg(token, 'editMessageText', { ...base, text: html, parse_mode: 'HTML' })
  } catch (e) {
    if (!(e instanceof TelegramError) || e.code !== 400) throw e
    if (/not modified/i.test(e.description)) return
    if (!/parse|entit|tag/i.test(e.description)) throw e
    await tg(token, 'editMessageText', { ...base, text: stripTags(html) })
  }
}

/** Quita los botones de un mensaje (para que nadie toque dos veces mientras se ejecuta). */
export const clearButtons = (token: string, chatId: number, messageId: number) =>
  tg(token, 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => undefined)

export const answerCallback = (token: string, id: string, text?: string) =>
  tg(token, 'answerCallbackQuery', { callback_query_id: id, ...(text ? { text: text.slice(0, 190) } : {}) }).catch(() => undefined)

/** «Escribiendo…» mientras Copiloto piensa (Telegram lo muestra 5 segundos: se repite hasta que termina). */
export function typing(token: string, chatId: number): () => void {
  const ping = () => void tg(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }, 5_000).catch(() => undefined)
  ping()
  const timer = setInterval(ping, 4_500)
  return () => clearInterval(timer)
}
