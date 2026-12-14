import { waitUntil } from '@vercel/functions'
import { parseBoldEvent, verifySignature } from './_lib/bold.js'
import { handle, json } from './_lib/http.js'
import { logIntegration } from './_lib/integration-log.js'
import { recordEvent } from './_lib/store.js'
import { applyBookingEvent } from './_lib/online-events.js'
import { handleQuoteBoldEvent, QUOTE_REF } from './_lib/quotes.js'
import { quotePaidEffects } from './_lib/quote-payments.js'

/**
 * Webhook de Bold. ÚNICA fuente de confirmación de pago.
 * Responde 200 a todo evento válido (incluidos repetidos o ignorados) para que Bold no reintente en vano;
 * 4xx solo si la firma es inválida, 5xx si hay que reintentar.
 */
let lastBadSignatureLog = 0
/** Referencia de una reserva de Parasail Cartagena: su id (UUID). */
const BOOKING_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Un aviso real de Bold pesa menos de 8 KB: por encima no se lee el cuerpo (evita memorizar cargas enormes). */
const MAX_BODY_BYTES = 64_000

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > MAX_BODY_BYTES) return json({ error: 'body_too_large' }, 413)
    const raw = await request.text()
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return json({ error: 'body_too_large' }, 413)
    if (!verifySignature(raw, request.headers.get('x-bold-signature'))) {
      // Sin este aviso, un secreto mal puesto (o llaves de pruebas) hace que NINGÚN pago se confirme y no queda rastro.
      // Se registra como máximo una vez cada 10 minutos por instancia para que nadie pueda llenar la bitácora.
      if (Date.now() - lastBadSignatureLog > 10 * 60_000) {
        lastBadSignatureLog = Date.now()
        waitUntil(logIntegration('bold', 'error', 'Llegó un aviso de Bold con FIRMA INVÁLIDA: no se confirmó ningún pago. Revisa BOLD_SECRET_KEY y BOLD_MODE (llaves de pruebas vs reales).', { detail: { hasSignature: !!request.headers.get('x-bold-signature') } }))
      }
      return json({ error: 'invalid_signature' }, 401)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return json({ error: 'invalid_body' }, 400)
    }
    const event = parseBoldEvent(parsed)
    if (!event) return json({ error: 'invalid_event' }, 400)

    // Pago de una COTIZACIÓN (referencia `cot-<uuid>`): la base registra el pago y la convierte en venta (una reserva por producto).
    // Cada reserva nueva recibe lo mismo que una venta manual: confirmación por WhatsApp al cliente, aviso al asesor y fila en la hoja.
    // Si no se puede convertir sola (anulada, sin cupo, otro valor, ya vendida…) el pago queda a la vista del equipo: nunca se pierde.
    const quote = event.reference ? QUOTE_REF.exec(event.reference) : null
    if (quote) {
      const out = await handleQuoteBoldEvent(event, quote[1]!.toLowerCase())
      quotePaidEffects(out)
      await recordEvent(event.eventId, out.bookingIds[0] ?? out.touchedIds?.[0] ?? null, event.type, parsed)
      return json({ ok: true, quote: out.status })
    }

    // Bold avisa de TODAS las ventas de la cuenta, también las de otros comercios. Las de Parasail Cartagena llevan como referencia el id (UUID) de la
    // reserva (o `cot-<uuid>` si es una cotización); cualquier otra cosa no es nuestra: se responde 200 (Bold no reintenta) sin leer, guardar
    // ni registrar nada de esa venta.
    if (!event.reference || !BOOKING_REF.test(event.reference)) return json({ ok: true, ignored: 'not_parasail' })

    // La misma regla para Bold y Wompi (monto, carrito, avisos): `online-events.ts`.
    const booking = await applyBookingEvent('bold', event, event.reference)
    await recordEvent(event.eventId, booking?.id ?? null, event.type, parsed)
    return json({ ok: true })
  })
}
