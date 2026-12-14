import { ApiError, json } from '../http.js'
import { isIsoDate, isUuid } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRpc } from './supabase.js'

/**
 * GET /api/admin/today[?user=<id>] · Resumen → Hoy (administrador y asesores): lo que no puede esperar, ordenado por urgencia (crm_today, en
 * la base). El asesor siempre recibe lo suyo más lo que es de todos (potenciales por tomar y «Sin pagar» de la web); el administrador, todo
 * el equipo o, con `user`, lo de una persona.
 */
export async function crmToday(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const user = p.get('user')
  if (user && !isUuid(user)) throw new ApiError(400, 'invalid_data')
  return json(await userRpc<unknown>(session.token, 'crm_today', { p_user: session.me.role === 'admin' && user ? user : null }))
}

/** GET /api/admin/team · el equipo comercial activo ({ id, name, role }): para mostrar el dueño de cada potencial y reasignarlo. */
export async function crmTeam(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  return json({ rows: await userRpc<unknown[]>(session.token, 'crm_team') })
}

/**
 * GET /api/admin/team-month?month=AAAA-MM-DD[&user=<id>] · Resumen → Metas (team_month, en la base): metas, ventas, avance, proyección,
 * puesto y comisión del mes. El asesor recibe solo lo suyo; el administrador, todo el equipo, los ajustes y las ventas de quien elija.
 */
export async function teamMonth(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const month = p.get('month')
  const user = p.get('user')
  if (month && !isIsoDate(month)) throw new ApiError(400, 'invalid_date')
  if (user && !isUuid(user)) throw new ApiError(400, 'invalid_data')
  return json(await userRpc<unknown>(session.token, 'team_month', { p_month: month || null, p_user: session.me.role === 'admin' && user ? user : null }))
}

/**
 * GET /api/admin/referrals · Postventa → Referidos (solo el administrador): ajustes del programa, cifras, los códigos con sus amigos y lo
 * que compraron, y cada amigo referido con el estado de su premio (referrals_board, en la base).
 */
export async function referralsBoard(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  return json(await userRpc<unknown>(session.token, 'referrals_board', {}))
}
