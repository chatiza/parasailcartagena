import { waitUntil } from '@vercel/functions'
import { assertSameOrigin, clientIp, readJsonBody } from './_lib/abuse.js'
import { ApiError, handle } from './_lib/http.js'
import { googleClick, notifyLowReview, reviewByCode, submitReview } from './_lib/reviews.js'

/**
 * La encuesta después de la experiencia (Postventa). Sin usuario: el enlace /opina/<código> ES la llave (vercel.json lo sirve con
 * opina.html); esta función atiende por debajo:
 *   GET  /api/review?c=<código>                  la encuesta (cuenta que la abrió; &track=0 no lo cuenta)
 *   POST /api/review?c=<código>&action=rate      { rating: 1-5, comment? } → { rating, low, google_url, referral } (si es baja, avisa al
 *                                                equipo; si es buena y Referidos está encendido, trae su código para recomendar)
 *   POST /api/review?c=<código>&action=google    cuenta el clic a la reseña de Google → { url }
 * Un código inventado responde lo mismo: «no existe».
 */

/** Freno por IP (por instancia, en memoria): un cliente abre su encuesta unas pocas veces. */
const hits = new Map<string, { n: number; until: number }>()
const WINDOW_MS = 10 * 60_000
export function throttle(key: string, max: number, now = Date.now()): void {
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
    throttle(`r:${clientIp(request) ?? 'desconocida'}`, 120)
    const p = new URL(request.url).searchParams
    const r = await reviewByCode(p.get('c') ?? '', p.get('track') !== '0')
    if (!r) throw new ApiError(404, 'link_not_active')
    return reply(r)
  })
}

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request)
    throttle(`rw:${clientIp(request) ?? 'desconocida'}`, 30)
    const p = new URL(request.url).searchParams
    const code = p.get('c') ?? ''
    const action = p.get('action')
    if (action === 'google') return reply({ url: await googleClick(code) })
    if (action !== 'rate') throw new ApiError(404, 'not_found')
    const body = (await readJsonBody(request)) as { rating?: unknown; comment?: unknown } | null
    if (!body || typeof body !== 'object') throw new ApiError(400, 'invalid_body')
    const r = await submitReview(code, body.rating, body.comment)
    // Calificación baja: el equipo se entera en el momento (una sola vez por encuesta). Un fallo de WhatsApp no afecta al cliente.
    if (r.alert) waitUntil(notifyLowReview(r).catch((e: unknown) => console.error('[postventa] aviso de calificación baja', e)))
    return reply({ rating: r.rating, low: r.low, google_url: r.google_url, referral: r.referral ?? null })
  })
}
