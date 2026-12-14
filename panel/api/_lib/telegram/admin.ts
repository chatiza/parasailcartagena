import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { isUuid } from '../admin/lists.js'
import { requireRole, type Session } from '../admin/session.js'
import { serviceFetch, userRpc } from '../admin/supabase.js'
import { logIntegration } from '../integration-log.js'
import { getMe, getWebhookInfo, setCommands, setWebhook, TelegramError } from './bot.js'
import { withSession } from './session.js'

/** Lo que Telegram muestra en el menú «/» del bot. */
const COMMANDS = [
  { command: 'hoy', description: 'Tu día: reservas y pendientes' },
  { command: 'pendientes', description: 'Seguimientos, cotizaciones y potenciales' },
  { command: 'reservas', description: 'Reservas de hoy (o de otro día)' },
  { command: 'manana', description: 'Reservas de mañana y saldos' },
  { command: 'cupos', description: 'Cupos de un producto y fecha' },
  { command: 'ventas', description: 'Cómo vas este mes' },
  { command: 'reporte', description: 'Reporte de una venta para el grupo' },
  { command: 'seguimientos', description: 'Atrasados y para hoy' },
  { command: 'tareas', description: 'Tus tareas pendientes' },
  { command: 'anuncios', description: 'Cómo van los anuncios (administrador)' },
  { command: 'mes', description: 'El mes frente a la meta (administrador)' },
  { command: 'nuevo', description: 'Empezar una conversación nueva' },
  { command: 'ayuda', description: 'Qué puedo hacer' },
  { command: 'desvincular', description: 'Quitar este Telegram' },
]

export const webhookUrl = (): string | null => {
  const site = env.siteUrl()
  return site ? `${site}/api/admin/telegram/webhook` : null
}

/** GET /api/admin/telegram · (administrador) ajustes, personas vinculadas, actividad y el estado del bot (sin la llave, nunca). */
export async function telegramAdmin(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const summary = await userRpc<Record<string, unknown>>(session.token, 'telegram_admin_summary')
  const token = env.telegramBotToken()
  let webhook: Record<string, unknown> | null = null
  if (token) {
    try {
      const info = await getWebhookInfo(token)
      webhook = {
        connected: !!info.url && info.url === webhookUrl(),
        pending: info.pending_update_count,
        last_error: info.last_error_message ?? null,
        last_error_at: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
      }
    } catch (e) {
      webhook = { connected: false, error: e instanceof TelegramError && e.code === 401 ? 'telegram_bad_token' : 'telegram_failed' }
    }
  }
  return json({ ...summary, configured: !!token, site: !!env.siteUrl(), webhook })
}

async function emailOf(userId: string): Promise<string | null> {
  const res = await serviceFetch(`/auth/v1/admin/users/${userId}`)
  if (!res.ok) return null
  return ((await res.json().catch(() => null)) as { email?: string } | null)?.email ?? null
}

/**
 * POST /api/admin/telegram/connect · (administrador) conecta el bot: revisa la llave, guarda su @, registra el aviso con su secreto y los
 * comandos, comprueba que la dirección del aviso no redirige y que el servidor puede abrir y cerrar una sesión como el panel (lo mismo que
 * hará con cada mensaje). Responde cada paso.
 */
export async function telegramConnect(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const token = env.telegramBotToken()
  if (!token) throw new ApiError(503, 'telegram_not_configured')
  const url = webhookUrl()
  if (!url) throw new ApiError(503, 'telegram_site_missing')
  let username: string
  try {
    username = (await getMe(token)).username
  } catch (e) {
    throw new ApiError(502, e instanceof TelegramError && (e.code === 401 || e.code === 404) ? 'telegram_bad_token' : 'telegram_failed')
  }
  const saved = await serviceFetch('/rest/v1/rpc/telegram_set_bot', { method: 'POST', body: JSON.stringify({ p_username: username }) })
  if (!saved.ok) throw new ApiError(saved.status === 404 ? 503 : 502, saved.status === 404 ? 'migration_pending' : 'storage_error')

  // La dirección del aviso tiene que responder ella misma (Telegram no sigue redirecciones): sin el secreto, este servidor dice 401.
  const probe = await fetch(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (probe && probe.status >= 300 && probe.status < 400) throw new ApiError(409, 'telegram_webhook_redirect')

  try {
    await setWebhook(token, url)
    await setCommands(token, COMMANDS).catch(() => undefined)
  } catch (e) {
    console.error('[telegram] no se pudo registrar el aviso', e instanceof TelegramError ? `${e.code} ${e.description}` : e)
    throw new ApiError(502, 'telegram_failed')
  }

  let sessionOk = false
  const email = await emailOf(session.me.id)
  if (email) {
    try {
      await withSession({ user_id: session.me.id, email }, async (s) => {
        if (s.me.id !== session.me.id) throw new Error('otra persona')
      })
      sessionOk = true
    } catch (e) {
      console.error('[telegram] prueba de sesión', e instanceof ApiError ? e.code : e instanceof Error ? e.message : e)
    }
  }
  await logIntegration('telegram', sessionOk ? 'info' : 'warning', `Copiloto en Telegram: bot @${username} conectado por ${session.me.full_name}${sessionOk ? '' : ' (la prueba de sesión NO funcionó)'}.`)
  return json({ bot_username: username, webhook: true, probe: probe?.status ?? null, session_ok: sessionOk })
}

/** GET /api/admin/telegram/me · el vínculo de quien pregunta. */
export async function telegramMe(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  return json({ ...(await userRpc<Record<string, unknown>>(session.token, 'telegram_my_status')), configured: !!env.telegramBotToken() })
}

/** POST /api/admin/telegram/code · un código de un solo uso para vincular (vence en 10 minutos) y el enlace que lo manda al bot. */
export async function telegramCode(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  if (!env.telegramBotToken()) throw new ApiError(503, 'telegram_not_configured')
  const r = await userRpc<{ code: string; expires_at: string; bot_username: string | null }>(session.token, 'telegram_link_code')
  return json({ ...r, link: r.bot_username ? `https://t.me/${r.bot_username}?start=${r.code}` : null })
}

/** POST /api/admin/telegram/unlink { user_id? } · desvincular: la persona el suyo; el administrador, el de cualquiera. */
export async function telegramUnlink(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const user = body.user_id === undefined || body.user_id === null ? null : isUuid(body.user_id as string) ? (body.user_id as string) : undefined
  if (user === undefined) throw new ApiError(400, 'invalid_data')
  await userRpc(session.token, 'telegram_unlink', { p_user: user })
  return json({ ok: true })
}
