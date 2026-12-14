import { createHash, timingSafeEqual } from 'node:crypto'
import { env } from './env.js'
import { ApiError } from './http.js'

/**
 * Wompi (Bancolombia). Se cobra con su Web Checkout (https://checkout.wompi.co/p/?…): la dirección lleva la referencia, el monto y la firma
 * de integridad que calcula el servidor, así nadie puede cambiar el valor desde el navegador. No hace falta llamar a la API para crear el
 * cobro. La confirmación llega por el aviso firmado `transaction.updated` (/api/wompi-webhook) y, si no llega, la conciliación consulta las
 * transacciones de NUESTRA referencia con la llave privada.
 * Docs: docs.wompi.co/docs/colombia/widget-checkout-web, /eventos, /ambientes-y-llaves.
 */

const CHECKOUT_URL = 'https://checkout.wompi.co/p/'
const apiBase = (): string => (env.wompiMode() === 'test' ? 'https://sandbox.wompi.co/v1' : 'https://production.wompi.co/v1')

export const wompiConfigured = (): boolean => !!(env.wompiPublicKey() && env.wompiIntegritySecret() && env.wompiEventsSecret())

/**
 * Referencia de un cobro en Wompi: `<referencia nuestra>-w<marca de tiempo>`. Wompi no admite repetir una referencia ya usada, y una
 * cotización puede generar varios links: el sufijo hace única cada sesión de pago sin perder de qué reserva o cotización es.
 */
export const wompiReference = (base: string, now = Date.now()): string => `${base}-w${now.toString(36)}`
/** La referencia nuestra (id de reserva o `cot-<uuid>`) dentro de la de Wompi. */
export const baseReference = (ref: string): string => ref.replace(/-w[0-9a-z]{6,10}$/, '')

/** Firma de integridad: SHA-256 (hex) de referencia + monto en centavos + moneda + fecha de expiración + secreto de integridad. */
export function integritySignature(reference: string, amountInCents: number, expiration: string | null, secret: string): string {
  return createHash('sha256').update(`${reference}${amountInCents}COP${expiration ?? ''}${secret}`).digest('hex')
}

export interface WompiCheckoutInput {
  /** Referencia nuestra (id de reserva o `cot-<uuid>`). */
  reference: string
  amount: number
  redirectUrl: string
  expiresAt: Date
}

/** Arma el link del Web Checkout. `id` es la referencia enviada a Wompi (se guarda para conciliar). */
export function createWompiCheckout(input: WompiCheckoutInput, now = Date.now()): { id: string; url: string } {
  const pub = env.wompiPublicKey()
  const secret = env.wompiIntegritySecret()
  if (!pub || !secret) throw new ApiError(503, 'payments_not_configured')
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new ApiError(400, 'invalid_amount')
  const reference = wompiReference(input.reference, now)
  const cents = input.amount * 100
  const expiration = input.expiresAt.toISOString()
  const params = new URLSearchParams({
    'public-key': pub,
    currency: 'COP',
    'amount-in-cents': String(cents),
    reference,
    'signature:integrity': integritySignature(reference, cents, expiration, secret),
    'redirect-url': input.redirectUrl,
    'expiration-time': expiration,
  })
  return { id: reference, url: `${CHECKOUT_URL}?${params.toString()}` }
}

/* ------------------------------------------------------------------ Aviso (evento) ------------------------------------------------------------------ */

export type WompiOutcome = 'approved' | 'rejected' | 'void' | 'ignored'

export interface WompiTransaction {
  id: string
  status: string
  reference: string | null
  /** Pesos (Wompi informa centavos). null si no vino como número. */
  amount: number | null
  method: string | null
}

export interface WompiEvent {
  eventId: string
  type: string
  outcome: WompiOutcome
  environment: string | null
  transaction: WompiTransaction
}

export const outcomeOf = (status: string): WompiOutcome =>
  status === 'APPROVED' ? 'approved' : status === 'DECLINED' || status === 'ERROR' ? 'rejected' : status === 'VOIDED' ? 'void' : 'ignored'

const valueAt = (data: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), data)

