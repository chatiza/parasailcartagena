import type { Tone } from '../labels'
import { timeLabel } from '../format'
import { experienceById } from '../../config/experiences'

/**
 * Control de disponibilidad (inventario centralizado): tipos y reglas de presentación compartidas por el panel de disponibilidad, la
 * pantalla «Disponibilidad» del administrador / asesores y «Nueva venta». Las cuentas las hace la base (availability_board): aquí solo se muestran.
 */

/** Productos con inventario, en el orden en que los nombra el negocio. */
export const PRODUCTS = ['parasail'] as const
export type ProductId = (typeof PRODUCTS)[number]
export const PRODUCT_LABEL: Record<string, string> = { parasail: 'Parasail' }
export const productLabel = (id: string): string => PRODUCT_LABEL[id] ?? id

/** Un horario de un día en el tablero del administrador o de un asesor. `providers` es el TOTAL de los proveedores (nunca el de cada uno). */
export interface AdminSlot {
  experience_id: string
  date: string
  turn: string
  /** null = sin control de cupo (no se configuró capacidad). */
  capacity: number | null
  overridden: boolean
  override_reason: string | null
  /** Personas de reservas de la empresa ya confirmadas. */
  company: number
  company_n: number
  /** Personas de reservas web con el pago en curso (retienen el cupo 45 minutos). */
  held: number
  providers: number
  available: number | null
  over: number
}

/** Un horario de un día en el tablero de un usuario de disponibilidad: lo suyo y el resto de canales externos en total. */
export interface OwnSlot {
  experience_id: string
  date: string
  turn: string
  capacity: number | null
  /** Reservas de la empresa (confirmadas y pagos en curso). */
  company: number
  mine: number
  others: number
  available: number | null
}

export interface Board<S> {
  from: string
  to: string
  role: string
  products: string[]
  slots: S[]
  unassigned: { experience_id: string; date: string; pax: number; bookings: number }[]
}

/** Color de un cupo: agotado (rojo), pocos (ámbar), con espacio (verde), sin control (gris). */
export function seatTone(available: number | null, capacity: number | null): Tone {
  if (available === null || capacity === null) return 'neutral'
  if (available <= 0) return 'danger'
  if (available <= Math.max(2, Math.ceil(capacity * 0.2))) return 'warning'
  return 'success'
}

/** «5 libres», «Agotado», «Sin límite». */
export function seatText(available: number | null, capacity: number | null): string {
  if (available === null || capacity === null) return 'Sin límite'
  if (available <= 0) return 'Agotado'
  return `${available} ${available === 1 ? 'libre' : 'libres'}`
}

export const turnLabel = (turn: string): string => timeLabel(turn) || turn

/**
 * Hora de salida de una reserva, con la MISMA regla de la base (inventory_slot_time + inventory_turn), para que la lista de una salida
 * cuadre con su número de cupos: la salida de la web → su hora; la venta manual → su hora escrita. Si esa hora no es un horario activo y el
 * producto tiene UNO solo, cuenta en ese. `turns`: horarios activos del producto.
 */
const WEB_SLOT_TIME: Record<string, Record<string, string>> = {
  // Horarios de la web de Parasail (id → 'HH:MM'), iguales a los de la base (inventory_slot_time).
  parasail: { morning_0900: '09:00', morning_1100: '11:00', afternoon_1400: '14:00', afternoon_1600: '16:00' },
}
export function bookingTurn(b: { experience_id: string; slot_id: string | null; start_time?: string | null }, turns: readonly string[]): string | null {
  const t = b.slot_id === 'manual' ? (b.start_time ?? null) : (WEB_SLOT_TIME[b.experience_id]?.[b.slot_id ?? ''] ?? null)
  if (t !== null && turns.includes(t)) return t
  return turns.length === 1 ? turns[0]! : t
}

/**
 * Cupos ya ocupados de una salida, sin importar quién los vendió: nuestras reservas más lo que registraron los aliados (para el
 * guía: lo suyo y lo de los demás). Es lo que «salió» cuando la salida ya pasó.
 */
