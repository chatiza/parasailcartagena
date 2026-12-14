import { experienceById } from '../../../src/config/experiences.js'
import { ApiError, json } from '../http.js'
import { samePhone } from '../pending.js'
import { rest, type BookingRow } from '../store.js'
import { isIsoDate } from './lists.js'
import { requireRole, type Session } from './session.js'

/** Una reserva sin pagar de la web retiene su cupo 45 minutos: en ese tiempo el cliente puede estar pagando ahora mismo. */
const PAYING_WINDOW_MS = 45 * 60_000

/** Lo único que ve el asesor de una reserva que ya existe: sin nombre, correo ni dinero (el celular lo acaba de escribir él). */
export interface SaleTwin {
  /** Referencia corta, como en el panel (primeras 8 letras del id). */
  ref: string
  /** «web», «whatsapp» o «call». */
  channel: string
  /** `true` pagada o confirmada; `false` el cliente está pagando en la web en este momento (link abierto). */
  paid: boolean
  pax: number
  /** Hora de la venta manual (HH:MM), si la tiene. */
  time: string | null
}

/**
 * Antes de guardar una venta manual: ¿ese celular ya tiene esa actividad ese día? (pagada en la web, venta manual o cotización, sin anular;
 * o una compra web en curso). Lo pide «Nueva venta» para avisar al asesor y evitar registrar dos veces la misma venta. Solo avisa: la venta se
 * puede guardar igual (puede ser otro grupo con el mismo celular).
 *
 * Los asesores no leen todas las reservas (RLS), así que la consulta va con la llave de servicio y devuelve solo lo mínimo (`SaleTwin`).
 */
export async function saleDuplicates(session: Session, p: URLSearchParams, now = Date.now()): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const phone = (p.get('phone') ?? '').trim()
  const digits = phone.replace(/\D/g, '')
  const experience = p.get('experience') ?? ''
  const date = p.get('date')
  if (digits.length < 7 || digits.length > 15) throw new ApiError(400, 'phone')
  if (!experienceById(experience as never)) throw new ApiError(400, 'experience')
  if (!isIsoDate(date)) throw new ApiError(400, 'date')

  const res = await rest(
    `bookings?select=id,holder_phone,status,booking_status,sale_channel,adults,children,start_time,created_at&experience_id=eq.${encodeURIComponent(experience)}&date=eq.${date}&booking_status=neq.cancelled&status=in.(paid,pending_payment)&order=created_at.asc&limit=500`,
  )
  const found = (await res.json().catch(() => [])) as unknown
  const twins: SaleTwin[] = (Array.isArray(found) ? (found as BookingRow[]) : [])
    .filter((r) => samePhone(r.holder_phone, phone))
    // Un intento web sin pagar solo cuenta mientras su link sigue abierto: después ya no es una venta.
    .filter((r) => r.status === 'paid' || now - Date.parse(r.created_at) < PAYING_WINDOW_MS)
    .map((r) => ({
      ref: r.id.slice(0, 8).toUpperCase(),
      channel: r.sale_channel ?? 'web',
      paid: r.status === 'paid',
      pax: (r.adults ?? 0) + (r.children ?? 0),
      time: r.start_time ?? null,
    }))
  return json({ rows: twins })
}
