import { env } from './env.js'
import { ApiError } from './http.js'

export type PaymentStatus = 'pending_payment' | 'paid' | 'payment_failed' | 'refunded' | 'expired'

export interface BookingRow {
  id: string
  created_at: string
  status: PaymentStatus
  experience_id: string
  date: string
  slot_id: string
  duration_id: string
  adults: number
  children: number
  /** Infantes de 0 a 4 años (gratis, sin cupo); migración 20261129000000. Solo se envía si hay alguno. */
  infants?: number
  total_cop: number
  amount_due_cop: number
  lang: string
  holder_name: string
  holder_email: string
  holder_phone: string
  lodging: string
  bold_link_id: string | null
  bold_payment_url: string | null
  bold_payment_id: string | null
  /** Pasarela del link de pago (bold | wompi). Vacío = Bold. Ver `gateway.ts`. */
  pay_provider?: string | null
  paid_at: string | null
  /** Columna calculada (migración 20261029): total − pagado en línea. */
  balance_cop?: number
  /** Huella anónima del visitante (SHA-256 de la IP con sal) para limitar abusos; migración 20261029030000. */
  client_hash?: string | null
  /** Cuándo se avisó (WhatsApp) de que la reserva quedó sin pagar; migración 20261029040000. */
  abandoned_notified_at?: string | null
  /** Compra de varias actividades con un solo pago: identificador compartido por sus reservas (la primera lleva el link de Bold). Vacío = una sola actividad; migración 20261128000000. */
  group_id?: string | null
  /** Origen del anuncio (UTM, fbclid, fbp…) más ip/ua del visitante para la API de Conversiones; migración 20261030000000. */
  attribution?: Record<string, string> | null
  /** Solo ventas manuales (panel Nueva venta): origen, nombre del plan, hora y descuento. */
  source?: string | null
  /** Canal de una venta manual: "whatsapp" o "call". */
  sale_channel?: string | null
  plan_name?: string | null
  start_time?: string | null
  discount_cop?: number | null
  /** Datos que completan los avisos al equipo (vienen con `select=*`). */
  notes?: string | null
  holder_document?: string | null
  advisor_id?: string | null
  hotel_name?: string | null
  /** Quién opera la reserva (migración 20270221000000): 'regular' (capacidad habitual) o 'alternative' (operador alternativo). */
  fulfillment?: string | null
  /** Estado de la reserva (confirmed, cancelled…); viene con `select=*`. */
  booking_status?: string | null
  provider_id?: string | null
  operator_id?: string | null
}

/** PostgREST de Supabase vía fetch (sin dependencias). Solo servidor: usa la llave service_role. */
export async function rest(path: string, init: RequestInit & { prefer?: string } = {}): Promise<Response> {
  const url = env.supabaseUrl()
  const key = env.supabaseKey()
  if (!url || !key) throw new ApiError(503, 'storage_not_configured')
  const { prefer, ...rest } = init
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...rest,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      ...(prefer ? { prefer } : {}),
      ...(rest.headers ?? {}),
    },
  })
  if (!res.ok && res.status !== 409) {
    const body = await res.text().catch(() => '')
    // Reglas del inventario (control de cupos en la base): son respuestas esperadas, no fallas de la base.
    const rule = inventoryRule(body)
    if (rule) throw new ApiError(409, rule)
    console.error('[store]', path, res.status, body)
    throw new ApiError(502, 'storage_error')
  }
  return res
}

/** Códigos con los que la base rechaza una venta que no cabe en el inventario (ver migración 20261208000000). */
export const INVENTORY_RULES = ['sold_out', 'turn_required', 'turn_not_available'] as const

/** Código de una regla del inventario en el cuerpo de error de PostgREST (o null si es otro error). */
export function inventoryRule(body: string): (typeof INVENTORY_RULES)[number] | null {
  try {
    const msg = String((JSON.parse(body) as { message?: unknown }).message ?? '').trim()
    return (INVENTORY_RULES as readonly string[]).includes(msg) ? (msg as (typeof INVENTORY_RULES)[number]) : null
  } catch {
    return null
  }
}

