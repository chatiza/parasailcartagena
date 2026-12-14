import { slotClock } from '../labels'
import { timeLabel } from '../format'

/** Una reserva tal como la entrega el resumen del asesor (ops-summary). */
export interface Item {
  id: string; holder_name: string; holder_phone?: string | null; experience_id: string; plan_name?: string | null; hotel_name?: string | null; slot_id: string; start_time?: string | null; date: string; pax: number; attendance_status?: string; provider_name?: string | null
  payment_status?: string | null; payable_cop?: number | null; paid_cop?: number | null; balance_due_cop?: number | null
}
export interface Summary {
  today_n: number; today_pax: number; next7_n: number; next7_pax: number; attendance_pending_past: number; with_pending_changes: number
  to_collect_n: number | null; to_collect_cop: number | null; today_to_collect_cop: number | null
  today: Item[]; upcoming: Item[]; to_collect: Item[] | null
}

/** Lo que falta por cobrar de una reserva (si todavía no hay abono, el valor completo). */
export const dueOf = (it: Item): number => it.balance_due_cop ?? Math.max((it.payable_cop ?? 0) - (it.paid_cop ?? 0), 0)

/** La asistencia ya quedó anotada (asistió, no asistió o incidencia). */
export const isMarked = (it: Pick<Item, 'attendance_status'>): boolean => !!it.attendance_status && it.attendance_status !== 'pending'

/** Minutos desde la medianoche en que empieza la actividad; null si la reserva no tiene una hora conocida (horario «a convenir»). */
export function minutesOf(it: Pick<Item, 'experience_id' | 'slot_id' | 'start_time'>): number | null {
  const manual = /^(\d{1,2}):(\d{2})/.exec(it.start_time ?? '')
  if (manual) return Number(manual[1]) * 60 + Number(manual[2])
  const web = /^(\d{1,2}):(\d{2})\s*([ap])/i.exec(slotClock(it.experience_id, it.slot_id))
  if (!web) return null
  return (Number(web[1]) % 12 + (web[3]!.toLowerCase() === 'p' ? 12 : 0)) * 60 + Number(web[2])
}

/** «5:30 a. m.» a partir de los minutos desde la medianoche. */
export const clockText = (min: number): string => timeLabel(`${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`)

/** Hora de Colombia (UTC−5) en minutos desde la medianoche. */
export const bogotaMinutes = (now: number = Date.now()): number => {
  const d = new Date(now - 5 * 3_600_000)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}

/** Saludo según la hora de Colombia (pasar bogotaMinutes()): días hasta las 12 m., tardes hasta las 6 p. m. y noches desde las 6 p. m. (y de madrugada, antes de las 5 a. m.). */
export const greetingFor = (min: number): string => (min < 5 * 60 ? '¡Buenas noches' : min < 12 * 60 ? '¡Buenos días' : min < 18 * 60 ? '¡Buenas tardes' : '¡Buenas noches')

/** «en 25 min», «en 1 h 20 min»; «ya empezó» si ya pasó. */
export function untilText(diff: number): string {
  if (diff <= 0) return 'ya empezó'
  if (diff < 60) return `en ${diff} min`
  const h = Math.floor(diff / 60)
  const m = diff % 60
  return m ? `en ${h} h ${m} min` : `en ${h} h`
}

export interface Stop { it: Item; at: number | null }
/** Las actividades de hoy en orden de hora; las que no tienen hora conocida van al final. */
export function stopsOf(today: Item[]): Stop[] {
  return today
    .map((it) => ({ it, at: minutesOf(it) }))
    .sort((a, b) => (a.at ?? 1e9) - (b.at ?? 1e9) || a.it.holder_name.localeCompare(b.it.holder_name))
}

/** Avance del día: actividades con asistencia anotada, pasajeros atendidos y lo cobrado de las reservas de hoy. */
export function progressOf(today: Item[]) {
  const total = today.length
  const marked = today.filter(isMarked).length
  const pax = today.reduce((s, i) => s + i.pax, 0)
  const paxDone = today.filter((i) => i.attendance_status === 'attended').reduce((s, i) => s + i.pax, 0)
  const payable = today.reduce((s, i) => s + (i.payable_cop ?? 0), 0)
  const paid = today.reduce((s, i) => s + Math.min(i.paid_cop ?? 0, i.payable_cop ?? 0), 0)
  return { total, marked, pax, paxDone, payable, paid, complete: total > 0 && marked === total }
}
