import { assertSameOrigin, clientIp } from './_lib/abuse.js'
import { ApiError, handle } from './_lib/http.js'
import { quotePdfName } from '../src/lib/quotes.js'
import { clientUrl, publicView, quoteByToken, quotePayLink, quotePdf, requestQuoteRenewal } from './_lib/quotes.js'
import { confirmAttendance } from './_lib/quote-payments.js'
import { openedByTeam } from './_lib/quoteTeamIp.js'
import { uploadedPublicUrl } from './_lib/admin/product-photos.js'

/**
 * Enlace de la cotización para el cliente. Sin usuario ni contraseña: el enlace ES la llave. Lo que ve el cliente son direcciones de
 * marca (vercel.json): /cot/<código> (la página) y /cot/<código>.pdf (el PDF), y /cotizacion/… de los enlaces de antes; esta función atiende por debajo:
 *   GET  /api/quote?t=<código>              la cotización (cuenta la visita para que el asesor sepa que la abrió; &track=0 no la cuenta,
 *                                            ni la cuenta si se abre desde la red del equipo que la trabajó: api/_lib/quoteTeamIp.ts)
 *   GET  /api/quote?t=<código>&format=pdf   el PDF para descargar
 *   GET  /api/quote?t=<código>&action=go    (/pagar/<código>, el botón «En línea» de WhatsApp) lleva directo al pago de Bold por el valor de
 *                                            la cotización; si ya no se puede pagar (vendida, vencida, todo en la actividad…), a su página.
 *   POST /api/quote?t=<código>&action=pay   link de Bold para pagar lo que confirma la cotización → { url }
 *   POST /api/quote?t=<código>&action=confirm   «Todo en la actividad»: el cliente confirma su asistencia y se bloquean sus cupos → { status }
 *   POST /api/quote?t=<código>&action=renew     vencida: «Pedir que me la renueven» → aviso por WhatsApp a su asesor → { status }
 *   POST /api/quote?t=<código>&action=renew     vencida: «Pedir que me la renueven» → aviso por WhatsApp a su asesor → { status }
 * <código> es el código corto (8 caracteres; los de 10 de antes siguen sirviendo) o el enlace largo de antes (/q/<64 caracteres>), que sigue funcionando.
 * Un enlace inventado o mal formado responde lo mismo: «no existe».
 */

/** Freno por IP (por instancia, en memoria): un cliente abre su cotización unas pocas veces; esto corta a quien la martille. */
const hits = new Map<string, { n: number; until: number }>()
const MAX_HITS = 120
const WINDOW_MS = 10 * 60_000
export function throttle(key: string, now = Date.now(), max = MAX_HITS): void {
  const e = hits.get(key)
  if (e && e.until > now) {
    if (e.n >= max) throw new ApiError(429, 'too_many_requests')
    e.n++
  } else {
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k)
    hits.set(key, { n: 1, until: now + WINDOW_MS })
  }
}

const PRIVATE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' }
const reply = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...PRIVATE } })

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    throttle(clientIp(request) ?? 'desconocida')
    const p = new URL(request.url).searchParams
    // /fotos/<archivo>.jpg (vercel.json): las fotos de producto subidas al Storage de Supabase, servidas con nuestra dirección.
    const photo = p.get('photo')
    if (photo !== null) {
      const url = uploadedPublicUrl(`/fotos/${photo}`)
      if (!url) throw new ApiError(404, 'not_found')
      return new Response(null, { status: 302, headers: { location: url, 'cache-control': 'public, max-age=86400' } })
    }
    const token = p.get('t') ?? ''
    if (p.get('action') === 'go') return goPay(request, token)
    const pdf = p.get('format') === 'pdf'
    // Solo cuenta como visita del cliente la primera carga de la página: no el PDF, ni las recargas mientras se confirma un pago, ni cuando
    // el equipo la abre desde el panel («Ver como cliente»; la página manda track=0 en esos casos), ni cuando se abre desde la red desde
    // donde el equipo la creó, la editó o la envió (el asesor que revisa su propio enlace).
    const track = !pdf && p.get('track') !== '0' && !(await openedByTeam(token, request))
    const q = await quoteByToken(token, track)
    if (!q) throw new ApiError(404, 'link_not_active')
    if (pdf) {
      const bytes = await quotePdf(q, clientUrl(q.slug))
      return new Response(bytes as BodyInit, { status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${quotePdfName(q.code, q.state)}"`, ...PRIVATE } })
    }
    return reply(publicView(q))
  })
}

/**
 * El botón «En línea» de WhatsApp: crea (o reutiliza) el link de Bold y lleva al cliente allá. Cualquier problema → la página de su
 * cotización, que dice qué pasó (nunca una pantalla de error). Los avisos de enlace de WhatsApp también pasan por aquí: reutilizan el link.
 */
async function goPay(request: Request, token: string): Promise<Response> {
  throttle(`pay:${clientIp(request) ?? 'desconocida'}`, Date.now(), 20)
  const page = `/cot/${encodeURIComponent(token.toLowerCase())}`
  const to = await quotePayLink(token).catch(() => page)
  return new Response(null, { status: 302, headers: { location: to, ...PRIVATE } })
}

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request)
    // Pedir un link de pago (llama a Bold) o confirmar la asistencia (crea la venta) es más caro: un tope más bajo.
    throttle(`pay:${clientIp(request) ?? 'desconocida'}`, Date.now(), 20)
    const p = new URL(request.url).searchParams
    if (p.get('action') === 'confirm') return reply(await confirmAttendance(p.get('t') ?? ''))
    if (p.get('action') === 'renew') return reply(await requestQuoteRenewal(p.get('t') ?? ''))
    if (p.get('action') === 'renew') return reply(await requestQuoteRenewal(p.get('t') ?? ''))
    if (p.get('action') !== 'pay') throw new ApiError(404, 'not_found')
    return reply({ url: await quotePayLink(p.get('t') ?? '') })
  })
}