export function soldSeats(s: AdminSlot | OwnSlot): number {
  return Math.max(0, s.company + ('mine' in s ? s.mine + s.others : s.providers))
}

/** Hora de recogida de una salida, si la web la define (p. ej. sale 6:15 p. m., recoge 5:30 p. m.). Vacío si no hay recogida aparte. */
export function pickupTime(experienceId: string, turn: string | null): string {
  const slot = turn ? experienceById(experienceId as never)?.slots.find((s) => s.startTime === turn) : undefined
  return slot?.pickupTime ? timeLabel(slot.pickupTime) : ''
}

/** Enlace a Google Maps para buscar el hotel de recogida (Cartagena). */
export const mapsLink = (place: string): string => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place}, Cartagena de Indias`)}`

/** Primera letra en mayúscula («lun, 9 de nov» → «Lun, 9 de nov»); `capitalize` de CSS pondría «De» y «Nov». */
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** Agrupa los horarios por fecha (en orden) y, dentro de cada fecha, por producto. */
export function byDate<S extends { date: string; experience_id: string; turn: string }>(slots: S[]): { date: string; products: { id: string; slots: S[] }[] }[] {
  const out: { date: string; products: { id: string; slots: S[] }[] }[] = []
  for (const s of [...slots].sort((a, b) => a.date.localeCompare(b.date) || PRODUCTS.indexOf(a.experience_id as ProductId) - PRODUCTS.indexOf(b.experience_id as ProductId) || a.turn.localeCompare(b.turn))) {
    let d = out.at(-1)
    if (!d || d.date !== s.date) out.push((d = { date: s.date, products: [] }))
    let p = d.products.at(-1)
    if (!p || p.id !== s.experience_id) d.products.push((p = { id: s.experience_id, slots: [] }))
    p.slots.push(s)
  }
  return out
}

/** Productos ordenados como los nombra el negocio. */
export const sortProducts = (ids: readonly string[]): string[] => [...ids].sort((a, b) => PRODUCTS.indexOf(a as ProductId) - PRODUCTS.indexOf(b as ProductId))

/**
 * Nombre corto para mostrar (regla: «nombre apellido»). Con dos nombres y dos apellidos («Ana María Pérez Gómez») queda el primer
 * nombre y el primer apellido («Ana Pérez»). Las partículas de los apellidos van con el apellido («Juan Carlos de la Cruz Rojas» →
 * «Juan de la Cruz»). Con 3 palabras o menos no se sabe qué es nombre y qué apellido, así que se deja igual. Solo cambia lo que se
 * MUESTRA: la búsqueda sigue usando el nombre completo.
 */
const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'da', 'di', 'van', 'von', 'san'])
export function shortName(full: string | null | undefined): string {
  const words = (full ?? '').trim().split(/\s+/).filter(Boolean)
  // Agrupa cada partícula con la palabra que le sigue: «de los Santos» cuenta como un solo apellido.
  const parts: string[] = []
  let pending: string[] = []
  for (const w of words) {
    if (PARTICLES.has(w.toLowerCase())) pending.push(w)
    else {
      parts.push([...pending, w].join(' '))
      pending = []
    }
  }
  if (pending.length) parts.push(pending.join(' '))
  if (parts.length < 4) return words.join(' ')
  return `${parts[0]} ${parts[2]}`
}

/**
 * REGLA DE CIERRE: cada salida se cierra 30 minutos después de su hora (hora de Colombia). La de 5:30 a. m. cierra a las
 * 6:00 a. m.: después ya no se registran ventas para ese día en esa salida. La base aplica la misma regla
 * (inventory_turn_closes_at); esto solo la muestra.
 */
export const TURN_CLOSES_AFTER_MIN = 30
export function turnClosesAtMs(date: string, turn: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const t = /^(\d{1,2}):(\d{2})$/.exec(turn)
  if (!d || !t) return null
  // Colombia no tiene horario de verano: siempre UTC−5.
  return Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]) + 5, Number(t[2]) + TURN_CLOSES_AFTER_MIN)
}
export function turnClosed(date: string, turn: string, nowMs = Date.now()): boolean {
  const at = turnClosesAtMs(date, turn)
  return at !== null && nowMs >= at
}
