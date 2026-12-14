import { env } from './env.js'
import { getGroup } from './groups.js'
import { rest, type BookingRow } from './store.js'
import type { CheckoutInput } from './validate.js'

// Un mismo cliente que vuelve a reservar sin haber pagado su intento anterior (se salió de Bold, el link falló, recargó la página…).
// Antes cada clic en «Pagar y reservar» creaba otra reserva: el panel la mostraba doble, el intento viejo retenía su cupo 45 minutos y a
// los 10 minutos le pedía «completa tu pago» aunque ya hubiera pagado el nuevo. Aquí vive la regla única para reconocer esos intentos.

/** Para reusar un link de Bold debe quedarle al menos este tiempo: si no, el cliente no alcanzaría a pagar y se crea uno nuevo. */
export const MIN_LINK_LEFT_MS = 10 * 60_000

/** Las reservas pendientes retienen su cupo 45 minutos (`inventory_holds`): más atrás no hay nada que reusar ni que liberar. */
const LOOKBACK_MS = 45 * 60_000

const digitsOf = (s: string | null | undefined): string => (s ?? '').replace(/\D/g, '')

/**
 * ¿Es el mismo celular? La web lo guarda como «+57 3001234567» y una venta manual como «+573001234567» o «3001234567»: se comparan los
 * dígitos, y si uno no trae el indicativo, el más corto debe ser el final del otro (mínimo 7 dígitos, para no confundir números cortos).
 */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = digitsOf(a)
  const y = digitsOf(b)
  if (!x || !y) return false
  if (x === y) return true
  const [short, long] = x.length < y.length ? [x, y] : [y, x]
  return short.length >= 7 && long.endsWith(short)
}

/**
 * Uno por celular, el más reciente: si un mismo cliente quedó varias veces en «Sin pagar» (registros de antes de unificarlos, o actividades
 * distintas), recibe un solo recordatorio por WhatsApp y el asesor un solo aviso. Los demás ya quedaron marcados como avisados.
 */
export function onePerPhone<T extends { holder_phone: string; updated_at?: string }>(rows: T[]): T[] {
  const kept: T[] = []
  for (const r of [...rows].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))) {
    if (!kept.some((k) => samePhone(k.holder_phone, r.holder_phone))) kept.push(r)
  }
  return kept
}

/** Una compra sin pagar: la reserva que lleva el link de Bold (`lead`) y todas las de su compra (`rows`, incluida ella). */
export interface PendingPurchase {
  lead: BookingRow
  rows: BookingRow[]
}

/** Agrupa reservas pendientes por compra (mismo `group_id`, o la reserva suelta). La primera de cada compra es la que lleva el link. */
function toPurchases(rows: BookingRow[]): PendingPurchase[] {
  const byKey = new Map<string, BookingRow[]>()
  for (const r of rows) {
    const key = r.group_id ?? r.id
    byKey.set(key, [...(byKey.get(key) ?? []), r])
  }
  return [...byKey.values()].map((list) => {
    const sorted = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at))
    return { lead: sorted.find((r) => r.bold_link_id) ?? sorted[0]!, rows: sorted }
  })
}

/**
 * Compras sin pagar de este celular de los últimos 45 minutos (las que aún retienen cupo), la más reciente primero. Si la base falla
 * devuelve []: no poder mirar nunca debe impedir que un cliente reserve (se crea la reserva como siempre).
 */
export async function findPendingPurchases(phone: string, now = Date.now()): Promise<PendingPurchase[]> {
  try {
    const since = encodeURIComponent(new Date(now - LOOKBACK_MS).toISOString())
    const res = await rest(
      `bookings?select=*&status=eq.pending_payment&holder_phone=eq.${encodeURIComponent(phone)}&created_at=gte.${since}&order=created_at.desc&limit=20`,
    )
    const rows = (await res.json().catch(() => null)) as unknown
    if (!Array.isArray(rows)) return []
    return toPurchases((rows as BookingRow[]).filter((r) => r && typeof r.id === 'string' && typeof r.created_at === 'string')).sort((a, b) =>
      b.lead.created_at.localeCompare(a.lead.created_at),
    )
  } catch {
    return []
  }
}

/** Tiempo que le queda al link de Bold de una compra (dura EXPIRE_AFTER_MINUTES desde que se creó la reserva). */
export const linkTimeLeftMs = (lead: BookingRow, now = Date.now()): number =>
  Date.parse(lead.created_at) + env.expireAfterMinutes() * 60_000 - now

/**
 * ¿Es exactamente la misma compra? Mismas actividades (producto, fecha, horario, duración, personas y precio) y mismos datos del titular.
 * Si algo cambió (otra fecha, una persona más, corrigió el correo) NO se reusa: se cobraría o se registraría algo distinto a lo pedido.
 */
export function isSamePurchase(p: PendingPurchase, input: CheckoutInput): boolean {
  if (p.rows.length !== input.items.length) return false
  const h = input.holder
  const holderSame = p.rows.every(
    (r) => r.holder_name === h.fullName && r.holder_email === h.email && r.holder_phone === h.phone && r.lodging === h.lodging && r.lang === input.lang,
  )
  if (!holderSame) return false
  const left = [...p.rows]
  for (const i of input.items) {
    const at = left.findIndex(
      (r) =>
        r.experience_id === i.experience.id &&
        r.date === i.date &&
        r.slot_id === i.slotId &&
        r.duration_id === i.durationId &&
        r.adults === i.adults &&
        r.children === i.children &&
        (r.infants ?? 0) === i.infants &&
        r.total_cop === i.total,
    )
    if (at < 0) return false
    left.splice(at, 1)
  }
  return true
}