export type NewBooking = Omit<BookingRow, 'id' | 'created_at' | 'paid_at' | 'bold_link_id' | 'bold_payment_url' | 'bold_payment_id' | 'balance_cop'>

export async function insertBooking(row: NewBooking): Promise<BookingRow> {
  const post = async (body: NewBooking) =>
    ((await (await rest('bookings', { method: 'POST', body: JSON.stringify(body), prefer: 'return=representation' })).json()) as BookingRow[])[0]!
  try {
    return await post(row)
  } catch (e) {
    // Si alguna columna opcional aún no existe (migración pendiente), la reserva se crea igual sin ella.
    // Una compra de varias actividades NO puede degradar: sin la columna group_id se cobraría una suma que ninguna reserva respalda.
    if (e instanceof ApiError && e.code === 'storage_error' && !row.group_id && !row.infants && (row.client_hash !== undefined || row.attribution !== undefined)) {
      try {
        const withoutAttribution = { ...row }
        delete withoutAttribution.attribution
        return await post(withoutAttribution)
      } catch {
        const bare = { ...row }
        delete bare.attribution
        delete bare.client_hash
        return await post(bare)
      }
    }
    throw e
  }
}

/**
 * Cuántas reservas (hasta `limit`) coinciden desde `sinceIso`. Si la consulta falla devuelve 0: un fallo de la base de
 * datos no debe impedir que un cliente real reserve.
 */
export async function countRecentBookings(
  filter: { column: 'client_hash' | 'holder_email' | 'holder_phone'; value: string; onlyPending?: boolean },
  sinceIso: string,
  limit: number,
): Promise<number> {
  try {
    // Las reservas de una misma compra con varias actividades cuentan una sola vez: solo la primera lleva el link de pago.
    const status = filter.onlyPending ? '&status=eq.pending_payment&or=(group_id.is.null,bold_link_id.not.is.null)' : ''
    const q = `bookings?select=id&${filter.column}=eq.${encodeURIComponent(filter.value)}&created_at=gte.${encodeURIComponent(sinceIso)}${status}&limit=${limit}`
    return ((await (await rest(q)).json()) as unknown[]).length
  } catch {
    return 0
  }
}

export async function getBooking(id: string): Promise<BookingRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const res = await rest(`bookings?id=eq.${id}&select=*`)
  return ((await res.json()) as BookingRow[])[0] ?? null
}

