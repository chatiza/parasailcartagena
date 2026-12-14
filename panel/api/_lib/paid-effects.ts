import { waitUntil } from '@vercel/functions'
import { sendPaidEmails } from './email.js'
import { sendPurchaseConversions } from './conversions.js'
import { backupToSheet } from './sheets.js'
import { buildPaidMessages, sendMessages } from './whatsapp-notify.js'
import { bookingAlertNumbers } from './recipients.js'
import type { BookingRow } from './store.js'
import { sendSaleReport } from './crabySaleReport.js'

/**
 * Lo que pasa cuando una reserva queda pagada y NO fue el aviso de Bold quien la confirmó (confirmación manual del administrador o
 * conciliación con Bold): lo mismo que haría el aviso. Correo al cliente y al equipo, compra a Meta/GA4 y respaldo en la hoja van en
 * segundo plano; el WhatsApp se espera para poder decir si salió. Nunca lanza.
 */
export async function runPaidEffects(updated: BookingRow, sheetEvent: string): Promise<{ kind: string; ok: boolean }[]> {
  waitUntil(sendPaidEmails(updated).catch((e: unknown) => console.error('[paid] correo de pago confirmado', e)))
  waitUntil(sendPurchaseConversions(updated).catch((e: unknown) => console.error('[paid] conversiones de pago confirmado', e)))
  waitUntil(backupToSheet(updated, sheetEvent).catch((e: unknown) => console.error('[paid] respaldo en la hoja', e)))
  // Copiloto: el reporte para el grupo (una vez por compra).
  waitUntil(sendSaleReport(updated.id))
  const list = buildPaidMessages(updated, await bookingAlertNumbers('paidAdvisor', [updated]))
  return sendMessages(list, updated.id).then(
    (results) => list.map((m, i) => ({ kind: m.kind, ok: results[i]?.ok === true })),
    (e: unknown) => {
      console.error('[paid] WhatsApp de pago confirmado', e)
      return list.map((m) => ({ kind: m.kind, ok: false }))
    },
  )
}
