import { experienceById } from '../../src/config/experiences.js'
import { env } from './env.js'
import { rest } from './store.js'

/**
 * Hoja de respaldo de UN producto para su proveedor (Marine Parasail, el parasail): copia de solo lectura de todas las reservas de ese producto
 * que entran al sistema (web pagadas y ventas manuales) y de las ventas que registran los aliados en «Control de disponibilidad».
 * La consume el Apps Script `google-apps-script/RespaldoProveedor.gs`, que la pide cada 15 minutos (`GET /api/provider-sheet`).
 * Supabase sigue siendo la fuente de verdad: aquí solo se LEE.
 *
 * Mismos datos que ve el «admin del operador» en su panel: cliente, celular, personas, alojamiento, dinero y asistencia.
 * NO salen el correo, el documento, las notas internas, las comisiones ni datos de pago de Bold.
 */

export const SHEET_PRODUCTS = ['parasail'] as const
export type SheetProduct = (typeof SHEET_PRODUCTS)[number]
export const isSheetProduct = (v: string): v is SheetProduct => (SHEET_PRODUCTS as readonly string[]).includes(v)

/** Secreto de la hoja de cada producto (PROVIDER_SHEET_SECRET_PARASAIL). Menos de 24 caracteres = no configurado. */
export function sheetSecret(product: SheetProduct): string | undefined {
  const v = env.providerSheetSecret(product)
  return v && v.length >= 24 ? v : undefined
}

const PRODUCT_NAMES: Record<SheetProduct, string> = { parasail: 'Parasail' }

/** Estado que se muestra en la hoja (el Apps Script le pone el texto y el color). */
export type SheetState =
  | 'confirmed' | 'rescheduled' | 'reschedule_requested' | 'pending' | 'completed' | 'attended' | 'no_show' | 'cancelled' | 'refunded'

export interface SheetBooking {
  id: string
  state: SheetState
  date: string
  original_date: string | null
  time: string
  customer: string
  phone: string
  adults: number
  children: number
  infants: number
  pax: number
  lodging: string
  pickup_time: string
  channel: string
  payable_cop: number
  paid_cop: number
  balance_cop: number
  attendance: string
  created_at: string
  updated_at: string
}

export interface SheetPartnerSale {
  id: string
  state: 'active' | 'voided'
  date: string
  time: string
  units: number
  customer: string
  lodging: string
  contact: string
  seller: string
  note: string
  created_at: string
}

export interface ProviderSnapshot {
  product: SheetProduct
  product_name: string
  generated_at: string
  bookings: SheetBooking[]
  partner_sales: SheetPartnerSale[]
}

/* ------------------------------------------------------------------ transformaciones (puras, con pruebas) */

export interface RawBooking {
  id: string; created_at: string; updated_at?: string | null; status: string; source?: string | null; sale_channel?: string | null
  date: string; original_date?: string | null; slot_id?: string | null; start_time?: string | null
  adults?: number | null; children?: number | null; infants?: number | null; total_cop?: number | null; discount_cop?: number | null
  holder_name?: string | null; holder_phone?: string | null; lodging?: string | null; hotel_name?: string | null
  booking_status?: string | null; attendance_status?: string | null
}
export interface RawFinance { booking_id: string; received_cop?: number | null; refunded_cop?: number | null }
export interface RawPickup { booking_id: string; pickup_time?: string | null }
export interface RawMovement {
  id: string; created_at: string; created_by?: string | null; activity_date: string; turn: string; units: number
  kind: string; corrects_id?: string | null; customer_name?: string | null; note?: string | null
}
export interface RawContact { movement_id: string; lodging?: string | null; contact?: string | null }

