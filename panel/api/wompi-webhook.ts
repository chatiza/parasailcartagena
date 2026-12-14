import { waitUntil } from '@vercel/functions'
import { env } from './_lib/env.js'
import { handle, json } from './_lib/http.js'
import { logIntegration } from './_lib/integration-log.js'
import { applyBookingEvent, type GatewayEvent } from './_lib/online-events.js'
import { handleQuoteBoldEvent, QUOTE_REF } from './_lib/quotes.js'
import { quotePaidEffects } from './_lib/quote-payments.js'
import { recordEvent } from './_lib/store.js'
import { baseReference, parseWompiEvent, verifyWompiEvent } from './_lib/wompi.js'

/**
 * Aviso de Wompi (`transaction.updated`), registrado en Wompi → Desarrolladores → «URL de Eventos»: https://<dominio>/api/wompi-webhook.
 * Misma regla que el de Bold (`online-events.ts`): solo confirma con la firma de Eventos válida y el monto exacto. Responde 200 a todo aviso
 * válido (repetido, ajeno o ignorado) para que Wompi no reintente en vano; 401 si la firma no cuadra; 5xx si hay que reintentar (Wompi
 * reintenta a los 30 min, 3 h y 24 h).
 */
let lastBadSignatureLog = 0
const BOOKING_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_BODY_BYTES = 64_000

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > MAX_BODY_BYTES) return json({ error: 'body_too_large' }, 413)
    const raw = await request.text()
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return json({ error: 'body_too_large' }, 413)
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return json({ error: 'invalid_body' }, 400)
    }
    if (!verifyWompiEvent(parsed, request.headers.get('x-event-checksum'))) {
      // Un secreto mal puesto haría que NINGÚN pago de Wompi se confirme sin dejar rastro: se registra (máx. una vez cada 10 min por instancia).
      if (Date.now() - lastBadSignatureLog > 10 * 60_000) {
        lastBadSignatureLog = Date.now()
        waitUntil(logIntegration('wompi', 'error', 'Llegó un aviso de Wompi con FIRMA INVÁLIDA: no se confirmó ningún pago. Revisa WOMPI_EVENTS_SECRET (llaves de pruebas vs producción).', { detail: { configured: !!env.wompiEventsSecret() } }))
      }
      return json({ error: 'invalid_signature' }, 401)
    }
    const ev = parseWompiEvent(parsed)
    if (!ev) return json({ ok: true, ignored: 'not_a_transaction' })
    // Llaves de producción: un aviso del ambiente de pruebas nunca confirma un pago real.
    if (env.wompiMode() === 'live' && ev.environment && ev.environment !== 'prod') {
      waitUntil(logIntegration('wompi', 'warning', `Aviso de Wompi del ambiente «${ev.environment}» con llaves de producción: se ignoró.`, { detail: { transaction: ev.transaction.id } }))
      return json({ ok: true, ignored: 'test_environment' })
    }
    const ref = ev.transaction.reference ? baseReference(ev.transaction.reference) : null
    const event: GatewayEvent & { reference: string | null } = {
      eventId: ev.eventId,
      type: ev.type,
      outcome: ev.outcome,
      paymentId: `wompi:${ev.transaction.id}`,
      amount: ev.transaction.amount,
      reference: ref,
    }

    // Cotización (referencia `cot-<uuid>-w…`): se registra el pago y se convierte en venta, igual que con Bold.
    const quote = ref ? QUOTE_REF.exec(ref) : null
    if (quote) {
      const out = await handleQuoteBoldEvent(event, quote[1]!.toLowerCase(), 'wompi')
      quotePaidEffects(out)
      await recordEvent(ev.eventId, out.bookingIds[0] ?? out.touchedIds?.[0] ?? null, ev.type, parsed)
      return json({ ok: true, quote: out.status })
    }
    // La cuenta de Wompi puede cobrar otras cosas: lo que no lleva la referencia de una reserva nuestra no se toca.
    if (!ref || !BOOKING_REF.test(ref)) return json({ ok: true, ignored: 'not_parasail' })
    const booking = await applyBookingEvent('wompi', event, ref)
    await recordEvent(ev.eventId, booking?.id ?? null, ev.type, parsed)
    return json({ ok: true })
  })
}
