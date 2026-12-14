import { waitUntil } from '@vercel/functions'
import { payPlanOf, type PayPlan } from '../../src/lib/payPlans.js'
import { quotePath, SLUG, type PublicQuote } from '../../src/lib/quotes.js'
import { serviceFetch } from './admin/supabase.js'
import type { BoldEvent } from './bold.js'
import { env } from './env.js'
import { activeProvider, createCheckoutLink, PROVIDER_LABEL, providerConfigured, type PayProvider } from './gateway.js'
import { ApiError } from './http.js'
import { logIntegration } from './integration-log.js'
import { renderQuotePdf } from './quote-pdf.js'
import { uploadedPublicUrl } from './admin/product-photos.js'
import { runRenewAlerts } from './crmAlerts.js'
import { hourInColombia } from './validate.js'

/**
 * Cotizaciones del lado del servidor: lo que ve el cliente en su enlace (/q/<enlace>), el link de pago de Bold y el aviso de Bold
 * que convierte la cotización en venta. Todo con la llave de servicio (el cliente no tiene sesión): las funciones de la base que se
 * usan aquí (quote_by_token, quote_paid_online) solo las puede llamar el servidor.
 */

/** Referencia en Bold de una cotización: `cot-<uuid>`. Las reservas usan su uuid a secas; así el webhook distingue una de otra. */
export const QUOTE_REF = /^cot-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
export const quoteRef = (id: string): string => `cot-${id}`

/** La cotización para el cliente + lo que el servidor necesita del link de pago (nunca se manda al navegador). */
export interface QuoteForClient extends PublicQuote {
  id: string
  bold_link_id: string | null
  bold_link_url: string | null
  bold_link_amount: number | null
  bold_link_at: string | null
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  if (res.status === 404) throw new ApiError(503, 'migration_pending')
  if (!res.ok) throw new ApiError(502, 'storage_error')
  return (await res.json()) as T
}

/** La cotización de un enlace (código corto o enlace largo de antes), o null si no existe. `track`: cuenta la visita (el cliente la abrió). */
export async function quoteByToken(token: string, track: boolean): Promise<QuoteForClient | null> {
  if (!SLUG.test(token.toUpperCase()) && !/^[0-9a-f]{64}$/.test(token)) return null
  const q = await rpc<QuoteForClient | null>('quote_by_token', { p_token: token, p_track: track })
  if (!q) return null
  const [pay_plan, renew_requested] = await Promise.all([payPlanFor(q.id), q.state === 'expired' ? renewRequestedFor(q.id) : false])
  return { ...q, pay_plan, ...(renew_requested ? { renew_requested } : {}) }
}

/**
 * Vencida: ¿el cliente ya pidió renovarla en las últimas 24 h? (entonces su página dice que el asesor ya tiene el aviso, en vez del botón).
 * Aparte de quote_by_token para no reescribir esa función; sin la migración (20270307000000) o si la base no responde: no.
 */
export async function renewRequestedFor(id: string, now = Date.now()): Promise<boolean> {
  try {
    const res = await serviceFetch(`/rest/v1/quotes?id=eq.${encodeURIComponent(id)}&select=renew_requested_at`)
    if (!res.ok) return false
    const at = ((await res.json()) as { renew_requested_at?: string | null }[])[0]?.renew_requested_at
    return !!at && now - Date.parse(at) < 24 * 3600_000
  } catch {
    return false
  }
}

/**
 * «Pedir que me la renueven»: el cliente lo toca en su enlace vencido. Queda en la cotización (la ficha y la lista del asesor lo muestran) y el
 * asesor recibe el aviso por WhatsApp: enseguida si es de día; si no, a las 7 a. m. (la tarea de cada 5 minutos). Un aviso por día.
 */
export async function requestQuoteRenewal(token: string): Promise<{ status: 'requested' | 'already_requested' }> {
  const q = await quoteByToken(token, false)
  if (!q) throw new ApiError(404, 'link_not_active')
  const status = await rpc<string>('request_quote_renewal', { p_id: q.id })
  if (status === 'not_found') throw new ApiError(404, 'link_not_active')
  if (status === 'not_expired') throw new ApiError(409, 'not_expired')
  if (status === 'quote_closed') throw new ApiError(409, 'quote_closed')
  if (status !== 'requested' && status !== 'already_requested') throw new ApiError(502, 'storage_error')
  if (status === 'requested') {
    waitUntil(logIntegration('quote', 'info', `El cliente pidió renovar la cotización ${q.code} (vencida): aviso a su asesor`, { detail: { quoteId: q.id } }))
    waitUntil(runRenewAlerts(hourInColombia()).then((r) => Promise.all(r.sends)).catch((e: unknown) => console.error('[cotización] aviso de renovación', e)))
  }
  return { status }
}

