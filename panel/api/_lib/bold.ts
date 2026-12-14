import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from './env.js'
import { ApiError } from './http.js'

const LINKS_URL = 'https://integrations.api.bold.co/online/link/v1'

export interface PaymentLinkInput {
  reference: string
  amount: number
  description: string
  callbackUrl: string
}

export interface PaymentLink {
  id: string
  url: string
}

export async function createPaymentLink(input: PaymentLinkInput): Promise<PaymentLink> {
  const apiKey = env.boldApiKey()
  if (!apiKey) throw new ApiError(503, 'payments_not_configured')
  const res = await fetch(LINKS_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `x-api-key ${apiKey}` },
    body: JSON.stringify({
      amount_type: 'CLOSE',
      amount: { currency: 'COP', total_amount: input.amount, tip_amount: 0 },
      reference: input.reference,
      description: input.description.slice(0, 100),
      // Bold espera la expiración en nanosegundos desde la época Unix.
      expiration_date: (BigInt(Date.now() + env.expireAfterMinutes() * 60_000) * 1_000_000n).toString(),
      callback_url: input.callbackUrl,
    }),
    signal: AbortSignal.timeout(10_000),
  })
  const data = (await res.json().catch(() => null)) as { payload?: { payment_link?: string; url?: string }; errors?: unknown } | null
  const id = data?.payload?.payment_link
  const url = data?.payload?.url ?? (id ? `https://checkout.bold.co/payment/${id}` : undefined)
  if (!res.ok || !id || !url) {
    console.error('[bold] no se pudo crear el link', res.status, JSON.stringify(data?.errors ?? data))
    throw new ApiError(502, 'payment_link_failed')
  }
  return { id, url }
}

/** Aviso único para no llenar los logs si el despliegue quedó mal configurado. */
let warnedTestModeInProduction = false

/**
 * Verifica la firma del webhook: HMAC-SHA256 (hex) de base64(cuerpo crudo) con la llave secreta.
 * En modo pruebas Bold firma con cadena vacía; en producción una llave vacía/ausente SIEMPRE se rechaza.
 */
export function verifySignature(rawBody: string, signature: string | null): boolean {
  const test = env.boldMode() === 'test'
  // En producción jamás se acepta la firma de pruebas: con clave vacía cualquiera podría forjar un pago aprobado.
  if (test && process.env.VERCEL_ENV === 'production') {
    if (!warnedTestModeInProduction) {
      warnedTestModeInProduction = true
      console.error('[bold] BOLD_MODE=test en producción: se rechazan todos los webhooks. Configura BOLD_MODE=live y BOLD_SECRET_KEY.')
    }
    return false
  }
  // Vercel no admite variables vacías: en modo pruebas, sin BOLD_SECRET_KEY se firma con cadena vacía (como hace Bold).
  const secret = env.boldSecretKey() ?? (test ? '' : undefined)
  if (secret === undefined || (secret === '' && !test)) return false
  if (!signature) return false
  const expected = createHmac('sha256', secret).update(Buffer.from(rawBody).toString('base64')).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(signature.trim().toLowerCase())
  return a.length === b.length && timingSafeEqual(a, b)
}

export type BoldOutcome = 'approved' | 'rejected' | 'void' | 'ignored'

export interface BoldEvent {
  eventId: string
  type: string
  outcome: BoldOutcome
  reference: string | null
  paymentId: string | null
  amount: number | null
}

/** Extrae lo necesario del evento de Bold sin asumir campos opcionales. */
export function parseBoldEvent(raw: unknown): BoldEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as { id?: unknown; type?: unknown; subject?: unknown; data?: Record<string, unknown> }
  if (typeof e.id !== 'string' || typeof e.type !== 'string') return null
  const data = e.data ?? {}
  const metadata = (data.metadata ?? {}) as { reference?: unknown }
  const amount = (data.amount ?? {}) as { total?: unknown }
  const outcome: BoldOutcome =
    e.type === 'SALE_APPROVED' ? 'approved' : e.type === 'SALE_REJECTED' ? 'rejected' : e.type.startsWith('VOID_') ? 'void' : 'ignored'
  return {
    eventId: e.id,
    type: e.type,
    outcome,
    reference: typeof metadata.reference === 'string' ? metadata.reference : null,
    paymentId: typeof data.payment_id === 'string' ? data.payment_id : typeof e.subject === 'string' ? e.subject : null,
    amount: typeof amount.total === 'number' ? amount.total : null,
  }
}

/** Estado de un link de pago según Bold (`GET /online/link/v1/{LNK_…}`, ver developers.bold.co/pagos-en-linea/api-link-de-pagos). */
export interface BoldLink {
  id: string | null
  /** ACTIVE | PROCESSING | PAID | REJECTED | CANCELLED | EXPIRED, siempre en mayúsculas. */
  status: string
  /** Total del link en pesos (el mismo valor con que se creó). `null` si Bold no lo devuelve como número. */
  total: number | null
  reference: string | null
  transactionId: string | null
  sandbox: boolean | null
}
export type BoldLinkLookup = { ok: true; link: BoldLink } | { ok: false; reason: string }

const LINK_ID = /^LNK_[A-Za-z0-9_-]{4,64}$/

/**
 * Pregunta a Bold por el estado de UN link de pago nuestro (por su código LNK_…). Nunca lista pagos de la cuenta: solo consulta
 * los links que este sistema creó, así los pagos de otros comercios de la misma cuenta ni se ven ni se tocan. Nunca lanza.
 */
export async function getPaymentLink(linkId: string): Promise<BoldLinkLookup> {
  if (!LINK_ID.test(linkId)) return { ok: false, reason: 'invalid_link_id' }
  const apiKey = env.boldApiKey()
  if (!apiKey) return { ok: false, reason: 'not_configured' }
  try {
    const res = await fetch(`${LINKS_URL}/${linkId}`, { headers: { authorization: `x-api-key ${apiKey}` }, signal: AbortSignal.timeout(8_000) })
    if (!res.ok) return { ok: false, reason: `http_${res.status}` }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
    // Bold envuelve algunas respuestas en `payload`; se aceptan las dos formas.
    const body = (data && typeof data.payload === 'object' && data.payload ? data.payload : data) as Record<string, unknown> | null
    if (!body || typeof body.status !== 'string') return { ok: false, reason: 'unexpected_response' }
    return {
      ok: true,
      link: {
        id: typeof body.id === 'string' ? body.id : null,
        status: body.status.toUpperCase(),
        total: typeof body.total === 'number' && Number.isFinite(body.total) ? body.total : null,
        reference: typeof body.reference === 'string' ? body.reference : null,
        transactionId: typeof body.transaction_id === 'string' && body.transaction_id ? body.transaction_id : null,
        sandbox: typeof body.is_sandbox === 'boolean' ? body.is_sandbox : null,
      },
    }
  } catch {
    return { ok: false, reason: 'network' }
  }
}
