import { ApiError, json } from '../http.js'
import { isUuid } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRpc } from './supabase.js'

/**
 * GET /api/admin/customers/:id · la ficha de un cliente del directorio con su historial (reservas, cotizaciones, potenciales y «Sin
 * pagar»). Con la sesión del usuario: la base vuelve a exigir administrador o asesor (customer_detail).
 */
export async function customerDetail(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  return json(await userRpc<unknown>(session.token, 'customer_detail', { p_id: id }))
}

/** GET /api/admin/customer-segments · cuántos clientes hay en cada grupo (los mismos que filtra la lista con ?segment=). */
export async function customerSegments(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  return json({ counts: (await userRpc<Record<string, number> | null>(session.token, 'customer_segment_counts')) ?? {} })
}
