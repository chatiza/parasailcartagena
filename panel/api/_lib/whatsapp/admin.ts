import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { isUuid } from '../admin/lists.js'
import { requireRole, type Session } from '../admin/session.js'
import { serviceFetch, userRpc } from '../admin/supabase.js'
import { logIntegration } from '../integration-log.js'
import { withSession } from '../telegram/session.js'
import { phoneInfo, registerWebhook, subscribeApp, verifyToken, waConfig, WhatsappError } from './cloud.js'

export const waWebhookUrl = (): string | null => {
  const site = env.siteUrl()
  return site ? `${site}/api/admin/whatsapp/webhook` : null
}

/** Qué falta en Vercel (solo los nombres, nunca los valores). */
function missing(): string[] {
  return [
    !env.crabyWaToken() && 'WHATSAPP_CRABY_TOKEN',
    !env.crabyWaPhoneId() && 'WHATSAPP_CRABY_PHONE_ID',
    !env.crabyWaAppSecret() && 'WHATSAPP_CRABY_APP_SECRET',
  ].filter((x): x is string => !!x)
}

/**
 * GET /api/admin/whatsapp · (administrador) ajustes, personas vinculadas, actividad y lo que necesita Meta para avisarle al panel: la
 * dirección del aviso y su clave de verificación (no es secreta: los mensajes los protege la firma con el secreto de la app).
 */
export async function whatsappAdmin(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const summary = await userRpc<Record<string, unknown>>(session.token, 'craby_wa_admin_summary')
  const c = waConfig()
  return json({
    ...summary,
    configured: !!c,
    missing: missing(),
    auto: { app: !!c?.appId, waba: !!c?.wabaId },
    site: !!env.siteUrl(),
    webhook: c ? { url: waWebhookUrl(), verify_token: verifyToken(c.appSecret) } : null,
  })
}

async function emailOf(userId: string): Promise<string | null> {
  const res = await serviceFetch(`/auth/v1/admin/users/${userId}`)
  if (!res.ok) return null
  return ((await res.json().catch(() => null)) as { email?: string } | null)?.email ?? null
}

type Step = 'ok' | 'manual' | 'failed'

/**
 * POST /api/admin/whatsapp/connect · (administrador) conecta el número: revisa la llave y el número con Meta, guarda el número, suscribe la
 * app a la cuenta de WhatsApp Business y registra el aviso (si están los ids de la app y de la cuenta; si no, quedan como paso manual), y
 * comprueba que el servidor puede abrir y cerrar una sesión como el panel. Responde cada paso.
 */
export async function whatsappConnect(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const c = waConfig()
  if (!c) throw new ApiError(503, 'craby_wa_not_configured')
  const url = waWebhookUrl()
  if (!url) throw new ApiError(503, 'craby_wa_site_missing')

  let info
  try {
    info = await phoneInfo(c)
  } catch (e) {
    console.error('[whatsapp] no se pudo revisar el número', e instanceof WhatsappError ? `${e.status}/${e.code} ${e.description}` : e)
    throw new ApiError(502, e instanceof WhatsappError && (e.status === 401 || e.code === 190) ? 'craby_wa_bad_token' : e instanceof WhatsappError && e.status === 400 ? 'craby_wa_bad_phone' : 'whatsapp_failed')
  }
  const digits = (info.display_phone_number ?? '').replace(/\D/g, '')
  if (!/^[1-9]\d{7,14}$/.test(digits)) throw new ApiError(502, 'craby_wa_bad_phone')
  const saved = await serviceFetch('/rest/v1/rpc/craby_wa_set_number', { method: 'POST', body: JSON.stringify({ p_display: info.display_phone_number, p_digits: digits, p_name: info.verified_name ?? null }) })
  if (!saved.ok) throw new ApiError(saved.status === 404 ? 503 : 502, saved.status === 404 ? 'migration_pending' : 'storage_error')

  // La dirección del aviso tiene que responder ella misma (Meta no sigue redirecciones): sin firma, este servidor dice 401.
  const probe = await fetch(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (probe && probe.status >= 300 && probe.status < 400) throw new ApiError(409, 'craby_wa_webhook_redirect')

  const errors: string[] = []
  let subscribed: Step = 'manual'
  if (c.wabaId) {
    try {
      await subscribeApp(c)
      subscribed = 'ok'
    } catch (e) {
      subscribed = 'failed'
      errors.push(`Suscribir la app: ${e instanceof WhatsappError ? e.description : 'sin respuesta'}`)
    }
  }
  let webhook: Step = 'manual'
  if (c.appId) {
    try {
      await registerWebhook(c, url)
      webhook = 'ok'
    } catch (e) {
      webhook = 'failed'
      errors.push(`Registrar el aviso: ${e instanceof WhatsappError ? e.description : 'sin respuesta'}`)
    }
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
      console.error('[whatsapp] prueba de sesión', e instanceof ApiError ? e.code : e instanceof Error ? e.message : e)
    }
  }
  const okAll = sessionOk && subscribed !== 'failed' && webhook !== 'failed'
  await logIntegration('craby_whatsapp', okAll ? 'info' : 'warning', `Copiloto en WhatsApp: número ${info.display_phone_number ?? digits} conectado por ${session.me.full_name}${okAll ? '' : ` (con problemas: ${[...errors, sessionOk ? '' : 'la prueba de sesión NO funcionó'].filter(Boolean).join('; ')})`}.`)
  return json({
    display_phone: info.display_phone_number ?? null,
    verified_name: info.verified_name ?? null,
    quality: info.quality_rating ?? null,
    subscribed,
    webhook,
    errors,
    session_ok: sessionOk,
  })
}

/** GET /api/admin/whatsapp/me · el vínculo de quien pregunta. */
export async function whatsappMe(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  return json({ ...(await userRpc<Record<string, unknown>>(session.token, 'craby_wa_my_status')), configured: !!waConfig() })
}

/**
 * POST /api/admin/whatsapp/code · un código de un solo uso para vincular (vence en 10 minutos) y el enlace wa.me que abre el chat con
 * Copiloto con el código ya escrito.
 */
export async function whatsappCode(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  if (!waConfig()) throw new ApiError(503, 'craby_wa_not_configured')
  const r = await userRpc<{ code: string; expires_at: string; phone_digits: string | null; display_phone: string | null }>(session.token, 'craby_wa_link_code')
  return json({ ...r, link: r.phone_digits ? `https://wa.me/${r.phone_digits}?text=${encodeURIComponent(`Copiloto ${r.code}`)}` : null })
}

/** POST /api/admin/whatsapp/unlink { user_id? } · desvincular: la persona el suyo; el administrador, el de cualquiera. */
export async function whatsappUnlink(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const user = body.user_id === undefined || body.user_id === null ? null : isUuid(body.user_id as string) ? (body.user_id as string) : undefined
  if (user === undefined) throw new ApiError(400, 'invalid_data')
  await userRpc(session.token, 'craby_wa_unlink', { p_user: user })
  return json({ ok: true })
}
