import { createHash } from 'node:crypto'
import { env } from './env.js'
import { ApiError } from './http.js'
import { countRecentBookings } from './store.js'

/** Tamaño máximo del cuerpo de /api/checkout (una reserva real pesa menos de 1 KB). */
export const MAX_BODY_BYTES = 8_000

/** Límites por ventana. Holgados a propósito: muchos turistas comparten el mismo wifi de hotel. */
export const LIMITS = {
  /** Reservas creadas desde la misma IP. */
  ip: { max: 10, windowMs: 10 * 60_000 },
  /** Reservas sin pagar con el mismo correo o el mismo WhatsApp. */
  contact: { max: 3, windowMs: 60 * 60_000 },
} as const

/** IP del visitante según los encabezados de Vercel. */
export function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return request.headers.get('x-real-ip') ?? forwarded ?? undefined
}

/** Huella anónima: SHA-256 de `value` con sal (no se puede volver al valor). */
export function saltedHash(value: string): string {
  // Sin sal real la huella sería reversible por fuerza bruta: mejor fallar que usar una constante conocida.
  const salt = process.env.RATE_LIMIT_SALT || env.cronSecret() || env.supabaseKey()
  if (!salt) throw new ApiError(503, 'rate_limit_not_configured')
  return createHash('sha256').update(`${salt}:${value}`).digest('hex').slice(0, 32)
}

/** Huella anónima del visitante: SHA-256 de la IP con sal (para limitar abusos). */
export function clientHash(request: Request): string {
  return saltedHash(clientIp(request) ?? 'desconocida')
}

/**
 * Solo se aceptan solicitudes que vengan de la propia web. Un navegador siempre envía `Origin` (o `Sec-Fetch-Site`)
 * en un POST; un script suelto con curl no. No detiene a un bot que falsifique la cabecera, pero corta el abuso trivial
 * y las llamadas desde otros sitios.
 */
export function assertSameOrigin(request: Request): void {
  const site = env.siteUrl()
  if (!site) return // sin dominio configurado no se puede comparar (checkout ya exige SITE_URL)
  const host = new URL(site).host.replace(/^www\./, '')
  const origin = request.headers.get('origin')
  let ok: boolean
  if (origin) {
    try {
      ok = new URL(origin).host.replace(/^www\./, '') === host
    } catch {
      ok = false
    }
  } else {
    ok = request.headers.get('sec-fetch-site') === 'same-origin'
  }
  if (!ok) throw new ApiError(403, 'forbidden_origin')
}

/** Lee el cuerpo con tope de tamaño y lo interpreta como JSON. */
export async function readJsonBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY_BYTES) throw new ApiError(413, 'body_too_large')
  const text = await request.text()
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new ApiError(413, 'body_too_large')
  try {
    return JSON.parse(text)
  } catch {
    throw new ApiError(400, 'invalid_body')
  }
}

/**
 * Límites de uso. Si la base de datos falla al contar, NO se bloquea la reserva (disponibilidad primero):
 * `countRecentBookings` devuelve 0 en ese caso.
 */
export async function assertWithinLimits(hash: string, email: string, phone: string, now = Date.now()): Promise<void> {
  const since = (ms: number) => new Date(now - ms).toISOString()
  const [byIp, byEmail, byPhone] = await Promise.all([
    countRecentBookings({ column: 'client_hash', value: hash }, since(LIMITS.ip.windowMs), LIMITS.ip.max),
    countRecentBookings({ column: 'holder_email', value: email.toLowerCase(), onlyPending: true }, since(LIMITS.contact.windowMs), LIMITS.contact.max),
    countRecentBookings({ column: 'holder_phone', value: phone, onlyPending: true }, since(LIMITS.contact.windowMs), LIMITS.contact.max),
  ])
  if (byIp >= LIMITS.ip.max || byEmail >= LIMITS.contact.max || byPhone >= LIMITS.contact.max) throw new ApiError(429, 'rate_limited')
}
