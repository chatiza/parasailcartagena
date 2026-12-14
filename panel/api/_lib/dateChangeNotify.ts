import { experienceById } from '../../src/config/experiences.js'
import { formatTime } from '../../src/lib/dates.js'
import { bookingLabels } from './email.js'
import { logIntegration } from './integration-log.js'
import { alertRecipients, rowsForRecipient, type AlertRecipient } from './recipients.js'
import { getBooking, type BookingRow } from './store.js'
import { detailLine, manualPhoneE164, messages, sendMessages, shortDate, type WaMessage } from './whatsapp-notify.js'

/**
 * Cuando cambia la FECHA o la HORA de una reserva (el administrador directo, o al aprobar una novedad), a quien recibió el aviso de la
 * venta con la fecha vieja (proveedor u operador incluidos: Configuración → Notificaciones) le llega el mismo aviso de venta de siempre
 * (`alerta_venta_pagada`, o `alerta_venta_sin_pago` si no hay abono), encabezado por «📅 CAMBIO DE FECHA» con el antes y el ahora. Así
 * nadie se queda programando la fecha vieja. No necesita plantilla nueva.
 */

/** Cuándo era la reserva antes del cambio. */
export interface BookingWhen {
  date: string
  slot_id: string | null
  start_time: string | null
}

export const whenOf = (b: Pick<BookingRow, 'date' | 'slot_id' | 'start_time'>): BookingWhen => ({ date: b.date, slot_id: b.slot_id ?? null, start_time: b.start_time ?? null })

/** Hora de la reserva: la escrita en una venta manual o la del horario de la web («5:00 a. m.»); vacío si no hay. */
function hourOf(experienceId: string, w: BookingWhen): string {
  if (w.start_time) return formatTime(w.start_time, 'es')
  const slot = experienceById(experienceId as never)?.slots.find((s) => s.id === w.slot_id)
  const t = slot?.pickupTime ?? slot?.startTime
  return t ? formatTime(t, 'es') : ''
}

const whenText = (experienceId: string, w: BookingWhen): string => [shortDate(w.date), hourOf(experienceId, w)].filter(Boolean).join(' · ')

/** ¿Cambió la fecha o la hora? */
export const whenChanged = (a: BookingWhen, b: BookingWhen): boolean => a.date !== b.date || a.slot_id !== b.slot_id || a.start_time !== b.start_time

/** Los avisos del cambio de fecha: uno por número que recibe las ventas de ese producto (y le toca esa reserva). */
export function buildDateChangeMessages(b: BookingRow, before: BookingWhen, recipients: AlertRecipient[], reason?: string | null): WaMessage[] {
  const now = whenOf(b)
  const l = bookingLabels(b, 'es')
  const plan = b.plan_name || l.experience
  const why = reason?.replace(/\s+/g, ' ').trim()
  const detail = detailLine([
    '📅 CAMBIO DE FECHA',
    `Antes: ${whenText(b.experience_id, before)}`,
    `AHORA: ${whenText(b.experience_id, now)}`,
    plan,
    l.people,
    why ? `Motivo: ${why.length > 140 ? `${why.slice(0, 139)}…` : why}` : '',
  ])
  const kind = b.amount_due_cop > 0 ? ('paidAdvisor' as const) : ('pendingAdvisor' as const)
  const chat = (manualPhoneE164(b.holder_phone) ?? b.holder_phone).replace(/\D/g, '')
  return messages(
    recipients
      .filter((r) => rowsForRecipient([b], r.products, r.providerId).length > 0)
      .map((r) => ({ kind, to: r.phone, variables: [`${b.holder_name} · ${b.holder_phone}`, detail, chat] })),
  )
}

/** Avisa el cambio de fecha u hora de una reserva. Nunca lanza: si algo falla, queda en la bitácora. */
export async function notifyDateChange(bookingId: string, before: BookingWhen, reason?: string | null): Promise<void> {
  try {
    const b = await getBooking(bookingId)
    if (!b || b.booking_status === 'cancelled' || !whenChanged(before, whenOf(b))) return
    const kind = b.amount_due_cop > 0 ? 'paidAdvisor' : 'pendingAdvisor'
    const list = buildDateChangeMessages(b, before, await alertRecipients(kind, [b.experience_id]), reason)
    if (!list.length) {
      await logIntegration('whatsapp', 'warning', 'Cambio de fecha: nadie en «Avisos WhatsApp» recibe las ventas de este producto; no se avisó.', { bookingId })
      return
    }
    await sendMessages(list, bookingId)
  } catch (e) {
    console.error('[whatsapp] aviso de cambio de fecha', e)
  }
}
