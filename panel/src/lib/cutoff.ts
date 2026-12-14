import type { Lang, SlotOption } from '../config/types.js'

/** Colombia no tiene horario de verano: siempre UTC−5. */
const COLOMBIA_UTC_OFFSET_HOURS = 5

/**
 * Instante (ms desde la época) en que se cierra la reserva de un horario: hora de recogida (o de salida) del día
 * elegido menos `closesHoursBefore`. `null` si el horario no tiene hora o no tiene regla de cierre.
 */
export function slotCutoffMs(date: string, slot: SlotOption): number | null {
  if (slot.closesHoursBefore === undefined) return null
  const time = slot.pickupTime ?? slot.startTime
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const t = time ? /^(\d{1,2}):(\d{2})$/.exec(time) : null
  if (!d || !t) return null
  const start = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]) + COLOMBIA_UTC_OFFSET_HOURS, Number(t[2]))
  return start - slot.closesHoursBefore * 3_600_000
}

/** ¿Se puede reservar este horario en la fecha elegida, a la hora `nowMs`? Sin regla de cierre siempre se puede. */
export function isSlotOpen(date: string, slot: SlotOption, nowMs: number): boolean {
  const cutoff = slotCutoffMs(date, slot)
  return cutoff === null || nowMs < cutoff
}

/** "jue, 8:00 p. m." en hora de Colombia: cuándo cierra la reserva (para mostrarlo al cliente). */
export function formatCutoff(ms: number, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'es' ? 'es-CO' : 'en-US', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Bogota',
  }).format(new Date(ms))
}

/** ¿Todos los horarios de la experiencia ya cerraron para esa fecha? (el calendario la muestra como «cerrada»). */
export function isDateClosed(slots: SlotOption[], date: string, nowMs: number): boolean {
  return slots.length > 0 && slots.every((s) => !isSlotOpen(date, s, nowMs))
}