export async function updateBooking(id: string, patch: Partial<BookingRow>): Promise<BookingRow | null> {
  const res = await rest(`bookings?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(patch), prefer: 'return=representation' })
  return ((await res.json()) as BookingRow[])[0] ?? null
}

/**
 * Pasa una reserva a «pagada» SOLO si todavía está sin pagar (pendiente, con el link vencido o con un primer intento rechazado: el link de Bold se puede reintentar). Devuelve `null` si ya no lo estaba
 * (por ejemplo, el aviso de Bold llegó justo antes): así una confirmación manual nunca pisa ni duplica la del webhook.
 */
export async function markPaidIfUnpaid(id: string, patch: { paid_at: string; bold_payment_id?: string }): Promise<BookingRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const res = await rest(`bookings?id=eq.${id}&status=in.(pending_payment,expired,payment_failed)`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'paid', ...patch }),
    prefer: 'return=representation',
  })
  return ((await res.json()) as BookingRow[])[0] ?? null
}

/**
 * Pasa una reserva a «pagada» SOLO si todavía no lo está, en una sola operación de la base. Es lo que usa el aviso de Bold: si llegan dos
 * avisos casi a la vez (Bold repite los avisos), solo el primero cambia la fila y recibe la reserva; el segundo recibe `null` y NO debe
 * volver a enviar correos, WhatsApp ni conversiones. A diferencia de `markPaidIfUnpaid`, acepta cualquier estado que no sea «pagada».
 */
export async function markPaidOnce(id: string, patch: { paid_at: string; bold_payment_id?: string | null }): Promise<BookingRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const res = await rest(`bookings?id=eq.${id}&status=neq.paid`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'paid', ...patch }),
    prefer: 'return=representation',
  })
  const rows = (await res.json().catch(() => [])) as BookingRow[]
  return Array.isArray(rows) ? (rows[0] ?? null) : null
}

/**
 * Reservas con link de Bold que siguen sin figurar como pagadas y son lo bastante nuevas para que el link pueda haberse pagado:
 * entre `minAgeMs` (le damos tiempo al aviso normal de Bold) y `maxAgeMs` de antigüedad. Solo las nuestras (tienen `bold_link_id`).
 */
export async function listUnconfirmedLinks(minAgeMs: number, maxAgeMs: number, limit: number, now = Date.now()): Promise<BookingRow[]> {
  const newest = encodeURIComponent(new Date(now - minAgeMs).toISOString())
  const oldest = encodeURIComponent(new Date(now - maxAgeMs).toISOString())
  const res = await rest(
    `bookings?select=*&status=in.(pending_payment,expired,payment_failed)&bold_link_id=not.is.null&created_at=lte.${newest}&created_at=gt.${oldest}&order=created_at.desc&limit=${limit}`,
  )
  const rows = (await res.json().catch(() => null)) as unknown
  return Array.isArray(rows) ? (rows as BookingRow[]) : []
}

/**
 * Aclara en el libro de pagos cómo se confirmó el cobro en línea (el disparador lo marca «webhook_bold_firmado», que sería falso si lo
 * confirmó una persona o la consulta a Bold). Mejor esfuerzo: nunca lanza.
 */
export async function annotateOnlinePayment(bookingId: string, fields: { verification_result: string; note: string }): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) return
  try {
    await rest(`payments?booking_id=eq.${bookingId}&kind=eq.online`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: JSON.stringify({ verification_result: fields.verification_result, note: fields.note.slice(0, 500) }),
    })
  } catch (e) {
    console.error('[store] no se pudo anotar cómo se confirmó el pago', e)
  }
}

/** Registra el evento de Bold. Devuelve `false` si ya se había procesado (idempotencia por id de evento). */
export async function recordEvent(eventId: string, bookingId: string | null, type: string, payload: unknown): Promise<boolean> {
  const res = await rest('booking_events', {
    method: 'POST',
    body: JSON.stringify({ event_id: eventId, booking_id: bookingId, type, payload }),
    prefer: 'return=minimal',
  })
  return res.status !== 409
}

/** Margen sobre la duración del link de Bold antes de dar la reserva por vencida (la tarea corre cada 5 min). */
const EXPIRE_MARGIN_MS = 5 * 60_000

/** Reservas sin pago creadas antes de este instante: el link de Bold ya venció (duración del link + margen). */
export const staleCutoffIso = (now = Date.now(), minutes = env.expireAfterMinutes()): string =>
  new Date(now - minutes * 60_000 - EXPIRE_MARGIN_MS).toISOString()

/** Marca como `expired` las reservas que nunca se pagaron. Devuelve las filas actualizadas. */
export async function expireStaleBookings(now = Date.now()): Promise<BookingRow[]> {
  const cutoff = encodeURIComponent(staleCutoffIso(now))
  const res = await rest(`bookings?status=eq.pending_payment&created_at=lt.${cutoff}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'expired' }),
    prefer: 'return=representation',
  })
  return (await res.json()) as BookingRow[]
}

/**
 * Cupos libres por fecha y horario de una experiencia (solo los horarios con capacidad configurada): `{ "2026-11-20": { "17:30": 5 } }`.
 * Si la migración del inventario aún no está aplicada o la base no responde devuelve `null` (sin límites conocidos): la base sigue
 * protegiendo contra la sobreventa al guardar la reserva.
 */
