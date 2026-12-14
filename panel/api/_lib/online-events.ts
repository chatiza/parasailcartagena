import { waitUntil } from '@vercel/functions'
import { sendPaidEmails } from './email.js'
import { sendPurchaseConversions } from './conversions.js'
import { backupToSheet } from './sheets.js'
import { logIntegration, resolveIntegration } from './integration-log.js'
import { RECONCILED_WARNING } from './reconcile.js'
import { getBooking, markPaidOnce, recordUnverifiedPayment, updateBooking, type BookingRow } from './store.js'
import { getGroup, groupDue, markGroupMembersPaid, updateGroupMembers } from './groups.js'
import { notifyPaid } from './whatsapp-notify.js'
import { sendSaleReport } from './crabySaleReport.js'
import { PROVIDER_LABEL, type PayProvider } from './gateway.js'

/** Lo que importa de un aviso de pago, venga de Bold o de Wompi. */
export interface GatewayEvent {
  eventId: string
  type: string
  outcome: 'approved' | 'rejected' | 'void' | 'ignored'
  /** Id de la transacción en la pasarela (Wompi lo guarda con el prefijo `wompi:`). */
  paymentId: string | null
  amount: number | null
}

/**
 * Aplica un aviso firmado de la pasarela a una reserva web (y a las demás de su compra si es un carrito). Es la MISMA regla para Bold y
 * Wompi: el monto aprobado debe ser el cobrado; solo el primer aviso marca pagada y dispara correos, WhatsApp, Meta/GA4, hoja y Copiloto;
 * un rechazo deja la reserva «pago fallido» si seguía pendiente; una anulación aprobada la deja reembolsada. Devuelve la reserva (o null).
 */
export async function applyBookingEvent(provider: PayProvider, event: GatewayEvent, reference: string): Promise<BookingRow | null> {
  const name = PROVIDER_LABEL[provider]
  const booking = await getBooking(reference)
  if (!booking && event.outcome !== 'ignored') {
    waitUntil(logIntegration(provider, 'warning', `Aviso de ${name} (${event.type}) sin reserva asociada: la referencia no existe en Supabase`, { detail: { eventId: event.eventId, reference } }))
  }
  if (!booking || event.outcome === 'ignored') return booking
  let updated = booking
  // «Quedó pagada POR ESTE AVISO»: solo así se mandan los correos, el WhatsApp y las conversiones (dos avisos casi a la vez no duplican nada).
  let justPaid = false
  // Reservas de la misma compra (carrito) que se pagan con este mismo cobro; vacío si es una sola actividad.
  let alsoPaid: BookingRow[] = []
  // Lo que la pasarela debe haber cobrado: con varias actividades, la suma de los anticipos de todas.
  const expected = booking.group_id ? groupDue(await getGroup(booking)) : booking.amount_due_cop
  if (event.outcome === 'approved' && booking.status !== 'paid') {
    // Seguridad: el monto aprobado debe coincidir con el cobrado; si no, no se confirma.
    if (event.amount !== null && event.amount !== expected) {
      console.error(`[${provider}] monto distinto`, booking.id, event.amount, expected)
      // No se confirma la reserva, pero el pago queda registrado para revisión manual (dashboard → Pagos).
      await recordUnverifiedPayment(booking, event.eventId, event.paymentId, event.amount, expected)
      waitUntil(logIntegration(provider, 'error', `Pago aprobado en ${name} con monto distinto al cobrado: requiere revisión manual`, { bookingId: booking.id, detail: { eventId: event.eventId, reported: event.amount, expected } }))
    } else {
      // Cambio atómico: solo el primer aviso lo logra; si otro se adelantó, la reserva ya figura pagada y aquí no se repite nada.
      const paid = await markPaidOnce(booking.id, { paid_at: new Date().toISOString(), bold_payment_id: event.paymentId })
      if (paid) {
        updated = paid
        justPaid = true
      } else {
        const now = await getBooking(booking.id)
        if (now?.status === 'paid') {
          updated = now
          waitUntil(logIntegration(provider, 'info', `Aviso de ${name} ${event.type} repetido: la reserva ya estaba pagada, no se vuelve a avisar`, { bookingId: booking.id, detail: { eventId: event.eventId } }))
        } else {
          // No quedó pagada ni la dejó pagada otro aviso: algo falló al guardar. La conciliación lo recupera; que quede a la vista.
          waitUntil(logIntegration(provider, 'error', `${name} aprobó el pago pero no se pudo marcar la reserva como pagada`, { bookingId: booking.id, detail: { eventId: event.eventId, status: booking.status } }))
        }
      }
    }
  } else if (event.outcome === 'rejected' && booking.status === 'pending_payment') {
    updated = (await updateBooking(booking.id, { status: 'payment_failed', bold_payment_id: event.paymentId })) ?? booking
    await updateGroupMembers(booking, ['pending_payment'], { status: 'payment_failed', bold_payment_id: event.paymentId })
  } else if (event.outcome === 'void' && booking.status === 'paid' && (provider === 'wompi' || event.type === 'VOID_APPROVED')) {
    updated = (await updateBooking(booking.id, { status: 'refunded' })) ?? booking
    await updateGroupMembers(booking, ['paid'], { status: 'refunded' })
  }
  // Compra con varias actividades: el cobro aprobado paga a todas. Se repite aunque la primera ya figure pagada (idempotente: solo toca
  // las que sigan sin pagar), por si un aviso anterior se cayó a la mitad.
  if (event.outcome === 'approved' && updated.status === 'paid' && booking.group_id && (event.amount === null || event.amount === expected)) {
    alsoPaid = await markGroupMembersPaid(updated, { paid_at: updated.paid_at ?? new Date().toISOString(), bold_payment_id: event.paymentId })
  }
  // El aviso llegó tarde: la conciliación ya había confirmado el pago y dejado una alerta de «webhook no llegó». Sí llegó: se cierra sola.
  if (event.outcome === 'approved' && booking.status === 'paid') waitUntil(resolveIntegration(provider, booking.id, provider === 'wompi' ? RECONCILED_WARNING.replace('Bold', 'Wompi') : RECONCILED_WARNING))
  waitUntil(logIntegration(provider, 'info', `Aviso de ${name} ${event.type}: reserva ${booking.status} → ${updated.status}`, { bookingId: booking.id, detail: { eventId: event.eventId, amount: event.amount } }))
  // La pasarela espera un 200 rápido: el respaldo en Sheets (lento) se hace después de responder.
  if (updated.status !== booking.status && (event.outcome !== 'approved' || justPaid)) waitUntil(backupToSheet(updated, event.type))
  // Al quedar pagada: correo, WhatsApp, conversión y hoja por cada actividad de la compra (en segundo plano).
  for (const paid of [...(justPaid ? [updated] : []), ...alsoPaid]) {
    if (paid !== updated) waitUntil(backupToSheet(paid, event.type))
    waitUntil(sendPaidEmails(paid))
    waitUntil(notifyPaid(paid)) // WhatsApp al cliente y al asesor (plantillas de Superchat)
    waitUntil(sendPurchaseConversions(paid)) // compra a Meta (CAPI) y GA4, atribuida al anuncio
  }
  // Copiloto: el reporte para el grupo a los administradores (una vez por compra, aunque sean varias actividades).
  if (justPaid || alsoPaid.length) waitUntil(sendSaleReport(updated.id))
  return booking
}
