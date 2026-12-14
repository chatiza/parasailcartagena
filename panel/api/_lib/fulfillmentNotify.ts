import { formatTime } from '../../src/lib/dates.js'
import { bookingLabels } from './email.js'
import { logIntegration } from './integration-log.js'
import { alertRecipients, involvesRecipient, matrixKey, type AlertRecipient, type OperatedRow } from './recipients.js'
import { getBooking, rest, type BookingRow } from './store.js'
import { fetchTemplate } from './superchat.js'
import { panelIdsFor, pickTemplate } from './templates.js'
import { buildManualSaleMessages, detailLine, sendMessages, shortDate, type WaMessage } from './whatsapp-notify.js'

/**
 * Cuando una reserva CAMBIA de operador (capacidad habitual ↔ operador alternativo, o de un alterno a otro), los números ligados a un
 * proveedor u operador (Configuración → Notificaciones → «Es de…») pueden ganar o perder la reserva:
 *  · GANAN (p. ej. vuelve a Marine Parasail): reciben el aviso de venta de siempre, encabezado por «Ahora la operan ustedes».
 *  · PIERDEN (p. ej. Marine Parasail y el contacto del proveedor cuando pasa a otro barco): reciben `aviso_cambio_operador` si la plantilla está APROBADA; si no,
 *    no sale nada automático y la ficha muestra a quién avisarle a mano (con el mensaje armado).
 * Los números sin ligar (administración, finanzas) no reciben nada: ya conocían la venta y el cambio queda en el historial.
 */

/** Lo que pasó con los avisos del cambio (vuelve al panel para mostrarlo). */
export interface ChangeNotice {
  gained: number
  lost: number
  /** A quiénes hay que avisarles a mano (sin la plantilla aprobada) y el mensaje para pegar. */
  manual: { name: string; phone: string }[]
  message: string | null
}

/** Quién gana y quién pierde la reserva con el cambio: solo números ligados a un proveedor que reciben avisos de ese producto. */
export function changeRecipients(recipients: AlertRecipient[], before: OperatedRow, after: OperatedRow): { gained: AlertRecipient[]; lost: AlertRecipient[] } {
  const key = matrixKey(after.experience_id)
  const gained: AlertRecipient[] = []
  const lost: AlertRecipient[] = []
  for (const r of recipients) {
    if (!r.providerId || (r.products && !r.products.includes(key))) continue
    const was = involvesRecipient(before, r.providerId)
    const is = involvesRecipient(after, r.providerId)
    if (was && !is) lost.push(r)
    else if (!was && is) gained.push(r)
  }
  return { gained, lost }
}

interface AssignmentRow { mode: string; provider_id: string | null; operator_id: string | null; reason: string }

/** «Parasail · sáb 12 dic · 5:00 a. m. · 2 adultos». */
function tripLine(b: BookingRow): string {
  const l = bookingLabels(b, 'es')
  return [b.plan_name || l.experience, shortDate(b.date), b.start_time ? formatTime(b.start_time, 'es') : '', l.people].filter(Boolean).join(' · ')
}

/** El texto para avisar a mano a quien deja de operar la reserva (sin plantilla aprobada). */
export const lostMessage = (b: BookingRow): string =>
  `Hola, te avisamos de Parasail Cartagena que la reserva de ${b.holder_name} (${tripLine(b)}) ya no la operan ustedes: pasó a otro operador. Por favor no la programen. ¡Gracias!`

async function names(phones: string[]): Promise<Map<string, string>> {
  if (!phones.length) return new Map()
  try {
    const res = await rest(`whatsapp_recipients?select=name,phone&phone=in.(${phones.map(encodeURIComponent).join(',')})`)
    return new Map(((await res.json()) as { name: string; phone: string }[]).map((r) => [r.phone, r.name]))
  } catch {
    return new Map()
  }
}

/** ¿La plantilla del aviso de cambio está configurada y aprobada por Meta? Devuelve su ID o `null`. */
async function approvedChangeTemplate(): Promise<string | null> {
  const id = pickTemplate('operatorChangeAdvisor', await panelIdsFor(['operatorChangeAdvisor']))
  if (!id) return null
  const info = await fetchTemplate(id).catch(() => null)
  return info && !('error' in info) && info.status === 'approved' ? id : null
}

/** Avisa del cambio de operador de una reserva (después de set_booking_fulfillment). Nunca lanza: si algo falla, `null`. */
export async function notifyFulfillmentChange(bookingId: string): Promise<ChangeNotice | null> {
  try {
    const b = await getBooking(bookingId)
    if (!b || b.booking_status === 'cancelled') return null
    const res = await rest(`booking_assignments?booking_id=eq.${bookingId}&select=mode,provider_id,operator_id,reason&order=assigned_at.desc&limit=2`)
    const [now, prev] = (await res.json()) as AssignmentRow[]
    if (!now) return null
    const after: OperatedRow = { experience_id: b.experience_id, fulfillment: b.fulfillment ?? now.mode, provider_id: b.provider_id ?? null, operator_id: b.operator_id ?? null }
    const before: OperatedRow = prev
      ? { experience_id: b.experience_id, fulfillment: prev.mode, provider_id: prev.provider_id, operator_id: prev.operator_id }
      : { experience_id: b.experience_id, fulfillment: 'regular' }
    const { gained, lost } = changeRecipients(await alertRecipients('paidAdvisor', [b.experience_id]), before, after)

    const list: WaMessage[] = []
    // Ganan la reserva: el aviso de venta de siempre (solo el del equipo), encabezado por el cambio.
    if (gained.length) {
      list.push(...buildManualSaleMessages(b, gained, [b], { note: 'Ahora la operan ustedes' }).filter((m) => m.kind === 'paidAdvisor' || m.kind === 'pendingAdvisor'))
    }
    // Pierden la reserva: con la plantilla aprobada, su aviso; si no, a mano desde la ficha.
    let manual: AlertRecipient[] = []
    if (lost.length) {
      if (await approvedChangeTemplate()) {
        const detail = detailLine([tripLine(b), 'Pasó a otro operador: no la programen', `Motivo: ${now.reason}`])
        list.push(...lost.map((r) => ({ kind: 'operatorChangeAdvisor' as const, to: r.phone, variables: [`${b.holder_name} · ${b.holder_phone}`, detail] })))
      } else {
        manual = lost
        await logIntegration('whatsapp', 'warning', `Cambio de operador: ${lost.length} número(s) dejaron de operar la reserva y no se les avisó (falta la plantilla aviso_cambio_operador aprobada). La ficha ofrece avisarles a mano.`, { bookingId })
      }
    }
    if (list.length) await sendMessages(list, bookingId)
    const who = await names(manual.map((r) => r.phone))
    return {
      gained: gained.length,
      lost: lost.length,
      manual: manual.map((r) => ({ name: who.get(r.phone) ?? r.phone, phone: r.phone })),
      message: manual.length ? lostMessage(b) : null,
    }
  } catch (e) {
    console.error('[operador] aviso de cambio', e)
    return null
  }
}
