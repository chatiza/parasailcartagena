import { ApiError, json } from '../http.js'
import { todayInColombia } from '../validate.js'
import { isIsoDate } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRest, userRpc } from './supabase.js'

/**
 * Control de disponibilidad (inventario centralizado). Todo se consulta CON el JWT de quien llama: la base decide qué ve cada rol
 *  - administrador y asesores: el tablero de todos los productos, con el TOTAL comprometido por proveedores (nunca el de cada uno);
 *  - usuario de disponibilidad: solo sus productos autorizados, lo suyo y el resto de canales externos en total.
 * Ver supabase/migrations/20261208000000_availability_control.sql.
 */

const PRODUCTS = new Set(['parasail'])
const MAX_RANGE_DAYS = 62

const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Tablero de cupos: `from`/`to` (por defecto hoy y los 6 días siguientes; máximo 62 días) y `experience` opcional. */
export async function availabilityBoard(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin', 'advisor', 'availability', 'driver')
  const today = todayInColombia()
  const from = isIsoDate(p.get('from')) ? p.get('from')! : today
  const to = isIsoDate(p.get('to')) ? p.get('to')! : addDays(from, 6)
  if (to < from || to > addDays(from, MAX_RANGE_DAYS)) throw new ApiError(400, 'invalid_range')
  const exp = p.get('experience')
  // El conductor ve los cupos de sus productos (solo lectura) con su propia función.
  const fn = session.me.role === 'driver' ? 'driver_board' : 'availability_board'
  return json(await userRpc<unknown>(session.token, fn, { p_from: from, p_to: to, p_experience: exp && PRODUCTS.has(exp) ? exp : null }))
}

/**
 * Por salida, cuántos cupos NO se presentaron (reservas de Parasail Cartagena «no asistió» + ventas de aliados «no se presentó»): es lo que la
 * casilla de una salida que ya pasó muestra junto a lo vendido. Solo totales. Si la base aún no tiene la función (falta aplicar el SQL)
 * o quien llama es un conductor, responde vacío: la casilla se ve igual, sin ese dato.
 */
export async function availabilityNoShows(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin', 'advisor', 'availability', 'driver')
  if (session.me.role === 'driver') return json({ rows: [] })
  const today = todayInColombia()
  const from = isIsoDate(p.get('from')) ? p.get('from')! : today
  const to = isIsoDate(p.get('to')) ? p.get('to')! : from
  if (to < from || to > addDays(from, MAX_RANGE_DAYS)) throw new ApiError(400, 'invalid_range')
  try {
    return json({ rows: await userRpc<unknown[]>(session.token, 'availability_no_shows', { p_from: from, p_to: to }) })
  } catch (e) {
    if (e instanceof ApiError && e.code === 'migration_pending') return json({ rows: [] })
    throw e
  }
}

/** Perfil del usuario de disponibilidad: nombre, correo, productos autorizados con sus horarios y su última actualización. */
export async function availabilityProfile(session: Session): Promise<Response> {
  requireRole(session, 'availability')
  return json(await userRpc<unknown>(session.token, 'availability_profile'))
}

/** Capacidad configurada (horarios con su cupo base y excepciones de días próximos). Solo administrador. */
export async function inventoryConfig(session: Session): Promise<Response> {
  // También el admin del operador (la base le entrega solo sus productos y rechaza a los demás niveles).
  requireRole(session, 'admin', 'availability')
  return json(await userRpc<unknown>(session.token, 'admin_inventory_config'))
}

/** Usuarios de disponibilidad con sus productos y la fecha de su última actualización (nunca qué ni cuánto vendieron). */
export async function availabilityUsers(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  return json({ rows: await userRpc<unknown[]>(session.token, 'admin_availability_users') })
}

/** Matriz de avisos de WhatsApp por persona y producto (solo las combinaciones configuradas; sin fila = encendido). */
export async function recipientProducts(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const { data } = await userRest<{ recipient_id: string; experience_id: string; enabled: boolean }[]>(
    session.token,
    'whatsapp_recipient_products?select=recipient_id,experience_id,enabled&order=recipient_id.asc',
  )
  return json({ rows: data })
}

/** Perfil del conductor: nombre, correo, celular, vehículo, placa y productos autorizados con sus horarios. */
export async function driverProfile(session: Session): Promise<Response> {
  requireRole(session, 'driver')
  return json(await userRpc<unknown>(session.token, 'driver_profile'))
}

/** Conductores con sus productos, sus datos y su última actividad en la ruta. Solo administrador. */
export async function driverUsers(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  return json({ rows: await userRpc<unknown[]>(session.token, 'admin_driver_users') })
}
