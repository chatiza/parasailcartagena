import { SLUG } from '../../src/lib/quotes.js'
import { clientIp, saltedHash } from './abuse.js'
import { serviceFetch } from './admin/supabase.js'

/**
 * «La abrió N veces» cuenta solo al cliente: si la cotización se abre desde la misma red desde donde el equipo la creó, la editó o la
 * envió (el computador del asesor), no suma visita. Se guarda la huella de la red (SHA-256 con sal: no se puede volver a la IP) en la tabla
 * quote_team_ips, que solo usa el servidor. Sin la migración (docs/dashboard/aplicar-aperturas-sin-contar-al-equipo.sql) todo sigue
 * como antes: se cuentan todas las aperturas.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * La red de una IP. IPv4: la IP. IPv6: sus primeros 64 bits (la red de la casa u oficina), porque el computador cambia solo la otra mitad
 * cada tanto (direcciones temporales) y se dejaría de reconocer al asesor.
 */
export function networkOf(raw: string): string {
  const ip = raw.trim().toLowerCase().replace(/%.*$/, '')
  if (!ip.includes(':')) return ip
  const v4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip)
  if (v4) return v4[1]!
  const [head = '', tail = ''] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = ip.includes('::') && tail ? tail.split(':') : []
  const all = ip.includes('::') ? [...h, ...Array<string>(Math.max(8 - h.length - t.length, 0)).fill('0'), ...t] : h
  return `${all.slice(0, 4).map((x) => parseInt(x || '0', 16).toString(16)).join(':')}::/64`
}

/** Huella de la red de quien hace la petición, o null si no se puede saber (sin IP o sin sal). */
export function teamNetHash(request: Request): string | null {
  const ip = clientIp(request)
  if (!ip) return null
  try {
    return saltedHash(`red-equipo:${networkOf(ip)}`)
  } catch {
    return null
  }
}

/** Anota la red del equipo en la cotización (al guardarla o enviarla desde el panel). Nunca falla: si algo sale mal, no se anota. */
export async function rememberTeamIp(quoteId: string, request: Request): Promise<void> {
  const hash = teamNetHash(request)
  if (!hash || !UUID.test(quoteId)) return
  try {
    // Si ya estaba anotada, no hace nada. Sin la migración la tabla no existe: no se anota.
    const res = await serviceFetch('/rest/v1/quote_team_ips', {
      method: 'POST',
      headers: { prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ quote_id: quoteId, ip_hash: hash }),
    })
    if (!res.ok && res.status !== 404) console.error('[cotización] no se pudo anotar la red del equipo', res.status)
  } catch (e) {
    console.error('[cotización] no se pudo anotar la red del equipo', e)
  }
}

/** ¿La abre alguien del equipo desde una red desde donde trabajó esta cotización? Ante cualquier duda, no (se cuenta la visita). */
export async function openedByTeam(token: string, request: Request): Promise<boolean> {
  const hash = teamNetHash(request)
  if (!hash) return false
  const filter = SLUG.test(token.toUpperCase()) ? `quotes.slug=eq.${token.toUpperCase()}` : /^[0-9a-f]{64}$/.test(token) ? `quotes.token=eq.${token}` : null
  if (!filter) return false
  try {
    const res = await serviceFetch(`/rest/v1/quote_team_ips?ip_hash=eq.${hash}&select=quote_id,quotes!inner(id)&${filter}&limit=1`)
    if (!res.ok) return false
    return ((await res.json()) as unknown[]).length > 0
  } catch {
    return false
  }
}
