import { resolveChannel, type Channel } from '../../../src/lib/channel.js'
import { json } from '../http.js'
import { parsePeriod } from './period.js'
import { requireRole, type Session } from './session.js'
import { userRest } from './supabase.js'

/** Mismos estados que cuentan como venta en «Anuncios» (ads_sales_base): confirmada, reprogramada o realizada. */
const SALE_STATUSES = ['confirmed', 'rescheduled', 'reschedule_requested', 'completed']
const PAGE = 1000
const MAX_ROWS = 20_000

/** Reserva web vieja, de antes de rastrear el canal y sin UTM ni clic de anuncio: no se sabe de dónde llegó. */
export type ChannelKey = Channel | 'sin_rastreo'

interface Row {
  total_cop: number | null
  discount_cop: number | null
  canal: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  gclid: string | null
  fbclid: string | null
  referrer: string | null
  origen: string | null
  ref: string | null
  landing: string | null
}

/** El canal de una reserva web: el guardado al reservar; en reservas viejas, deducido de sus UTM o clics; sin nada de eso, «sin_rastreo». */
export function channelOf(r: Row): ChannelKey {
  if (r.canal) return r.canal as Channel
  const legacy = { utm_source: r.utm_source ?? undefined, utm_medium: r.utm_medium ?? undefined, utm_campaign: r.utm_campaign ?? undefined, gclid: r.gclid ?? undefined, fbclid: r.fbclid ?? undefined, referrer: r.referrer ?? undefined, origen: r.origen ?? undefined, ref: r.ref ?? undefined }
  return Object.values(legacy).some(Boolean) ? resolveChannel(legacy) : 'sin_rastreo'
}

/** Inicio de un día de Colombia (UTC-5, sin horario de verano) en UTC. */
const bogotaStart = (iso: string): string => new Date(Date.parse(`${iso}T05:00:00Z`)).toISOString()
const nextDay = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

const FIELDS = ['canal', 'utm_source', 'utm_medium', 'utm_campaign', 'gclid', 'fbclid', 'referrer', 'origen', 'ref', 'landing']

/**
 * GET /api/admin/ads-channels?month=… | ?from=…&to=… · las ventas de la web del periodo agrupadas por el canal por el que llegó el cliente
 * (Google búsqueda, ficha de Google, Instagram, recomendado, anuncios…) y por página de entrada. Solo lee; solo el administrador.
 */
export async function adsChannels(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = parsePeriod(p)
  const select = ['total_cop', 'discount_cop', ...FIELDS.map((f) => `${f}:attribution->>${f}`)].join(',')
  const query = `bookings?select=${select}&sale_channel=eq.web&booking_status=in.(${SALE_STATUSES.join(',')})` +
    `&created_at=gte.${encodeURIComponent(bogotaStart(from))}&created_at=lt.${encodeURIComponent(bogotaStart(nextDay(to)))}&order=created_at.desc,id.desc`
  const rows: Row[] = []
  for (let start = 0; start < MAX_ROWS; start += PAGE) {
    const r = await userRest<Row[]>(session.token, query, { range: [start, start + PAGE - 1] })
    const page = r.data ?? []
    rows.push(...page)
    if (page.length < PAGE) break
  }

  const byChannel = new Map<ChannelKey, { sales: number; revenue_cop: number }>()
  const byLanding = new Map<string, { sales: number; revenue_cop: number }>()
  let revenue = 0
  for (const r of rows) {
    const net = (r.total_cop ?? 0) - (r.discount_cop ?? 0)
    revenue += net
    const ch = channelOf(r)
    const c = byChannel.get(ch) ?? { sales: 0, revenue_cop: 0 }
    c.sales += 1
    c.revenue_cop += net
    byChannel.set(ch, c)
    if (ch !== 'sin_rastreo') {
      const page = r.landing || '/'
      const l = byLanding.get(page) ?? { sales: 0, revenue_cop: 0 }
      l.sales += 1
      l.revenue_cop += net
      byLanding.set(page, l)
    }
  }
  const sort = <T extends { revenue_cop: number; sales: number }>(a: T, b: T) => b.revenue_cop - a.revenue_cop || b.sales - a.sales
  return json({
    from,
    to,
    total: { sales: rows.length, revenue_cop: revenue },
    by_channel: [...byChannel].map(([channel, v]) => ({ channel, ...v })).sort(sort),
    by_landing: [...byLanding].map(([landing, v]) => ({ landing, ...v })).sort(sort).slice(0, 15),
    truncated: rows.length >= MAX_ROWS,
  })
}
