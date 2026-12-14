import { ApiError, json } from '../http.js'
import { isIsoDate } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRpc } from './supabase.js'

/**
 * GET /api/admin/crm-funnel?from=AAAA-MM-DD&to=AAAA-MM-DD · Resumen → Embudo (solo administrador): embudo de potenciales, cotizaciones,
 * desempeño por asesor, «Sin pagar» con tiempo de respuesta y venta cruzada automática del periodo (crm_funnel, en la base).
 */
export async function crmFunnel(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const from = p.get('from')
  const to = p.get('to')
  if (!isIsoDate(from) || !isIsoDate(to)) throw new ApiError(400, 'invalid_date')
  return json(await userRpc<unknown>(session.token, 'crm_funnel', { p_from: from, p_to: to }))
}