/**
 * Verifica el aviso: SHA-256 de los valores de `signature.properties` (rutas dentro de `data`, en ese orden) + `timestamp` + secreto de
 * Eventos, comparado (sin distinguir mayúsculas) con `signature.checksum` o la cabecera X-Event-Checksum. Sin secreto, nada se acepta.
 */
export function verifyWompiEvent(body: unknown, headerChecksum: string | null): boolean {
  const secret = env.wompiEventsSecret()
  if (!secret || !body || typeof body !== 'object') return false
  const e = body as { data?: unknown; signature?: { properties?: unknown; checksum?: unknown }; timestamp?: unknown }
  const props = e.signature?.properties
  if (!Array.isArray(props) || !props.length || !props.every((p) => typeof p === 'string')) return false
  if (typeof e.timestamp !== 'number' && typeof e.timestamp !== 'string') return false
  const given = (typeof e.signature?.checksum === 'string' ? e.signature.checksum : headerChecksum ?? '').trim().toLowerCase()
  if (!given) return false
  const values = (props as string[]).map((p) => {
    const v = valueAt(e.data, p)
    return v === null || v === undefined ? '' : String(v)
  })
  const expected = createHash('sha256').update(`${values.join('')}${e.timestamp}${secret}`).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

function parseTransaction(t: unknown): WompiTransaction | null {
  if (!t || typeof t !== 'object') return null
  const x = t as Record<string, unknown>
  if (typeof x.id !== 'string' || typeof x.status !== 'string') return null
  const cents = typeof x.amount_in_cents === 'number' && Number.isFinite(x.amount_in_cents) ? x.amount_in_cents : null
  return {
    id: x.id,
    status: x.status.toUpperCase(),
    reference: typeof x.reference === 'string' ? x.reference : null,
    amount: cents === null ? null : Math.round(cents) / 100,
    method: typeof x.payment_method_type === 'string' ? x.payment_method_type : null,
  }
}

/** Extrae lo necesario de un aviso `transaction.updated`. null si no es un aviso válido. */
export function parseWompiEvent(raw: unknown): WompiEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as { event?: unknown; data?: { transaction?: unknown }; environment?: unknown; timestamp?: unknown }
  if (typeof e.event !== 'string') return null
  const transaction = parseTransaction(e.data?.transaction)
  if (!transaction) return null
  return {
    // Wompi no manda un id del evento: la transacción + su estado lo identifican (un reintento del mismo aviso es idéntico).
    eventId: `wompi:${transaction.id}:${transaction.status}`,
    type: `${e.event}:${transaction.status}`,
    outcome: e.event === 'transaction.updated' ? outcomeOf(transaction.status) : 'ignored',
    environment: typeof e.environment === 'string' ? e.environment : null,
    transaction,
  }
}

/* ------------------------------------------------------------------ Conciliación ------------------------------------------------------------------ */

export type WompiLookup = { ok: true; transactions: WompiTransaction[] } | { ok: false; reason: string }

const REF = /^[A-Za-z0-9_-]{8,120}$/

/**
 * Transacciones de UNA referencia nuestra (con la llave privada, desde el servidor). Una referencia puede tener varias: Wompi deja
 * reintentar con otro medio tras un rechazo (una DECLINED y luego una APPROVED). Nunca lista los pagos de la cuenta. Nunca lanza.
 */
export async function transactionsByReference(reference: string): Promise<WompiLookup> {
  if (!REF.test(reference)) return { ok: false, reason: 'invalid_reference' }
  const key = env.wompiPrivateKey()
  if (!key) return { ok: false, reason: 'not_configured' }
  try {
    const res = await fetch(`${apiBase()}/transactions?reference=${encodeURIComponent(reference)}`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return { ok: false, reason: `http_${res.status}` }
    const body = (await res.json().catch(() => null)) as { data?: unknown } | null
    if (!body || !Array.isArray(body.data)) return { ok: false, reason: 'unexpected_response' }
    return { ok: true, transactions: body.data.map(parseTransaction).filter((t): t is WompiTransaction => !!t && t.reference === reference) }
  } catch {
    return { ok: false, reason: 'network' }
  }
}