/**
 * La forma de pago de una cotización (quotes.pay_plan). Aparte de quote_by_token para no reescribir esa función: si la base no responde o la
 * migración de formas de pago no está, es «Abono», como siempre.
 */
export async function payPlanFor(id: string): Promise<PayPlan> {
  try {
    const res = await serviceFetch(`/rest/v1/quotes?id=eq.${encodeURIComponent(id)}&select=pay_plan`)
    if (!res.ok) return 'deposit'
    return payPlanOf(((await res.json()) as { pay_plan?: string }[])[0]?.pay_plan)
  } catch {
    return 'deposit'
  }
}

/** Lo que se le manda al navegador: sin el id interno ni los datos del link de Bold. */
export function publicView(q: QuoteForClient): PublicQuote & { can_pay: boolean; can_confirm: boolean } {
  const plan = payPlanOf(q.pay_plan)
  const view: PublicQuote = {
    slug: q.slug, code: q.code, created_at: q.created_at, valid_until: q.valid_until, state: q.state, first_name: q.first_name, last_name: q.last_name, hotel: q.hotel,
    message: q.message, total_cop: q.total_cop, deposit_cop: q.deposit_cop, paid_cop: q.paid_cop, balance_cop: q.balance_cop, seller: q.seller, items: q.items,
    pay_plan: plan,
    ...(q.renew_requested ? { renew_requested: true } : {}),
  }
  // «Todo en la actividad»: no hay nada que pagar en línea; el cliente confirma su asistencia.
  const open = q.state === 'open'
  return { ...view, can_pay: open && plan !== 'onsite' && q.deposit_cop > 0 && (providerConfigured('bold') || providerConfigured('wompi')) && !!env.siteUrl(), can_confirm: open && plan === 'onsite' }
}

/** Enlace de marca del cliente: https://<dominio>/cot/<código>. */
export const clientUrl = (slug: string): string | null => {
  const site = env.siteUrl()
  return site ? `${site}${quotePath(slug)}` : null
}

/**
 * Link de Bold para pagar lo que confirma la cotización (deposit_cop). Se reutiliza el anterior mientras siga vigente y sea por el mismo
 * valor; si no, se crea uno nuevo y se guarda en la cotización.
 */
export async function quotePayLink(token: string): Promise<string> {
  const q = await quoteByToken(token, false)
  if (!q) throw new ApiError(404, 'link_not_active')
  if (q.state === 'expired') throw new ApiError(409, 'quote_expired')
  if (q.state !== 'open') throw new ApiError(409, 'quote_closed')
  // «Todo en la actividad» no se paga en línea: se confirma la asistencia.
  if (q.pay_plan === 'onsite' || q.deposit_cop <= 0) throw new ApiError(409, 'nothing_to_pay')
  const site = env.siteUrl()
  // La pasarela activa (Bold o Wompi). El link anterior se reutiliza solo si es de esa misma pasarela, sigue vigente y es por el mismo valor.
  const provider = await activeProvider()
  if (!site || !providerConfigured(provider)) throw new ApiError(503, 'payments_not_configured')
  const fresh = q.bold_link_at ? Date.now() - Date.parse(q.bold_link_at) < (env.expireAfterMinutes() - 3) * 60_000 : false
  if (q.bold_link_url && q.bold_link_amount === q.deposit_cop && fresh && linkProvider(q.bold_link_url) === provider) return q.bold_link_url
  const partial = q.deposit_cop < q.total_cop
  const link = await createCheckoutLink(provider, {
    reference: quoteRef(q.id),
    amount: q.deposit_cop,
    description: `Parasail Cartagena · ${partial ? 'abono de la ' : ''}cotización ${q.code}`,
    callbackUrl: `${site}${quotePath(q.slug)}?pago=1`,
  })
  const patch = { bold_link_id: link.id, bold_link_url: link.url, bold_link_amount: q.deposit_cop, bold_link_at: new Date().toISOString() }
  // pay_provider solo con Wompi: así, con Bold, no depende de la columna nueva (migración 20270225000000).
  const res = await serviceFetch(`/rest/v1/quotes?id=eq.${q.id}&status=eq.open`, {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify(provider === 'wompi' ? { ...patch, pay_provider: 'wompi' } : { ...patch, ...(await hasQuoteProviderColumn() ? { pay_provider: 'bold' } : {}) }),
  })
  if (!res.ok) throw new ApiError(502, 'storage_error')
  return link.url
}

