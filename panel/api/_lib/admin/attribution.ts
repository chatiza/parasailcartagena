import { ApiError, json } from '../http.js'
import { syncLeads } from '../leads-sync.js'
import { syncTitleCodesSafely } from './ad-titles.js'
import { requireRole, type Session } from './session.js'
import { parsePeriod } from './period.js'
import { userRest, userRpc } from './supabase.js'
import { isUuid } from './lists.js'

/**
 * GET /api/admin/ad-attribution?month=AAAA-MM (o ?from=…&to=…) · qué ventas del periodo se enlazan con cada anuncio (por el celular del cliente en
 * Superchat). Un mes se pide como siempre (`ad_attribution`, sin mes el mes en curso); un rango, a `ad_attribution_range`. Solo el administrador.
 */
export async function adAttribution(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  if (p.has('from') || p.has('to')) {
    const { from, to } = parsePeriod(p)
    return json(await userRpc<unknown>(session.token, 'ad_attribution_range', { p_from: from, p_to: to }))
  }
  const month = p.get('month')
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError(400, 'invalid_data')
  return json(await userRpc<unknown>(session.token, 'ad_attribution', { p_month: month ? `${month}-01` : null }))
}

/** GET /api/admin/ads-summary?month=… | ?from=…&to=… · resumen del periodo: ventas, orígenes, experiencias, venta cruzada y días. Solo el administrador. */
export async function adsSummary(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = parsePeriod(p)
  return json(await userRpc<unknown>(session.token, 'ads_summary', { p_from: from, p_to: to }))
}

/** GET /api/admin/ads-sales?month=… | ?from=…&to=… · las 300 ventas más recientes del periodo con su anuncio de origen. Solo el administrador. */
export async function adsSales(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = parsePeriod(p)
  const data = await userRpc<{ rows?: { id: string; phone?: string | null; web_origin?: string | null }[] }>(session.token, 'ads_sales', { p_from: from, p_to: to })
  // El celular de cada venta (de la reserva, con la sesión de quien mira): con él, cada fila abre la conversación del cliente en Superchat.
  // Si no se puede leer, la tabla sale igual, sin ese botón.
  const ids = (data.rows ?? []).map((r) => r.id).filter((id) => isUuid(id))
  const phones = new Map<string, string | null>()
  // De dónde llegó cada venta web: el canal que se guardó al reservar (o, en reservas viejas, su utm_source).
  const origins = new Map<string, string | null>()
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100)
    const r = await userRest<{ id: string; holder_phone: string | null; canal: string | null; utm_source: string | null }[]>(
      session.token, `bookings?id=in.(${chunk.join(',')})&select=id,holder_phone,canal:attribution->>canal,utm_source:attribution->>utm_source`,
    ).catch(() => null)
    for (const b of r?.data ?? []) {
      phones.set(b.id, b.holder_phone)
      origins.set(b.id, b.canal ?? b.utm_source ?? null)
    }
  }
  for (const row of data.rows ?? []) {
    row.phone = phones.get(row.id) ?? null
    row.web_origin = origins.get(row.id) ?? null
  }
  return json(data)
}

/**
 * POST /api/admin/leads-sync/run · «Sincronizar ahora»: una corrida corta de la sincronización de clientes de Superchat (la misma de la tarea
 * programada, con menos tiempo). Solo LEE Superchat (y, para deducir el código por el título del anuncio, los anuncios de Meta). Solo el
 * administrador; si ya hay una corrida en marcha, no hace nada.
 */
export async function runLeadsSync(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  // Primero los títulos de los anuncios de Meta (un extra: si fallan, los clientes se sincronizan igual con los que ya se conocían).
  const titles = await syncTitleCodesSafely()
  return json({ ...(await syncLeads({ budgetMs: 25_000, maxReview: 60 })), titles })
}

/**
 * GET /api/admin/ads-leads?month=… | ?from=…&to=… · los clientes que escribieron en el periodo: por día, origen y etapa del funnel, cuántas ventas
 * vienen de ellos y los más recientes (solo los últimos 4 dígitos del celular). Solo el administrador.
 */
export async function adsLeads(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = parsePeriod(p)
  return json(await userRpc<unknown>(session.token, 'ads_leads', { p_from: from, p_to: to }))
}
