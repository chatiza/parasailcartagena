import { ApiError, json } from '../http.js'
import { isIsoDate } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRpc } from './supabase.js'

/**
 * GET /api/admin/status-board?month=AAAA-MM-01&basis=trip|sale · Ventas → Estatus (administrador y asesores): las tarjetas del mes por etapa
 * (cotizada, preconfirmada, confirmada, reconfirmada, cancelada). Todo sale de status_board (la base), que filtra la cartera: el asesor
 * recibe solo lo suyo.
 */
export async function statusBoard(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const month = p.get('month')
  const basis = p.get('basis') ?? 'trip'
  if (!isIsoDate(month)) throw new ApiError(400, 'invalid_date')
  if (basis !== 'trip' && basis !== 'sale') throw new ApiError(400, 'invalid_data')
  return json(await userRpc<unknown>(session.token, 'status_board', { p_month: month, p_basis: basis }))
}
