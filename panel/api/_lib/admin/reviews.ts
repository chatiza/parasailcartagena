import { ApiError, json } from '../http.js'
import { panelIdsFor, pickTemplate } from '../templates.js'
import { isIsoDate } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRest, userRpc } from './supabase.js'

/**
 * Resumen → Postventa (solo administrador): el tablero de la encuesta después de la experiencia (reviews_summary) y sus ajustes
 * (review_settings: encendido, enlace de reseñas de Google, hora de envío y desde cuántas estrellas es «baja»).
 */

const bad = (code: string) => new ApiError(400, code)

/** GET /api/admin/reviews?from=…&to=… · el tablero del periodo, los ajustes y si la plantilla de la encuesta está configurada. */
export async function reviewsSummary(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const from = p.get('from')
  const to = p.get('to')
  if (!isIsoDate(from) || !isIsoDate(to)) throw bad('invalid_date')
  const [summary, panel] = await Promise.all([userRpc<Record<string, unknown>>(session.token, 'reviews_summary', { p_from: from, p_to: to }), panelIdsFor(['reviewRequest'])])
  return json({ ...summary, template: !!pickTemplate('reviewRequest', panel) })
}

/** POST /api/admin/review-settings · guarda los ajustes. Encenderla exige la plantilla de la encuesta configurada. */
export async function saveReviewSettings(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const enabled = body.enabled === true
  const google = typeof body.google_url === 'string' ? body.google_url.trim() : ''
  if (google && (!/^https:\/\/\S+$/.test(google) || google.length > 300)) throw bad('invalid_url')
  const sendHour = Number(body.send_hour ?? 11)
  const alertBelow = Number(body.alert_below ?? 4)
  if (!Number.isInteger(sendHour) || sendHour < 8 || sendHour > 19) throw bad('invalid_hour')
  if (!Number.isInteger(alertBelow) || alertBelow < 2 || alertBelow > 5) throw bad('invalid_data')
  if (enabled && !pickTemplate('reviewRequest', await panelIdsFor(['reviewRequest']))) throw bad('template_not_configured')
  const { data } = await userRest<unknown[]>(session.token, 'review_settings?singleton=eq.true', {
    method: 'PATCH',
    body: JSON.stringify({ enabled, google_url: google, send_hour: sendHour, alert_below: alertBelow, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  if (!data.length) throw new ApiError(503, 'migration_pending')
  return json({ ok: true })
}