/** "05:30" → "5:30 a. m." (vacío si no es una hora). */
export function hourLabel(hhmm: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
  if (!m) return ''
  const h = Number(m[1])
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'p. m.' : 'a. m.'}`
}

/** Horarios antiguos de la web (antes de tener hora exacta): se muestran en español. */
const LEGACY_SLOTS: Record<string, string> = { morning: 'Mañana', afternoon: 'Tarde', sunset: 'Atardecer', night: 'Noche' }

/** Hora de salida: la de la venta manual o, si no, la del horario de la web. */
function startOf(product: SheetProduct, b: RawBooking): string {
  if (b.start_time) return hourLabel(b.start_time)
  const slot = experienceById(product)?.slots.find((s) => s.id === b.slot_id)
  if (slot) return hourLabel(slot.startTime)
  return LEGACY_SLOTS[b.slot_id ?? ''] ?? (b.slot_id ?? '')
}

export function stateOf(b: Pick<RawBooking, 'status' | 'booking_status' | 'attendance_status'>): SheetState {
  if (b.status === 'refunded') return 'refunded'
  switch (b.booking_status) {
    case 'cancelled': return 'cancelled'
    case 'rescheduled': return 'rescheduled'
    case 'reschedule_requested': return 'reschedule_requested'
    case 'pending_confirmation': return 'pending'
    case 'completed': return b.attendance_status === 'attended' ? 'attended' : b.attendance_status === 'no_show' ? 'no_show' : 'completed'
    default: return 'confirmed'
  }
}

const ATTENDANCE: Record<string, string> = { pending: 'Pendiente', attended: 'Asistió', no_show: 'No llegó', incident: 'Novedad' }

function channelOf(b: RawBooking): string {
  if (b.source === 'web') return 'Web (pago en línea)'
  if (b.source === 'import') return 'Importada'
  return b.sale_channel === 'call' ? 'Llamada' : 'WhatsApp'
}

const n = (v: number | null | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/**
 * ¿Es una reserva real? Las de la web solo cuentan si se pagaron (o se pagaron y luego se reembolsaron); los links sin pagar, vencidos o
 * rechazados no son reservas. Las ventas manuales e importadas cuentan siempre (canceladas incluidas, para que el respaldo las muestre).
 */
export const isRealBooking = (b: Pick<RawBooking, 'source' | 'status'>): boolean =>
  b.source !== 'web' ? true : b.status === 'paid' || b.status === 'refunded'

export function toSheetBooking(product: SheetProduct, b: RawBooking, fin?: RawFinance, pickup?: RawPickup): SheetBooking {
  const state = stateOf(b)
  const payable = Math.max(n(b.total_cop) - n(b.discount_cop), 0)
  const paid = Math.max(n(fin?.received_cop) - n(fin?.refunded_cop), 0)
  const closed = state === 'cancelled' || state === 'refunded'
  return {
    id: b.id,
    state,
    date: b.date,
    original_date: b.original_date && b.original_date !== b.date ? b.original_date : null,
    time: startOf(product, b),
    customer: (b.holder_name ?? '').trim(),
    phone: (b.holder_phone ?? '').trim(),
    adults: n(b.adults),
    children: n(b.children),
    infants: n(b.infants),
    pax: n(b.adults) + n(b.children),
    lodging: (b.lodging ?? '').trim() || (b.hotel_name ?? '').trim(),
    pickup_time: hourLabel(pickup?.pickup_time),
    channel: channelOf(b),
    payable_cop: payable,
    paid_cop: paid,
    // Una cancelada o reembolsada no tiene saldo por cobrar.
    balance_cop: closed ? 0 : Math.max(payable - paid, 0),
    attendance: ATTENDANCE[b.attendance_status ?? 'pending'] ?? 'Pendiente',
    created_at: b.created_at,
    updated_at: b.updated_at ?? b.created_at,
  }
}

/**
 * Ventas de los aliados (inventory_movements): cada venta con sus cupos NETOS (venta + ajustes que la corrigen). Una venta corregida a 0
 * se conserva como «anulada» para que el respaldo no la pierda.
 */
export function toPartnerSales(movements: RawMovement[], contacts: RawContact[], sellers: Map<string, string>): SheetPartnerSale[] {
  const adjust = new Map<string, number>()
  for (const m of movements) if (m.kind === 'adjustment' && m.corrects_id) adjust.set(m.corrects_id, (adjust.get(m.corrects_id) ?? 0) + n(m.units))
  const contactOf = new Map(contacts.map((c) => [c.movement_id, c]))
  return movements
    .filter((m) => m.kind === 'sale')
    .map((m) => {
      const units = Math.max(n(m.units) + (adjust.get(m.id) ?? 0), 0)
      const c = contactOf.get(m.id)
      return {
        id: m.id,
        state: units > 0 ? ('active' as const) : ('voided' as const),
        date: m.activity_date,
        time: hourLabel(m.turn),
        units,
        customer: (m.customer_name ?? '').trim(),
        lodging: (c?.lodging ?? '').trim(),
        contact: (c?.contact ?? '').trim(),
        seller: (m.created_by && sellers.get(m.created_by)) || '',
        note: (m.note ?? '').trim(),
        created_at: m.created_at,
      }
    })
}

const byDateDesc = <T extends { date: string; time: string; created_at: string }>(a: T, b: T): number =>
  b.date.localeCompare(a.date) || a.time.localeCompare(b.time) || a.created_at.localeCompare(b.created_at)

/* ------------------------------------------------------------------ lectura de la base (solo GET) */

const PAGE = 1000
const CHUNK = 100

/** Lee todas las filas de una consulta en páginas de 1000 (el máximo que entrega Supabase por respuesta). */
async function readAll<T>(path: string): Promise<T[]> {
  const out: T[] = []
  for (let offset = 0; ; offset += PAGE) {
    const rows = (await (await rest(`${path}&limit=${PAGE}&offset=${offset}`)).json()) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** Lee por lotes de identificadores (`col=in.(…)`) para no armar URLs gigantes. */
async function readByIds<T>(table: string, select: string, col: string, ids: string[]): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK)
    out.push(...(await readAll<T>(`${table}?select=${select}&${col}=in.(${part.join(',')})`)))
  }
  return out
}

const BOOKING_COLS =
  'id,created_at,updated_at,status,source,sale_channel,date,original_date,slot_id,start_time,adults,children,infants,total_cop,discount_cop,holder_name,holder_phone,lodging,hotel_name,booking_status,attendance_status'

export async function buildProviderSnapshot(product: SheetProduct, now = new Date()): Promise<ProviderSnapshot> {
  const [raw, alternative] = await Promise.all([
    readAll<RawBooking>(`bookings?select=${BOOKING_COLS}&experience_id=eq.${product}&order=created_at.asc`),
    // Las reservas con operador alternativo no las opera el proveedor de la hoja: no se le muestran. Sin la migración, ninguna.
    readAll<{ id: string }>(`bookings?select=id&experience_id=eq.${product}&fulfillment=eq.alternative&order=created_at.asc`).catch(() => [] as { id: string }[]),
  ])
  const skip = new Set(alternative.map((b) => b.id))
  const bookings = raw.filter((b) => isRealBooking(b) && !skip.has(b.id))
  const ids = bookings.map((b) => b.id)
  const [finance, pickups, movements] = await Promise.all([
    readByIds<RawFinance>('booking_finance_def', 'booking_id,received_cop,refunded_cop', 'booking_id', ids),
    readByIds<RawPickup>('booking_pickups', 'booking_id,pickup_time', 'booking_id', ids).catch(() => [] as RawPickup[]), // tabla opcional (rol conductor)
    readAll<RawMovement>(
      `inventory_movements?select=id,created_at,created_by,activity_date,turn,units,kind,corrects_id,customer_name,note&experience_id=eq.${product}&order=created_at.asc`,
    ),
  ])
  const saleIds = movements.filter((m) => m.kind === 'sale').map((m) => m.id)
  const sellerIds = [...new Set(movements.map((m) => m.created_by).filter((v): v is string => !!v))]
  const [contacts, staff] = await Promise.all([
    readByIds<RawContact>('inventory_sale_contacts', 'movement_id,lodging,contact', 'movement_id', saleIds).catch(() => [] as RawContact[]),
    readByIds<{ user_id: string; full_name: string | null }>('staff', 'user_id,full_name', 'user_id', sellerIds),
  ])
  const finOf = new Map(finance.map((f) => [f.booking_id, f]))
  const pickOf = new Map(pickups.map((p) => [p.booking_id, p]))
  const sellers = new Map(staff.map((s) => [s.user_id, (s.full_name ?? '').trim()]))
  return {
    product,
    product_name: PRODUCT_NAMES[product],
    generated_at: now.toISOString(),
    bookings: bookings.map((b) => toSheetBooking(product, b, finOf.get(b.id), pickOf.get(b.id))).sort(byDateDesc),
    partner_sales: toPartnerSales(movements, contacts, sellers).sort(byDateDesc),
  }
}