/** ¿La compra pendiente incluye alguna de estas actividades el mismo día? Entonces la nueva compra la reemplaza. */
export const overlapsPurchase = (p: PendingPurchase, items: CheckoutInput['items']): boolean =>
  p.rows.some((r) => items.some((i) => r.experience_id === i.experience.id && r.date === i.date))

/**
 * Compra pendiente que se puede devolver tal cual (mismo link de Bold): idéntica a la pedida, con su link y con tiempo para pagar.
 * Las del carrito se reconocen igual: el link es de toda la compra.
 */
export function reusablePurchase(purchases: PendingPurchase[], input: CheckoutInput, now = Date.now()): PendingPurchase | null {
  return (
    purchases.find(
      (p) => !!p.lead.bold_link_id && !!p.lead.bold_payment_url && linkTimeLeftMs(p.lead, now) >= MIN_LINK_LEFT_MS && isSamePurchase(p, input),
    ) ?? null
  )
}

/**
 * Da por vencidas (sin cobro) las reservas sin pagar indicadas y deja la razón en sus Observaciones. Solo cambia las que siguen pendientes
 * (si justo se pagó una, el pago gana). Libera su cupo de inmediato y ya no recibirán «completa tu pago». Si después llegara un pago de su
 * link, el aviso de Bold igual la confirma (como cualquier pago tardío). Devuelve las filas que cambió. Mejor esfuerzo: nunca lanza.
 */
export async function retireBookings(ids: string[], reason: string): Promise<BookingRow[]> {
  const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id))
  if (!valid.length) return []
  try {
    const res = await rest(`bookings?id=in.(${valid.join(',')})&status=eq.pending_payment`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'expired', notes: reason.slice(0, 500) }),
      prefer: 'return=representation',
    })
    const rows = (await res.json().catch(() => [])) as unknown
    return Array.isArray(rows) ? (rows as BookingRow[]) : []
  } catch (e) {
    console.error('[pending] no se pudieron dar por vencidas las reservas reemplazadas', e)
    return []
  }
}

/** Texto corto de una reserva para las Observaciones del panel (las primeras 8 letras del id, como se ve en el panel). */
const shortId = (id: string): string => id.slice(0, 8).toUpperCase()

export const replacedNote = (): string =>
  'Reemplazada: el cliente volvió a reservar con el mismo celular sin pagar esta (se salió del pago o cambió algo). No es una venta: su nueva reserva es la que vale.'

export const alreadyPaidNote = (paidId: string): string =>
  `No se le pidió completar el pago: el mismo celular ya tiene esta actividad pagada ese día (reserva ${shortId(paidId)}). No es una venta.`

/**
 * Solo cuenta como «ya pagó» una venta registrada desde 2 horas antes del intento sin pagar en adelante (volvió a reservar y pagó, un asesor
 * la registró a mano, o pagó y luego reservó otra vez por error). Una compra de hace días de la misma actividad puede ser un grupo aparte que
 * ahora agrega personas: a esa se le sigue recordando el pago como siempre.
 */
export const TWIN_WINDOW_MS = 2 * 60 * 60_000

/**
 * Reserva pagada (web, venta manual o cotización; no anulada) del mismo celular con alguna de las actividades de esta compra el mismo día.
 * Se compara el celular por sus dígitos (`samePhone`) porque la web y el panel lo guardan distinto. `null` si no hay ninguna.
 */
export async function paidTwinOf(group: BookingRow[]): Promise<BookingRow | null> {
  const phone = group[0]?.holder_phone
  if (!phone) return null
  const own = new Set(group.map((r) => r.id))
  const firstAt = Math.min(...group.map((r) => Date.parse(r.created_at)).filter(Number.isFinite))
  const since = Number.isFinite(firstAt) ? `&created_at=gte.${encodeURIComponent(new Date(firstAt - TWIN_WINDOW_MS).toISOString())}` : ''
  const days = [...new Map(group.map((r) => [`${r.experience_id}|${r.date}`, r])).values()]
  for (const r of days) {
    const res = await rest(
      `bookings?select=id,holder_phone,status,booking_status&experience_id=eq.${encodeURIComponent(r.experience_id)}&date=eq.${encodeURIComponent(r.date)}&status=eq.paid&booking_status=neq.cancelled${since}&limit=500`,
    )
    const rows = (await res.json().catch(() => null)) as unknown
    if (!Array.isArray(rows)) continue
    const twin = (rows as BookingRow[]).find((x) => !own.has(x.id) && samePhone(x.holder_phone, phone))
    if (twin) return twin
  }
  return null
}

/**
 * Separa las compras sin pagar a las que toca recordarles el pago de las que NO: si el mismo celular ya pagó esa actividad ese día, el
 * recordatorio («completa tu pago» al cliente y «venta sin pago» al asesor) llevaría a cobrarle dos veces. Esas se dan por vencidas con la
 * razón en Observaciones. Si algo falla al revisar una compra, se avisa como siempre (nunca se pierde un recordatorio por un error).
 */
export async function splitAlreadyPaid(claimed: BookingRow[]): Promise<{ notify: BookingRow[]; skipped: BookingRow[] }> {
  const notify: BookingRow[] = []
  const skipped: BookingRow[] = []
  for (const b of claimed) {
    try {
      const group = await getGroup(b)
      const twin = await paidTwinOf(group)
      if (!twin) {
        notify.push(b)
        continue
      }
      skipped.push(...(await retireBookings(group.map((r) => r.id), alreadyPaidNote(twin.id))))
    } catch {
      notify.push(b)
    }
  }
  return { notify, skipped }
}
