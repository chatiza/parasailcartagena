import { waitUntil } from '@vercel/functions'
import { serviceFetch } from './admin/supabase.js'
import { syncManualToSheet } from './admin/handlers.js'
import { getPaymentLink } from './bold.js'
import { env } from './env.js'
import { logIntegration } from './integration-log.js'
import { ApiError } from './http.js'
import { applyQuotePayment, convertErrorText, linkProvider, quoteBookingIds, quoteByToken, quoteCodeOf, quoteRef, type QuotePaidResult } from './quotes.js'
import { baseReference, transactionsByReference } from './wompi.js'
import { notifyManualSale } from './whatsapp-notify.js'
import { sendSaleReport } from './crabySaleReport.js'

/**
 * Lo que sigue a un pago en línea de una cotización, venga del aviso de Bold o de la conciliación:
 *  - recién vendida: cada reserva nueva recibe lo mismo que una venta manual (confirmación por WhatsApp al cliente, aviso al asesor y su fila
 *    en la hoja);
 *  - pago que llegó con la cotización ya vendida: solo se actualiza la fila de la hoja de sus reservas (el pago quedó «por verificar»).
 * En segundo plano: nunca demora la respuesta a Bold.
 */
export function quotePaidEffects(out: QuotePaidResult): void {
  for (const id of out.bookingIds) {
    waitUntil(notifyManualSale(id))
    waitUntil(syncManualToSheet(id).catch((e: unknown) => console.error('[sheets] cotización', e)))
  }
  // Copiloto: el reporte para el grupo, uno por cotización (sus reservas comparten grupo).
  if (out.bookingIds[0]) waitUntil(sendSaleReport(out.bookingIds[0]))
  for (const id of out.touchedIds ?? []) waitUntil(syncManualToSheet(id).catch((e: unknown) => console.error('[sheets] cotización', e)))
}

/**
 * «Todo en la actividad»: el cliente tocó «Confirmo mi asistencia» en su enlace. La base convierte la cotización en venta con abono $0 (ahí se
 * bloquean los cupos) y la venta sigue como una venta rápida sin abono: confirmación por WhatsApp al cliente (paga al guía, confirma su
 * asistencia), aviso al asesor, su fila en la hoja, el recordatorio del día anterior y el «pago recibido» cuando el guía cobra.
 * Si ya no hay cupo (u otro problema), no se vende: el error queda en la cotización y en la bitácora para que el asesor le escriba.
 */
export async function confirmAttendance(token: string): Promise<{ status: 'sold' | 'already_sold' }> {
  const q = await quoteByToken(token, false)
  if (!q) throw new ApiError(404, 'link_not_active')
  if (q.state === 'sold') return { status: 'already_sold' }
  if (q.state === 'expired') throw new ApiError(409, 'quote_expired')
  if (q.state !== 'open') throw new ApiError(409, 'quote_closed')
  if (q.pay_plan !== 'onsite') throw new ApiError(409, 'not_onsite')
  const res = await serviceFetch('/rest/v1/rpc/quote_confirm_attendance', { method: 'POST', body: JSON.stringify({ p_id: q.id }) })
  if (res.status === 404) throw new ApiError(503, 'migration_pending')
  if (!res.ok) throw new ApiError(502, 'storage_error')
  const out = (await res.json()) as { status: string; error?: string }
  if (out.status === 'already_sold') return { status: 'already_sold' }
  if (out.status === 'quote_expired' || out.status === 'quote_closed' || out.status === 'not_onsite') throw new ApiError(409, out.status)
  if (out.status !== 'sold') {
    const sold = out.error?.includes('sold_out')
    waitUntil(logIntegration('quote', 'error', `El cliente confirmó su asistencia en la cotización ${q.code} pero no se pudo convertir en venta (${convertErrorText(sold ? 'sold_out' : out.error)}). Escríbele y conviértela a mano o cámbiale la fecha.`, { detail: { quoteId: q.id, error: out.error } }))
    throw new ApiError(409, sold ? 'sold_out' : 'not_converted')
  }
  waitUntil(logIntegration('quote', 'info', `El cliente confirmó su asistencia en la cotización ${q.code} (todo en la actividad): convertida en venta`, { detail: { quoteId: q.id } }))
  quotePaidEffects({ status: 'sold', bookingIds: await quoteBookingIds(q.id) })
  return { status: 'sold' }
}

/* ------------------------------------------------------------------ Conciliación con Bold ------------------------------------------------------------------ */

/** Como en las reservas web: al aviso de Bold se le dan 2 min para llegar solo; se sigue mirando 2 h (el link vive 30 min). */
const MIN_AGE_MS = 2 * 60_000
const MAX_AGE_MS = 2 * 60 * 60_000
const MAX_PER_RUN = 20
const DEADLINE_MS = 20_000