/** De qué pasarela es un link guardado (por su dirección). */
export const linkProvider = (url: string): PayProvider => (/^https:\/\/checkout\.wompi\.co\//.test(url) ? 'wompi' : 'bold')

/** ¿Ya existe quotes.pay_provider? (migración aplicada). Se mira una vez por instancia. */
let quoteProviderColumn: boolean | null = null
async function hasQuoteProviderColumn(): Promise<boolean> {
  if (quoteProviderColumn !== null) return quoteProviderColumn
  try {
    const res = await serviceFetch('/rest/v1/quotes?select=pay_provider&limit=0')
    quoteProviderColumn = res.ok
  } catch {
    return false
  }
  return quoteProviderColumn
}

interface QuoteRow {
  id: string
  number: number
  status: string
  deposit_cop: number
  bold_link_amount: number | null
  online_paid_cop: number | null
}

export interface QuotePaidResult {
  status: 'sold' | 'already_sold' | 'duplicate' | 'paid_not_converted' | 'paid_after_sale' | 'extra_payment' | 'not_found' | 'invalid_amount' | 'ignored'
  /** Reservas que se acaban de crear (cotización recién vendida): reciben la confirmación como una venta manual. */
  bookingIds: string[]
  /** Reservas a las que se les agregó un pago «por verificar» (llegó con la cotización ya vendida): solo se actualiza su fila en la hoja. */
  touchedIds?: string[]
  error?: string
}

/** Reservas que creó una cotización vendida (una por producto). */
export async function quoteBookingIds(id: string): Promise<string[]> {
  const res = await serviceFetch(`/rest/v1/quote_items?quote_id=eq.${id}&booking_id=not.is.null&select=booking_id&order=position.asc`)
  if (!res.ok) return []
  return ((await res.json()) as { booking_id: string }[]).map((r) => r.booking_id)
}

export const quoteCodeOf = (n: number): string => `COT-${String(n).padStart(4, '0')}`
const cop = (n: number): string => `$${n.toLocaleString('es-CO')}`

/** Por qué un pago en línea no se convirtió solo en venta, en palabras del equipo. */
export function convertErrorText(error: string | null | undefined): string {
  if (!error) return 'error desconocido'
  if (error === 'sold_out') return 'ya no había cupo'
  if (error === 'quote_cancelled') return 'la cotización estaba anulada'
  if (error === 'amount_mismatch') return 'pagó un valor distinto al del link vigente'
  if (error === 'quote_item_date_required') return 'hay productos sin fecha'
  if (error === 'period_closed') return 'el mes está cerrado'
  return error
}

/**
 * Registra un pago en línea APROBADO de una cotización (lo llaman el aviso de Bold y la conciliación) y responde qué pasó. La base hace todo
 * en una transacción y es idempotente (el mismo pago visto dos veces no cuenta doble). Regla: ningún pago se pierde en silencio; lo que no se
 * convierte solo queda a la vista del equipo (en la cotización o en «Pagos por verificar») y en Auditoría → Errores de integración.
 */
export async function applyQuotePayment(input: { quoteId: string; number: number; amount: number; expected: number; convert: boolean; paymentId: string; via: string; provider?: PayProvider; detail?: Record<string, unknown> }): Promise<QuotePaidResult> {
  const code = quoteCodeOf(input.number)
  const gw = input.provider ?? 'bold'
  const Gw = PROVIDER_LABEL[gw]
  const out = await rpc<{ status: QuotePaidResult['status']; error?: string }>('quote_paid_online', { p_id: input.quoteId, p_amount: input.amount, p_payment_id: input.paymentId, p_convert: input.convert })
  const detail = { quoteId: input.quoteId, paymentId: input.paymentId, amount: input.amount, expected: input.expected, status: out.status, error: out.error, ...input.detail }
  const log = (level: 'info' | 'error', message: string) => waitUntil(logIntegration(gw, level, message, { detail }))
  switch (out.status) {
    case 'sold':
      log('info', `Pago en línea de la cotización ${code} (${input.via}): convertida en venta`)
      return { status: 'sold', bookingIds: await quoteBookingIds(input.quoteId) }
    case 'paid_not_converted': {
      const why = out.error === 'amount_mismatch' ? `pagó ${cop(input.amount)} y el link vigente era por ${cop(input.expected)}` : convertErrorText(out.error)
      log('error', `El cliente pagó en línea la cotización ${code} pero no se pudo convertir en venta (${why}). El pago quedó guardado: conviértela a mano en Cotizaciones → «Pagó en línea».`)
      return { status: out.status, bookingIds: [], error: out.error }
    }
    case 'paid_after_sale': {
      const touchedIds = out.error ? [] : await quoteBookingIds(input.quoteId)
      log('error', out.error
        ? `${Gw} aprobó un pago de ${cop(input.amount)} de la cotización ${code}, que ya es venta pero no tiene reservas: revísalo a mano en ${Gw}.`
        : `${Gw} aprobó un pago de ${cop(input.amount)} de la cotización ${code} cuando ya era venta: quedó «por verificar» en sus reservas (Pagos). Revisa si es un abono (apruébalo) o un pago doble (recházalo y reembólsalo en ${Gw}).`)
      return { status: out.status, bookingIds: [], touchedIds, error: out.error }
    }
    case 'extra_payment':
      log('error', `Llegó un SEGUNDO pago en línea de ${cop(input.amount)} para la cotización ${code}, que ya tenía uno sin convertir: no se sumó. Revísalo a mano en ${Gw} (posible pago doble).`)
      return { status: out.status, bookingIds: [] }
    case 'not_found':
      log('error', `${Gw} aprobó un pago de ${cop(input.amount)} para una cotización que ya no existe (¿se eliminó?): revísalo a mano en ${Gw}.`)
      return { status: out.status, bookingIds: [] }
    default:
      return { status: out.status, bookingIds: [] }
  }
}

/**
 * Aviso de Bold para una cotización (referencia `cot-<uuid>`). Con un pago APROBADO registra el pago y convierte la cotización en venta; si
 * el valor no es el del link vigente (el asesor cambió el abono y el cliente pagó el link viejo), guarda el pago sin convertirla y el asesor
 * decide. Rechazos y anulaciones solo se registran: la cotización sigue abierta y el cliente puede volver a intentarlo.
 */
export async function handleQuoteBoldEvent(event: Pick<BoldEvent, 'eventId' | 'type' | 'outcome' | 'reference' | 'paymentId' | 'amount'>, quoteId: string, provider: PayProvider = 'bold'): Promise<QuotePaidResult> {
  const Gw = PROVIDER_LABEL[provider]
  const res = await serviceFetch(`/rest/v1/quotes?id=eq.${quoteId}&select=id,number,status,deposit_cop,bold_link_amount,online_paid_cop`)
  if (!res.ok) throw new ApiError(502, 'storage_error') // 5xx: Bold reintenta
  const q = ((await res.json()) as QuoteRow[])[0]
  if (!q) {
    const paid = event.outcome === 'approved'
    waitUntil(logIntegration(provider, paid ? 'error' : 'warning', paid
      ? `${Gw} aprobó un pago${event.amount ? ` de ${cop(event.amount)}` : ''} para una cotización que ya no existe (¿se eliminó?): revísalo a mano en ${Gw}.`
      : `Aviso de ${Gw} (${event.type}) para una cotización que no existe`, { detail: { eventId: event.eventId, reference: event.reference, paymentId: event.paymentId } }))
    return { status: 'not_found', bookingIds: [] }
  }
  if (event.outcome !== 'approved') {
    waitUntil(logIntegration(provider, event.outcome === 'void' ? 'warning' : 'info', `Aviso de ${Gw} ${event.type} de la cotización ${quoteCodeOf(q.number)}`, { detail: { eventId: event.eventId, quoteId } }))
    return { status: 'ignored', bookingIds: [] }
  }
  const expected = q.bold_link_amount ?? q.deposit_cop
  const amount = event.amount ?? expected
  return applyQuotePayment({
    quoteId: q.id, number: q.number, amount, expected, convert: amount === expected, paymentId: event.paymentId ?? `evt:${event.eventId}`, via: `aviso de ${Gw}`, provider,
    detail: { eventId: event.eventId },
  })
}

/** Ruta válida de una foto de producto (la misma regla que la base): solo de nuestro dominio. */
const PHOTO_PATH = /^\/(photos|fotos)\/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.jpe?g$/
const MAX_PHOTO = 2 * 1024 * 1024

/** Descarga una foto de producto para el PDF: /fotos/… de Supabase Storage, /photos/… del sitio. null si no llega o no es JPG. */
async function photoBytes(path: string): Promise<Uint8Array | null> {
  if (!PHOTO_PATH.test(path)) return null
  const site = env.siteUrl()
  const url = path.startsWith('/fotos/') ? uploadedPublicUrl(path) : site ? `${site}${path}` : null
  if (!url) return null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5_000) })
    if (!res.ok) return null
    const bytes = new Uint8Array(await res.arrayBuffer())
    return bytes.length <= MAX_PHOTO && bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null
  } catch {
    return null
  }
}

/** El PDF de la cotización con las fotos de sus productos (las que no lleguen a tiempo se omiten: el PDF sale igual). */
export async function quotePdf(q: PublicQuote, url: string | null): Promise<Uint8Array> {
  const paths = [...new Set(q.items.map((i) => i.photo).filter((p): p is string => !!p))]
  const got = await Promise.all(paths.map(async (p) => [p, await photoBytes(p)] as const))
  const photos: Record<string, Uint8Array> = {}
  for (const [p, b] of got) if (b) photos[p] = b
  return renderQuotePdf(q, url, photos)
}
