import { formatLongDate } from '../lib/dates'
import { expLabel, slotText } from './labels'
import { timeLabel } from './format'

/** Lo mínimo de una reserva para avisarle al cliente el cambio de fecha u horario. */
export interface RescheduleInfo {
  holder_name: string
  experience_id: string
  plan_name?: string | null
  hotel_name?: string | null
  date: string
  slot_id: string
  start_time?: string | null
}

/** Hora para el cliente: «5:00 p. m.» en una reserva de la web (por su horario) o la hora escrita en una venta manual; vacío si no hay. */
export const bookingTimeText = (b: Pick<RescheduleInfo, 'experience_id' | 'slot_id' | 'start_time'>): string =>
  b.slot_id === 'manual' ? timeLabel(b.start_time) : slotText(b.experience_id, b.slot_id)

/**
 * Mensaje de WhatsApp ya escrito para confirmar al cliente el cambio de su reserva (lo envía una persona: el botón solo abre el chat).
 * Usa lo que tiene la reserva HOY, así que se manda después de aplicar el cambio. Sin hora conocida, solo dice la fecha.
 */
export function rescheduleMessage(b: RescheduleInfo): string {
  const first = b.holder_name.trim().split(/\s+/)[0] || b.holder_name
  const when = formatLongDate(b.date, 'es').replace(',', '')
  const at = bookingTimeText(b)
  const what = expLabel(b.experience_id, b.plan_name, b.hotel_name)
  const detail = at ? `${when} a las ${at}` : when
  // «5:30 a. m.» ya termina en punto: no se agrega otro («a. m.. ¡Te esperamos!»).
  return `Hola ${first} 🪂 Te confirmo el cambio de tu reserva de ${what}: ahora es el ${detail}${detail.endsWith('.') ? '' : '.'} ¡Te esperamos!`
}

/** Renglón del historial para el horario de un cambio: «5:00 a. m. → 5:00 p. m.» (reserva de la web) o «09:00 → 3:30 p. m.» (venta manual); vacío si no cambió. */
export function changeTimeText(
  c: { original_slot_id?: string | null; new_slot_id?: string | null; original_start_time?: string | null; new_start_time?: string | null },
  experienceId: string,
): string {
  if (c.new_slot_id) return `${slotText(experienceId, c.original_slot_id) || 'sin horario'} → ${slotText(experienceId, c.new_slot_id)}`
  if (c.new_start_time) return `${c.original_start_time ? timeLabel(c.original_start_time) : 'sin hora'} → ${timeLabel(c.new_start_time)}`
  return ''
}