interface LinkRow {
  id: string
  number: number
  status: string
  bold_link_id: string
  bold_link_url: string | null
  bold_link_amount: number | null
  deposit_cop: number
}

/** No repetir en la bitácora el mismo rechazo cada 5 minutos (por instancia). */
const reported = new Set<string>()

/**
 * Si el aviso de Bold de una cotización no llegó, se le pregunta a Bold por SU link (solo el guardado en la cotización; nunca se listan los
 * pagos de la cuenta). Confirma únicamente si Bold dice PAID y todo cuadra: el mismo link, la referencia `cot-<id>` y no es de pruebas en
 * producción. Lo demás queda en la bitácora para revisarlo a mano. Es idempotente: la base no cuenta dos veces el mismo pago.
 */
export async function reconcileQuoteLinks(now = Date.now()): Promise<{ checked: number; applied: number }> {
  const out = { checked: 0, applied: 0 }
  if (!env.boldApiKey() && !env.wompiPrivateKey()) return out
  const from = new Date(now - MAX_AGE_MS).toISOString()
  const to = new Date(now - MIN_AGE_MS).toISOString()
  // Sin pago en línea registrado y con link reciente. Incluye las anuladas (el cliente pudo pagar mientras la anulaban) y las vendidas a mano
  // (el cliente pudo pagar el link que tenía abierto): la base decide qué hacer con cada caso.
  const res = await serviceFetch(`/rest/v1/quotes?online_paid_cop=is.null&bold_link_id=not.is.null&bold_link_at=gte.${encodeURIComponent(from)}&bold_link_at=lte.${encodeURIComponent(to)}&select=id,number,status,bold_link_id,bold_link_url,bold_link_amount,deposit_cop&order=bold_link_at.desc&limit=${MAX_PER_RUN}`)
  if (!res.ok) return out
  for (const q of (await res.json()) as LinkRow[]) {
    if (Date.now() - now > DEADLINE_MS) break
    // Link de Wompi: se buscan las transacciones de su referencia (`cot-<uuid>-w…`); basta una aprobada.
    if (q.bold_link_url && linkProvider(q.bold_link_url) === 'wompi') {
      if (!env.wompiPrivateKey()) continue
      const w = await transactionsByReference(q.bold_link_id)
      out.checked++
      const t = w.ok ? w.transactions.find((x) => x.status === 'APPROVED') : undefined
      if (!t || baseReference(t.reference ?? '') !== quoteRef(q.id)) continue
      const expected = q.bold_link_amount ?? q.deposit_cop
      const amount = t.amount ?? expected
      const paid = await applyQuotePayment({
        quoteId: q.id, number: q.number, amount, expected, convert: amount === expected, paymentId: `wompi:${t.id}`, via: 'consultando a Wompi: el aviso no llegó', provider: 'wompi',
        detail: { reference: q.bold_link_id, transaction: t.id },
      })
      if (paid.status !== 'already_sold' && paid.status !== 'duplicate') out.applied++
      quotePaidEffects(paid)
      continue
    }
    if (!env.boldApiKey()) continue
    const r = await getPaymentLink(q.bold_link_id)
    out.checked++
    if (!r.ok || r.link.status !== 'PAID') continue
    const link = r.link
    const refusal = env.boldMode() === 'live' && link.sandbox === true ? 'es un pago de PRUEBAS'
      : link.id && link.id !== q.bold_link_id ? 'Bold respondió con otro link'
      : link.reference && link.reference !== quoteRef(q.id) ? 'la referencia del link no es esta cotización'
      : null
    if (refusal) {
      if (!reported.has(`${q.id}:${refusal}`)) {
        reported.add(`${q.id}:${refusal}`)
        await logIntegration('bold', 'error', `Bold dice que el link de la cotización ${quoteCodeOf(q.number)} está pagado pero ${refusal}: NO se registró; revísalo a mano.`, { detail: { quoteId: q.id, link: q.bold_link_id } })
      }
      continue
    }
    const expected = q.bold_link_amount ?? q.deposit_cop
    const amount = link.total ?? expected
    const paid = await applyQuotePayment({
      quoteId: q.id, number: q.number, amount, expected, convert: amount === expected, paymentId: link.transactionId ?? `link:${q.bold_link_id}`, via: 'consultando a Bold: el aviso no llegó',
      detail: { link: q.bold_link_id, linkStatus: link.status },
    })
    if (paid.status !== 'already_sold' && paid.status !== 'duplicate') out.applied++
    quotePaidEffects(paid)
  }
  return out
}