export async function publicAvailability(experienceId: string, from: string, to: string): Promise<Record<string, Record<string, number>> | null> {
  try {
    const res = await rest('rpc/public_availability', { method: 'POST', body: JSON.stringify({ p_experience: experienceId, p_from: from, p_to: to }) })
    const data = (await res.json()) as unknown
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, Record<string, number>>) : null
  } catch (e) {
    console.error('[store] no se pudo leer la disponibilidad', e)
    return null
  }
}

/** Reservas en orden cronológico (para reconstruir la hoja de Google desde Supabase). */
export async function listBookings(limit: number, offset: number): Promise<BookingRow[]> {
  const res = await rest(`bookings?select=*&order=created_at.asc&limit=${limit}&offset=${offset}`)
  return (await res.json()) as BookingRow[]
}

/**
 * Reclama (de forma atómica) las reservas sin pagar con entre `minAgeMs` y `maxAgeMs` de antigüedad a las que aún no se
 * les avisó, y las marca como avisadas. Solo devuelve las que acaba de reclamar: dos ejecuciones nunca avisan la misma.
 * Si la migración aún no está aplicada (columna inexistente) devuelve [] y no avisa a nadie.
 */
export async function claimAbandonedBookings(minAgeMs: number, maxAgeMs: number, now = Date.now()): Promise<BookingRow[]> {
  try {
    const newest = encodeURIComponent(new Date(now - minAgeMs).toISOString())
    const oldest = encodeURIComponent(new Date(now - maxAgeMs).toISOString())
    const res = await rest(
      `bookings?status=eq.pending_payment&abandoned_notified_at=is.null&or=(group_id.is.null,bold_link_id.not.is.null)&created_at=lte.${newest}&created_at=gt.${oldest}`,
      { method: 'PATCH', body: JSON.stringify({ abandoned_notified_at: new Date(now).toISOString() }), prefer: 'return=representation' },
    )
    return (await res.json()) as BookingRow[]
  } catch {
    return []
  }
}

/**
 * Un pago aprobado por Bold cuyo monto no coincide con el cobrado NO confirma la reserva, pero tampoco se pierde: queda en el
 * ledger como pago "pendiente de verificación" para revisión manual. Idempotente por evento (`source_key`).
 * Nunca lanza: si la migración del dashboard aún no está aplicada, el webhook sigue funcionando como antes.
 */
export async function recordUnverifiedPayment(booking: BookingRow, eventId: string, paymentId: string | null, reportedAmount: number, expectedAmount = booking.amount_due_cop): Promise<void> {
  try {
    await rest('payments', {
      method: 'POST',
      prefer: 'return=minimal',
      body: JSON.stringify({
        booking_id: booking.id,
        kind: 'manual',
        status: 'pending_verification',
        amount_cop: reportedAmount,
        method: 'bold',
        provider_txn_id: paymentId,
        verification_result: 'monto_distinto',
        error: `Bold aprobó $${reportedAmount} y se esperaba $${expectedAmount}`,
        source: 'webhook',
        source_key: `bold:${eventId}`,
      }),
    })
  } catch (e) {
    console.error('[store] no se pudo registrar el pago para verificación', e)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Clientes que dejaron sus datos y no llegaron a pagar (tabla booking_leads, migración 20261127000000)
// ---------------------------------------------------------------------------------------------------------------------

export interface LeadItem {
  experience_id: string
  date: string
  slot_id: string
  duration_id: string
  adults: number
  children: number
  infants?: number
  total_cop: number
}

export interface LeadRow {
  id: string
  created_at: string
  updated_at: string
  status: 'open' | 'contacted' | 'discarded' | 'checkout' | 'paid'
  items: LeadItem[]
  summary: string
  activity_date: string | null
  total_cop: number
  lang: string
  holder_name: string
  holder_email: string
  holder_phone: string
  lodging: string
  attribution?: Record<string, string> | null
  client_hash?: string | null
  reminded_at?: string | null
}

export type NewLead = Pick<LeadRow, 'id' | 'items' | 'summary' | 'activity_date' | 'total_cop' | 'lang' | 'holder_name' | 'holder_email' | 'holder_phone' | 'lodging' | 'attribution' | 'client_hash'>

/**
 * Guarda (o actualiza, si la web reenvía la misma solicitud) un cliente que llegó al resumen. No envía `status` ni `reminded_at`: así un
 * reenvío nunca devuelve a «abierto» a quien ya contactó el equipo, ni provoca otro aviso.
 */
export async function upsertLead(lead: NewLead): Promise<void> {
  await rest('booking_leads?on_conflict=id', { method: 'POST', body: JSON.stringify(lead), prefer: 'resolution=merge-duplicates,return=minimal' })
}

/** Solicitudes nuevas desde una huella (para limitar abusos). Si la consulta falla devuelve 0: nunca se pierde un cliente real. */
export async function countRecentLeads(clientHash: string, sinceIso: string, limit: number): Promise<number> {
  try {
    const q = `booking_leads?select=id&client_hash=eq.${encodeURIComponent(clientHash)}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=${limit}`
    return ((await (await rest(q)).json()) as unknown[]).length
  } catch {
    return 0
  }
}

/**
 * Reclama (de forma atómica) los clientes que dejaron sus datos y siguen sin avanzar: sin actividad desde hace `idleMs`, no más viejos que
 * `maxAgeMs`, con la actividad aún por venir y sin aviso previo. Los marca como avisados y devuelve solo los que acaba de reclamar, así
 * dos ejecuciones nunca avisan al mismo. Si la migración aún no está aplicada devuelve [].
 */
export async function claimLeadsToRemind(idleMs: number, maxAgeMs: number, today: string, now = Date.now()): Promise<LeadRow[]> {
  try {
    const idle = encodeURIComponent(new Date(now - idleMs).toISOString())
    const oldest = encodeURIComponent(new Date(now - maxAgeMs).toISOString())
    const res = await rest(
      `booking_leads?status=eq.open&reminded_at=is.null&updated_at=lte.${idle}&created_at=gt.${oldest}&activity_date=gte.${today}`,
      { method: 'PATCH', body: JSON.stringify({ reminded_at: new Date(now).toISOString() }), prefer: 'return=representation' },
    )
    const rows = (await res.json()) as unknown
    return Array.isArray(rows) ? (rows as LeadRow[]) : []
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Potenciales de Superchat con recordatorio programado (columnas auto_remind y reminder_sent_at, migración 20261203000000)
// ---------------------------------------------------------------------------------------------------------------------

export interface ProspectReminderRow {
  id: string
  holder_name: string
  holder_phone: string
  wa_username: string | null
  plan: string
  plan_date: string | null
  pax: number | null
  followup_date: string
  /** El asesor dueño del potencial: solo a él le llega el aviso (o a los administradores si no tiene). */
  owner_id?: string | null
}

/**
 * Reclama (de forma atómica) los potenciales abiertos con envío automático cuyo día de recordatorio ya llegó (hoy o atrasado, por si la
 * tarea estuvo caída) y aún sin enviar, y los marca como enviados. Solo devuelve los que acaba de reclamar: dos ejecuciones nunca envían
 * lo mismo. Si la migración aún no está aplicada devuelve [].
 */
export async function claimProspectReminders(today: string, now = Date.now()): Promise<ProspectReminderRow[]> {
  try {
    const res = await rest(
      `prospects?status=eq.open&auto_remind=eq.true&reminder_sent_at=is.null&followup_date=lte.${today}&select=id,holder_name,holder_phone,wa_username,plan,plan_date,pax,followup_date,owner_id`,
      { method: 'PATCH', body: JSON.stringify({ reminder_sent_at: new Date(now).toISOString() }), prefer: 'return=representation' },
    )
    const rows = (await res.json()) as unknown
    return Array.isArray(rows) ? (rows as ProspectReminderRow[]) : []
  } catch {
    return []
  }
}
