import { useMemo, useState, type ReactNode } from 'react'
import { AtSign, CalendarDays, CheckCircle2, ChevronRight, ClipboardList, History as HistoryIcon, Inbox, LogOut, MapPin, MessageCircle, Minus, Pencil, Phone, Plus, Settings2, SlidersHorizontal, Sun, Trash2, UserX, Wallet } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, useDebounced, useQuery } from '../hooks'
import { addDays, day, longDay, money, relativeDay, stamp, timeLabel, todayIso, waLink } from '../format'
import { Badge, Button, Card, Empty, ErrorState, Field, FilterBar, Kpi, Loading, Modal, Notice, Page as PageWidth, SearchInput, StatusBadge, TextInput, cx } from '../ui'
import { greetingFor, bogotaMinutes } from '../home/model'
import { BrandCard, Ring } from '../home/Portada'
import { Count, useNow } from '../home/motion'
import { Mascot } from '../../components/brand/Mascot'
import { DateField } from '../../components/DateField'
import { CapacityModal } from '../pages/Availability'
import { cap, mapsLink, shortName, turnClosed, pickupTime, productLabel, seatText, seatTone, sortProducts, turnLabel, type Board, type OwnSlot } from './model'
import { AvailabilityPaymentModal, usePendingPayments } from './PaymentModal'
import { HotelChoice, WhatsAppField, contactToWa, emptyWa, useHotelNames, waToContact, waValid, type WaValue } from './ContactFields'
import { ProductTabs, SeatCell, SeatsGrid, SeatsLegend, SlotSheet, WeekPager, capacityText, slotKey, useNoShows, useSeatsWeek } from './SeatsBoard'

/* Secciones del panel «Control de disponibilidad». Todo se lee con el JWT del usuario: la base solo entrega sus productos autorizados. */

const REFRESH = 30_000

interface Profile {
  full_name: string
  email: string | null
  created_at: string
  products: { experience_id: string; turns: string[] }[]
  last_update: string | null
  /** Nivel: seller (vendedor: solo lo suyo), guide (guía: todo lo de sus productos), operator (admin del operador: + capacidad). */
  level?: 'seller' | 'guide' | 'operator'
}
interface Bk {
  id: string; date: string; experience_id: string; slot_id: string; start_time: string | null; turn: string | null; plan_name: string | null
  holder_name: string; holder_phone: string; adults: number; children: number; infants: number; pax: number
  booking_status: string; attendance_status: string; payable_cop: number; paid_cop: number; balance_cop: number; created_at: string
  /** Hotel o alojamiento de recogida (null si no se indicó). */
  lodging: string | null
}
interface Mv {
  id: string; created_at: string; experience_id: string; activity_date: string; turn: string; units: number; kind: 'sale' | 'adjustment'; corrects_id: string | null; note: string | null; net_units: number | null; customer_name: string | null
  /** Hotel y contacto (WhatsApp o usuario) que el proveedor anotó; vienen de otra tabla (se pueden editar). */
  lodging?: string | null; contact?: string | null
  /** Solo en ventas de OTROS vendedores (las ven el guía y el admin del operador): quién la vendió. */
  seller?: string | null
  /** ¿El cliente salió o no se presentó? (viene de otra tabla; sin marcar = null). */
  attendance?: SaleStatus | null
}
type SaleStatus = 'attended' | 'no_show'
/** Cómo se llama la asistencia en una venta de un aliado (no hay «incidencia»: o salió o no llegó). */
const SALE_ATTENDANCE = {
  attended: { label: 'Salió', tone: 'success' },
  no_show: { label: 'No se presentó', tone: 'danger' },
} as const

/**
 * La marca «salió / no se presentó» de las ventas que se ven (otra consulta, por sus ids). Si falla, las ventas se ven igual, sin marcar.
 * `ready` es falso mientras la base no tenga dónde guardarla (falta aplicar el SQL): entonces ni se ofrecen los botones.
 */
function useSaleAttendance(sales: Mv[]) {
  const ids = sales.filter((m) => m.kind === 'sale').map((m) => m.id).sort().join(',')
  const r = useQuery<Page<{ movement_id: string; status: SaleStatus }>>(ids ? 'sale-attendance' : null, { ids, size: 100 }, { refreshMs: REFRESH })
  const by = useMemo(() => new Map((r.data?.rows ?? []).map((x) => [x.movement_id, x.status])), [r.data])
  return { mark: (list: Mv[]): Mv[] => list.map((m) => ({ ...m, attendance: by.get(m.id) ?? null })), reload: r.reload, ready: r.error?.code !== 'migration_pending' }
}
/** ¿Ve todo lo de sus productos (reservas de Parasail Cartagena y ventas de todos)? Guía y admin del operador; el vendedor no. */
const seesAll = (p: Profile | null | undefined): boolean => !!p && (p.level ?? 'guide') !== 'seller'
interface PartnerSale { id: string; created_at: string; experience_id: string; activity_date: string; turn: string; units: number; customer_name: string | null; lodging: string | null; contact: string | null; note: string | null; seller: string | null; mine: boolean }
/** Ventas de los DEMÁS vendedores de sus productos (guía y admin del operador), con la forma de una venta propia (solo lectura). */
function usePartnerSales(enabled: boolean, from: string, to: string, product?: string, q?: string): Mv[] {
  const r = useQuery<Page<PartnerSale>>(enabled ? 'partner-sales' : null, { from, to, others: 1, experience: product || undefined, q: q || undefined, size: 100 }, { refreshMs: REFRESH })
  return (r.data?.rows ?? []).map((x) => ({ id: x.id, created_at: x.created_at, experience_id: x.experience_id, activity_date: x.activity_date, turn: x.turn, units: x.units, kind: 'sale' as const, corrects_id: null, note: x.note, net_units: x.units, customer_name: x.customer_name, lodging: x.lodging, contact: x.contact, seller: x.seller ?? 'otro vendedor' }))
}
const saleBadge = (m: Mv): string => (m.seller ? `Venta de ${shortName(m.seller).split(' ')[0]}` : 'Tu venta')
interface SaleContact { movement_id: string; lodging: string | null; contact: string | null }

/**
 * Agrega a cada venta el hotel y el contacto que el proveedor anotó (otra consulta, por los ids de las ventas que se ven).
 * Si esa consulta falla, las ventas se ven igual, sin esos dos datos.
 */
function useWithContacts(q: ReturnType<typeof useQuery<Page<Mv>>>) {
  const ids = (q.data?.rows ?? []).filter((m) => m.kind === 'sale').map((m) => m.id).join(',')
  const c = useQuery<Page<SaleContact>>(ids ? 'my-sale-contacts' : null, { ids, size: 100 }, { refreshMs: REFRESH })
  const data = useMemo(() => {
    if (!q.data) return q.data
    const by = new Map((c.data?.rows ?? []).map((x) => [x.movement_id, x]))
    return { ...q.data, rows: q.data.rows.map((m) => ({ ...m, lodging: by.get(m.id)?.lodging ?? null, contact: by.get(m.id)?.contact ?? null })) }
  }, [q.data, c.data])
  return { ...q, data, reload: () => { q.reload(); c.reload() } }
}

/** Contacto del cliente: si es un número, enlace a WhatsApp; si es un usuario (@…), solo el texto. */
function ContactLine({ contact }: { contact: string }) {
  const wa = /^[+\d\s().-]+$/.test(contact) ? waLink(contact) : null
  return wa ? (
    <a href={wa} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-emerald-50 px-3 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100">
      <MessageCircle className="size-4" aria-hidden /> {contact}
    </a>
  ) : (
    <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-sky-50 px-3 text-sm font-bold text-sky-800 ring-1 ring-sky-200">
      <AtSign className="size-4" aria-hidden /> {contact.replace(/^@/, '')}
    </span>
  )
}

const useProfile = () => useQuery<Profile>('availability-profile')

/** Las ventas que el proveedor registró por su cuenta (solo nombre del cliente y cupos), en un rango de fechas de la actividad. */
function useOwnSales(from: string, to: string, product?: string, q?: string) {
  return useWithContacts(useQuery<Page<Mv>>('my-movements', { from, to, kind: 'sale', experience: product || undefined, q: q || undefined, size: 100 }, { refreshMs: REFRESH }))
}

/** Una lista: las reservas de Parasail Cartagena (completas) y las ventas propias (nombre y cupos), por día y salida. */
type Entry = { kind: 'company'; b: Bk } | { kind: 'own'; m: Mv }
function mergeEntries(company: Bk[], own: Mv[]): Entry[] {
  const key = (e: Entry) => (e.kind === 'company' ? `${e.b.date}|${e.b.turn ?? e.b.start_time ?? '99'}|0|${e.b.holder_name}` : `${e.m.activity_date}|${e.m.turn}|1|${e.m.customer_name ?? ''}`)
  return [...company.map((b) => ({ kind: 'company' as const, b })), ...own.filter((m) => (m.net_units ?? 0) > 0).map((m) => ({ kind: 'own' as const, m }))].sort((a, b) => key(a).localeCompare(key(b)))
}

/** ¿Salió o no se presentó? en una venta de un aliado. Solo desde el día de la actividad. La puede marcar quien la vendió y el guía. */
function SaleAttendance({ m, onDone }: { m: Mv; onDone: () => void }) {
  const act = useAction(async (status: string) => {
    await api.rpc('availability_set_sale_attendance', { p_id: m.id, p_status: status })
    onDone()
  })
  if (m.activity_date > todayIso()) return null
  const current = m.attendance ?? 'pending'
  const opts = [
    { v: 'pending', label: 'Sin marcar', on: 'bg-slate-700 text-white ring-slate-700' },
    { v: 'attended', label: 'Salió', on: 'bg-emerald-600 text-white ring-emerald-600', icon: CheckCircle2 },
    { v: 'no_show', label: 'No se presentó', on: 'bg-coral-strong text-white ring-coral-strong', icon: UserX },
  ] as const
  return (
    <div>
      {/* Cada botón toma el ancho de su texto (+ el sobrante repartido): «No se presentó» cabe en una línea en el celular. */}
      <div role="group" aria-label={`¿Salió ${m.customer_name ? shortName(m.customer_name) : 'el cliente'}?`} className="flex gap-1.5">
        {opts.map((o) => {
          const on = current === o.v
          return (
            <button key={o.v} type="button" aria-pressed={on} disabled={act.busy} onClick={() => !on && void act.run(o.v)} className={cx('inline-flex min-h-11 flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 text-center text-xs font-extrabold ring-1 ring-inset transition disabled:opacity-40', on ? o.on : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50')}>
              {'icon' in o && <o.icon className="size-4 shrink-0" aria-hidden />} {o.label}
            </button>
          )
        })}
      </div>
      {m.attendance === 'no_show' && <p className="mt-1 text-xs font-semibold text-slate-500">Sigue contando como vendida: el cupo se ocupó.</p>}
      {act.error && <p className="mt-1 text-xs font-bold text-coral-dark" role="alert">{act.error}</p>}
    </div>
  )
}

/**
 * Venta propia: el nombre del cliente, los cupos y si salió o no se presentó (no hay teléfono ni dinero). Compacta. Si es del propio vendedor,
 * «Editar cupos» (el cliente agregó o quitó personas) y «Eliminar».
 */
function OwnSaleCard({ m, onEdit, onDelete, onMarked }: { m: Mv; onEdit?: (m: Mv) => void; onDelete?: (m: Mv) => void; onMarked?: () => void }) {
  const canDelete = !!onDelete && !m.seller
  const canEdit = !!onEdit && !m.seller
  // «¿Salió?» solo desde el día de la actividad (antes, SaleAttendance no pinta nada).
  const canMark = !!onMarked && m.activity_date <= todayIso()
  return (
    // Columna: si la tarjeta queda más alta que su contenido (la grilla iguala las alturas), los botones bajan al pie.
    <li className="flex flex-col gap-2.5 rounded-2xl bg-white p-3 shadow-card ring-1 ring-amber-200">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-extrabold text-ink" title={m.customer_name ?? undefined}>{m.customer_name ? shortName(m.customer_name) : 'Sin nombre'}</p>
          <p className="text-xs text-slate-600"><b className="text-navy">{productLabel(m.experience_id)}</b> · {turnLabel(m.turn)} · <b className="tabular-nums text-ink">{m.net_units}</b> {m.net_units === 1 ? 'cupo' : 'cupos'}</p>
        </div>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={m.seller ? 'info' : 'warning'}>{saleBadge(m)}</Badge>
          {m.attendance && <StatusBadge dict={SALE_ATTENDANCE} value={m.attendance} />}
        </span>
      </div>
      {m.lodging && (
        <p className="flex items-center gap-1.5 rounded-xl bg-sand/60 px-2.5 py-1.5 text-sm">
          <MapPin className="size-4 shrink-0 text-coral-strong" aria-hidden />
          <span className="min-w-0 flex-1 truncate"><span className="text-[11px] font-bold uppercase text-slate-500">Hotel </span><b className="text-ink">{m.lodging}</b></span>
          <a href={mapsLink(m.lodging)} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-extrabold text-deep underline">Mapa</a>
        </p>
      )}
      {m.contact && <div><ContactLine contact={m.contact} /></div>}
      {(canMark || canDelete || canEdit) && (
        <div className="mt-auto space-y-2">
          {canMark && <SaleAttendance m={m} onDone={onMarked!} />}
          {(canEdit || canDelete) && (
            <div className="flex justify-end gap-1">
              {canEdit && (
                <button type="button" onClick={() => onEdit!(m)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-extrabold text-deep transition hover:bg-sea-50">
                  <Pencil className="size-4" aria-hidden /> Editar cupos
                </button>
              )}
              {canDelete && (
                <button type="button" onClick={() => onDelete!(m)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-extrabold text-rose-700 transition hover:bg-rose-50">
                  <Trash2 className="size-4" aria-hidden /> Eliminar
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  )
}
const timeOf = (b: Pick<Bk, 'turn' | 'start_time'>): string => (b.turn ? turnLabel(b.turn) : b.start_time ? timeLabel(b.start_time) : 'Sin hora')

const TONE_BG = { success: 'bg-emerald-50 text-emerald-800 ring-emerald-200', warning: 'bg-amber-50 text-amber-900 ring-amber-200', danger: 'bg-rose-50 text-rose-800 ring-rose-200', neutral: 'bg-slate-50 text-slate-600 ring-slate-200', info: 'bg-sky-50 text-sky-800 ring-sky-200' } as const

function NoProducts() {
  return <Notice tone="warning">Aún no tienes productos asignados. Pídele al administrador que te autorice los productos que manejas.</Notice>
}

/** Para «Registrar unidades vendidas» con producto, fecha y salida ya elegidos: «parasail_2026-11-11_1730». */
const registerKey = (x: Pick<OwnSlot, 'experience_id' | 'date' | 'turn'>) => `${x.experience_id}_${x.date}_${x.turn.replace(':', '')}`
const parseRegisterKey = (id: string | undefined): { product: string; date: string; turn: string } | null => {
  const m = /^(parasail)_(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})$/.exec(id ?? '')
  return m ? { product: m[1]!, date: m[2]!, turn: `${m[3]}:${m[4]}` } : null
}

// ============================================================================================================
// 1. Inicio
// ============================================================================================================
export function Home({ name }: { name: string }) {
  const { go } = useAdmin()
  const today = todayIso()
  const tomorrow = addDays(today, 1)
  const now = useNow()
  const profile = useProfile()
  // Hoy y mañana en una sola consulta: si la salida de hoy ya cerró, lo útil es ver cuántos cupos quedan mañana.
  const board = useQuery<Board<OwnSlot>>('availability-board', { from: today, to: tomorrow }, { refreshMs: REFRESH })
  const all = seesAll(profile.data)
  const todays = useQuery<Page<Bk>>(profile.data && all ? 'availability-bookings' : null, { from: today, to: today, size: 100 }, { refreshMs: REFRESH })
  const ownToday = useOwnSales(today, today)
  const othersToday = usePartnerSales(!!profile.data && all, today, today)
  const saleMarks = useSaleAttendance([...(ownToday.data?.rows ?? []), ...othersToday])
  const todayEntries = mergeEntries(todays.data?.rows ?? [], saleMarks.mark([...(ownToday.data?.rows ?? []), ...othersToday]))
  const next = useQuery<Page<Bk>>('availability-bookings', { from: tomorrow, to: addDays(today, 30), size: 100 }, { refreshMs: REFRESH })
  const products = sortProducts(profile.data?.products.map((p) => p.experience_id) ?? [])
  const [picked, setPicked] = useState<OwnSlot | null>(null)
  const upcoming = useMemo(() => {
    const out = new Map<string, { date: string; product: string; n: number; pax: number }>()
    for (const b of next.data?.rows ?? []) {
      const k = `${b.date}|${b.experience_id}`
      const e = out.get(k) ?? { date: b.date, product: b.experience_id, n: 0, pax: 0 }
      e.n++
      e.pax += b.pax
      out.set(k, e)
    }
    return [...out.values()].sort((a, b) => a.date.localeCompare(b.date))
  }, [next.data])

  // Cifras del día (solo operación: nada de dinero).
  const slots = board.data?.slots ?? []
  const todaySlots = slots.filter((s) => s.date === today)
  const openToday = todaySlots.filter((s) => !turnClosed(s.date, s.turn, now))
  const freeOf = (list: OwnSlot[]) => (list.some((s) => s.capacity !== null) ? list.reduce((n, s) => n + (s.capacity === null ? 0 : Math.max(s.available ?? 0, 0)), 0) : null)
  const noShows = useNoShows(todaySlots.length > openToday.length)
  const freeToday = freeOf(openToday)
  const freeTomorrow = freeOf(slots.filter((s) => s.date === tomorrow))
  const companyToday = todays.data?.rows ?? []
  const paxToday = companyToday.reduce((n, b) => n + b.pax, 0) + (ownToday.data?.rows ?? []).reduce((n, m) => n + Math.max(m.net_units ?? 0, 0), 0)
  const marked = companyToday.filter((b) => b.attendance_status !== 'pending').length
  const upcomingN = upcoming.reduce((n, u) => n + u.n, 0)
  const line = !todays.data
    ? 'Preparando tu día…'
    : todayEntries.length > 0
      ? `Hoy: ${todayEntries.length} ${todayEntries.length === 1 ? 'reserva' : 'reservas'} · ${paxToday} ${paxToday === 1 ? 'persona' : 'personas'}`
      : 'Hoy no hay reservas de tus productos. ¡Día tranquilo!'

  // Por producto: las salidas de hoy y las de mañana.
  const byProduct = products
    .map((id) => ({ id, today: todaySlots.filter((s) => s.experience_id === id), tomorrow: slots.filter((s) => s.experience_id === id && s.date === tomorrow) }))
    .filter((p) => p.today.length + p.tomorrow.length > 0)

  return (
    <div className="space-y-5 lg:space-y-6">
      {/* Bienvenida, como en el Inicio de los asesores: saludo según la hora, el día en una frase y sus productos. */}
      <section aria-label="Bienvenida" className="waves waves-navy relative overflow-hidden rounded-[1.75rem] bg-[linear-gradient(120deg,#00365a_0%,#00456f_40%,#015ca2_100%)] p-5 shadow-card sm:p-7">
        <Mascot name="sol" className="absolute -bottom-px right-3 w-28 sm:right-8 sm:w-48" />
        <span className="ribbon ribbon-sun inline-flex items-center gap-1.5 !px-6 !py-1 text-sm">
          <Sun className="size-4" aria-hidden /> Tu día en Parasail Cartagena
        </span>
        <h1 className="mt-3 max-w-[16ch] font-brand text-3xl leading-tight text-white drop-shadow-sm sm:max-w-none sm:text-5xl">{greetingFor(bogotaMinutes(now))}, {name.trim().split(/\s+/)[0]}!</h1>
        <p className="mt-3 inline-block max-w-[calc(100%-6rem)] rounded-2xl bg-cream px-4 py-2 text-sm font-extrabold text-navy sm:max-w-none sm:text-base">{line}</p>
        {products.length > 0 && (
          <div className="mt-3 flex max-w-[calc(100%-6rem)] flex-wrap gap-1.5 sm:max-w-none" aria-label="Productos autorizados">
            {products.map((p) => <span key={p} className="rounded-full bg-white/90 px-3 py-1 text-xs font-extrabold text-navy">{productLabel(p)}</span>)}
          </div>
        )}
      </section>
      {profile.data && products.length === 0 && <NoProducts />}

      {/* Cifras grandes: cada una lleva a su sección. */}
      {/* Cifras con el «sticker» del panel (las mismas del Resumen): etiquetas cortas para que las 4 midan igual en el celular. */}
      {products.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi color="sea" label="Libres hoy" onClick={() => go('disponibilidad')}
            value={todaySlots.length > 0 && openToday.length === 0 ? 'Ya salió' : freeToday === null ? '—' : <Count value={freeToday} />}
            hint={todaySlots.length > 0 && openToday.length === 0 ? 'Mira mañana' : 'Salidas que faltan'} />
          <Kpi color="sun" label="Reservas hoy" onClick={() => go('reservas')}
            value={<Count value={todayEntries.length} />} hint={`${paxToday} ${paxToday === 1 ? 'persona' : 'personas'}`} />
          <Kpi color="palm" label="Libres mañana" onClick={() => go('disponibilidad')}
            value={freeTomorrow === null ? '—' : <Count value={freeTomorrow} />} hint={cap(day(tomorrow, false))} />
          <Kpi color="bubble" label="Próximos 30 días" onClick={() => go('reservas')}
            value={<Count value={upcomingN} />} hint={upcomingN === 1 ? 'reserva' : 'reservas'} />
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start lg:gap-6">
        <BrandCard title="Cupos" action={<Button small onClick={() => go('disponibilidad')}><CalendarDays className="size-4" aria-hidden /> Ver semana</Button>}>
          {board.loading && <Loading rows={2} />}
          {board.error && !board.data && <ErrorState message={board.error.message} onRetry={board.reload} />}
          {board.data && byProduct.length === 0 && products.length > 0 && <p className="text-sm font-semibold text-slate-500">Sin salidas configuradas.</p>}
          <div className="space-y-4">
            {byProduct.map((p) => {
              const turns = [...new Set([...p.today, ...p.tomorrow].map((s) => s.turn))].sort()
              const cols = { gridTemplateColumns: `4.25rem repeat(${turns.length}, minmax(0, 1fr))` }
              const cell = (list: OwnSlot[], t: string, when: string) => {
                const s = list.find((x) => x.turn === t)
                return s ? <SeatCell key={t} s={s} onPick={(x) => setPicked(x as OwnSlot)} wide={turns.length === 1} label={`${productLabel(p.id)}, ${when}${turnLabel(t)}`} noShow={noShows.get(slotKey(s))} /> : <span key={t} />
              }
              return (
                <div key={p.id}>
                  <p className="mb-2 flex items-baseline justify-between gap-2">
                    <b className="text-ink">{productLabel(p.id)}</b>
                    <span className="text-xs font-semibold text-slate-500">{capacityText([...p.today, ...p.tomorrow])}</span>
                  </p>
                  <div className="grid items-center gap-2" style={cols}>
                    <span />
                    {turns.map((t) => <span key={t} className="text-center text-xs font-extrabold text-navy">{turnLabel(t)}</span>)}
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Hoy</span>
                    {turns.map((t) => cell(p.today, t, ''))}
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Mañana</span>
                    {turns.map((t) => cell(p.tomorrow, t, 'mañana '))}
                  </div>
                </div>
              )
            })}
          </div>
          {slots.length > 0 && <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">Toca una casilla para ver el detalle o registrar una venta.</p>}
        </BrandCard>

        <BrandCard title="Reservas de hoy" pad={false} action={<Button small onClick={() => go('reservas')}><ClipboardList className="size-4" aria-hidden /> Ver todas</Button>}>
          {todays.loading && <div className="p-4"><Loading rows={2} /></div>}
          {companyToday.length > 0 && (
            <div className="flex items-center gap-4 border-b-2 border-navy/10 px-4 py-3">
              <div className="-my-3 -mr-6 origin-left scale-[0.72] sm:-mr-9"><Ring value={marked} total={companyToday.length} done={marked === companyToday.length} /></div>
              <p className="text-sm font-extrabold text-navy">
                {marked === companyToday.length ? '¡Asistencia completa!' : `Faltan ${companyToday.length - marked} por marcar asistencia`}
                <span className="block text-xs font-bold text-slate-500">Se marca en Reservas.</span>
              </p>
            </div>
          )}
          {todays.data && ownToday.data && todayEntries.length === 0 && (
            <div className="flex items-center gap-3 px-4 py-6">
              <Mascot name="sol" className="sway w-14 shrink-0" />
              <div>
                <p className="font-brand text-lg text-navy">Día libre</p>
                <p className="text-sm font-bold text-deep/80">{upcoming[0] ? `Lo próximo: ${productLabel(upcoming[0].product)} · ${day(upcoming[0].date, false)}` : 'No hay reservas en los próximos días.'}</p>
              </div>
            </div>
          )}
          {todayEntries.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {todayEntries.map((e) =>
                e.kind === 'company' ? (
                  <li key={e.b.id}>
                    <button type="button" onClick={() => go('reservas')} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-sea-50">
                      <span className="w-[4.25rem] shrink-0 text-sm font-extrabold tabular-nums text-navy sm:w-20">{timeOf(e.b)}</span>
                      <span className="min-w-0 flex-1">
                        <b className="block truncate text-sm" title={e.b.holder_name}>{shortName(e.b.holder_name)}</b>
                        <span className="text-xs text-slate-500">{productLabel(e.b.experience_id)} · {e.b.pax} {e.b.pax === 1 ? 'persona' : 'personas'}</span>
                        {e.b.lodging && <span className="block truncate text-xs font-semibold text-navy">Recogida: {e.b.lodging}{pickupTime(e.b.experience_id, e.b.turn) ? ` · ${pickupTime(e.b.experience_id, e.b.turn)}` : ''}</span>}
                      </span>
                      <StatusBadge dict={ATTENDANCE_DICT} value={e.b.attendance_status} />
                    </button>
                  </li>
                ) : (
                  <li key={e.m.id}>
                    <button type="button" onClick={() => go('reservas')} title="Ver en Reservas y marcar si salió" className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-sea-50">
                      <span className="w-[4.25rem] shrink-0 text-sm font-extrabold tabular-nums text-navy sm:w-20">{turnLabel(e.m.turn)}</span>
                      <span className="min-w-0 flex-1">
                        <b className="block truncate text-sm" title={e.m.customer_name ?? undefined}>{e.m.customer_name ? shortName(e.m.customer_name) : 'Sin nombre'}</b>
                        <span className="text-xs text-slate-500">{productLabel(e.m.experience_id)} · {e.m.net_units} {e.m.net_units === 1 ? 'cupo' : 'cupos'}</span>
                        {e.m.lodging && <span className="block truncate text-xs font-semibold text-navy">Hotel: {e.m.lodging}</span>}
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <Badge tone={e.m.seller ? 'info' : 'warning'}>{saleBadge(e.m)}</Badge>
                        {e.m.attendance && <StatusBadge dict={SALE_ATTENDANCE} value={e.m.attendance} />}
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}
        </BrandCard>
      </div>

      <BrandCard title="Próximos 30 días" pad={false}>
        {next.loading && <div className="p-4"><Loading rows={2} /></div>}
        {next.data && upcoming.length === 0 && <p className="flex items-center justify-center gap-2.5 px-4 py-6 text-sm font-semibold text-slate-500"><Inbox className="size-5 shrink-0 text-slate-400" aria-hidden /> Sin reservas por ahora</p>}
        {upcoming.length > 0 && (
          <ul className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-2 md:divide-y-0">
            {upcoming.map((u) => (
              <li key={`${u.date}${u.product}`} className="md:border-b md:border-slate-100 md:odd:border-r">
                <button type="button" onClick={() => go('reservas')} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition hover:bg-sea-50">
                  <span className="grid w-12 shrink-0 place-items-center rounded-xl bg-cream py-1 text-center leading-tight text-navy ring-1 ring-navy/10">
                    <span className="text-[10px] font-extrabold uppercase">{day(u.date, false).split(',')[0]}</span>
                    <span className="font-brand text-lg">{Number(u.date.slice(8, 10))}</span>
                  </span>
                  <span className="min-w-0 flex-1"><b>{productLabel(u.product)}</b><span className="block text-xs text-slate-500">{cap(day(u.date, false))} · {relativeDay(u.date)}</span></span>
                  <span className="text-right text-xs font-bold text-navy">{u.n} {u.n === 1 ? 'reserva' : 'reservas'}<span className="block font-semibold text-slate-500">{u.pax} {u.pax === 1 ? 'persona' : 'personas'}</span></span>
                  <ChevronRight className="size-4 shrink-0 text-slate-400" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </BrandCard>
      {picked && <SlotSheet s={picked} onClose={() => setPicked(null)} onRegister={(x) => go('registrar', registerKey(x))} />}
    </div>
  )
}

// ============================================================================================================
// 2. Disponibilidad
// ============================================================================================================
/**
 * Una fila de opciones. En el celular va en UNA sola línea que se desliza de lado (antes se partía en 2 o 3 renglones y dejaba una
 * opción sola abajo); desde tableta se ven todas.
 */
function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="-mx-2 flex w-[calc(100%+1rem)] gap-1.5 overflow-x-auto px-2 py-0.5 [scrollbar-width:none] sm:mx-0 sm:w-auto sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  )
}

function ProductChips({ products, value, onChange }: { products: string[]; value: string; onChange: (v: string) => void }) {
  if (products.length < 2) return null
  return (
    <ChipRow label="Producto">
      <Chip on={value === ''} onClick={() => onChange('')}>Todos</Chip>
      {products.map((p) => <Chip key={p} on={value === p} onClick={() => onChange(p)}>{productLabel(p)}</Chip>)}
    </ChipRow>
  )
}

function Chip({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={cx('min-h-10 shrink-0 whitespace-nowrap rounded-full px-3.5 text-sm font-extrabold ring-1 ring-inset transition disabled:opacity-40', on ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}
    >
      {children}
    </button>
  )
}

export function Seats() {
  const { go } = useAdmin()
  const profile = useProfile()
  const products = sortProducts(profile.data?.products.map((p) => p.experience_id) ?? [])
  const [chosen, setChosen] = useState('')
  const product = chosen && products.includes(chosen) ? chosen : (products[0] ?? '')
  const [start, setStart] = useState(todayIso())
  const [picked, setPicked] = useState<OwnSlot | null>(null)
  const board = useSeatsWeek(product, start)
  const slots = (board.data?.slots ?? []) as OwnSlot[]
  // Admin del operador (p. ej. Marine Parasail, Marine Parasail): cambia la capacidad y bloquea días de SUS productos, como el administrador.
  const operator = profile.data?.level === 'operator'
  const [config, setConfig] = useState(false)
  return (
    // Centrada y de ancho medio: en el computador la cuadrícula no se estira a todo el ancho (casillas enormes y vacías).
    <PageWidth width="medium" className="space-y-4">
      {profile.data && products.length === 0 && <NoProducts />}
      <ProductTabs products={products} value={product} onChange={setChosen} />
      {product && <WeekPager start={start} onChange={setStart} />}
      {board.loading && <Loading />}
      {board.error && !board.data && <ErrorState message={board.error.message} onRetry={board.reload} />}
      {slots.length > 0 && (
        <Card title={productLabel(product)} action={<span className="text-xs font-bold text-navy/65">{capacityText(slots)}</span>}>
          <SeatsGrid slots={slots} from={start} onPick={(x) => setPicked(x as OwnSlot)} />
          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
            <SeatsLegend />
            <p className="text-xs text-slate-500">Es el mismo número que ven la web, los asesores y el administrador.</p>
          </div>
        </Card>
      )}
      {operator && products.length > 0 && (
        <div className="flex justify-center">
          <Button onClick={() => setConfig(true)}><Settings2 className="size-4" aria-hidden /> Configurar cupos</Button>
        </div>
      )}
      {picked && <SlotSheet s={picked} onClose={() => setPicked(null)} onRegister={(x) => go('registrar', registerKey(x))} />}
      {config && <CapacityModal products={products} product={product} onProduct={setChosen} onClose={() => setConfig(false)} onDone={board.reload} />}
    </PageWidth>
  )
}

// ============================================================================================================
// 3. Reservas de mi empresa (solo lectura; solo la asistencia se actualiza)
// ============================================================================================================
const ATTENDANCE_DICT = {
  pending: { label: 'Pendiente', tone: 'neutral' },
  attended: { label: 'Asistió', tone: 'success' },
  no_show: { label: 'No asistió', tone: 'danger' },
  incident: { label: 'Incidencia', tone: 'warning' },
} as const

// «Próximas» trae TODO lo que viene (hasta un año, como la venta), no solo una semana: así no se esconde una reserva de fin de mes.
const BK_RANGES = [
  { id: 'upcoming', label: 'Próximas', from: 0, to: 365 },
  { id: 'today', label: 'Hoy', from: 0, to: 0 },
  { id: 'tomorrow', label: 'Mañana', from: 1, to: 1 },
  { id: 'week', label: '7 días', from: 0, to: 7 },
  // Los últimos 30 días.
  { id: 'past', label: 'Pasadas', from: -30, to: -1 },
] as const

function Attendance({ b, onDone }: { b: Bk; onDone: () => void }) {
  const before = b.date > todayIso()
  const act = useAction(async (status: string) => {
    await api.rpc('availability_set_attendance', { p_id: b.id, p_status: status })
    onDone()
  })
  const opts = [
    { v: 'pending', label: 'Pendiente', on: 'bg-slate-700 text-white ring-slate-700' },
    { v: 'attended', label: 'Asistió', on: 'bg-emerald-600 text-white ring-emerald-600', icon: CheckCircle2 },
    { v: 'no_show', label: 'No asistió', on: 'bg-coral-strong text-white ring-coral-strong', icon: UserX },
  ] as const
  // Antes del día de la actividad no se puede marcar: no se muestran botones apagados que solo ocupan lugar.
  if (before) return null
  return (
    <div>
      <div role="group" aria-label={`Asistencia de ${shortName(b.holder_name)}`} className="grid grid-cols-3 gap-1.5">
        {opts.map((o) => {
          const on = b.attendance_status === o.v
          return (
            <button
              key={o.v}
              type="button"
              aria-pressed={on}
              disabled={act.busy}
              onClick={() => !on && void act.run(o.v)}
              className={cx('inline-flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1 text-xs font-extrabold ring-1 ring-inset transition disabled:opacity-40', on ? o.on : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50')}
            >
              {'icon' in o && <o.icon className="size-4" aria-hidden />} {o.label}
            </button>
          )
        })}
      </div>
      {act.error && <p className="mt-1 text-xs font-bold text-coral-dark" role="alert">{act.error}</p>}
    </div>
  )
}

const iconBtn = 'grid size-9 shrink-0 place-items-center rounded-full ring-1 ring-inset transition active:scale-95'

/** Reserva de Parasail Cartagena, compacta: quién, qué, cuándo, dónde recoger, contacto, valores (solo consulta), pago del saldo y asistencia. */
function BookingCard({ b, onDone, pending = 0 }: { b: Bk; onDone: () => void; pending?: number }) {
  const wa = waLink(b.holder_phone)
  const pick = pickupTime(b.experience_id, b.turn)
  const [paying, setPaying] = useState(false)
  // Lo que falta, descontando los pagos que ya se registraron y esperan la aprobación del administrador.
  const due = Math.max(b.balance_cop - pending, 0)
  return (
    <li className="flex flex-col gap-2.5 rounded-2xl bg-white p-3 shadow-card ring-1 ring-sea/15">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-extrabold text-ink" title={b.holder_name}>{shortName(b.holder_name)}</p>
          <p className="text-xs text-slate-600">
            <b className="text-navy">{b.plan_name || productLabel(b.experience_id)}</b> · {timeOf(b)} · {b.pax} {b.pax === 1 ? 'persona' : 'personas'}
          </p>
        </div>
        <a href={`tel:${b.holder_phone.replace(/[^\d+]/g, '')}`} aria-label={`Llamar a ${b.holder_name}: ${b.holder_phone}`} title={b.holder_phone} className={cx(iconBtn, 'bg-sea-50 text-deep ring-deep/15')}><Phone className="size-4" aria-hidden /></a>
        {wa && <a href={wa} target="_blank" rel="noreferrer" aria-label={`WhatsApp a ${b.holder_name}`} className={cx(iconBtn, 'bg-emerald-50 text-emerald-700 ring-emerald-200')}><MessageCircle className="size-4" aria-hidden /></a>}
      </div>
      {/* Dónde recoger al cliente: el hotel que dejó en la web o que escribió el asesor en la venta manual. */}
      <p className="flex items-center gap-1.5 rounded-xl bg-sand/60 px-2.5 py-1.5 text-sm" aria-label="Recogida">
        <MapPin className="size-4 shrink-0 text-coral-strong" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {/* La etiqueta en versalitas; la hora de recogida, normal («5:30 p. m.», no «P. M.»). */}
          <span className="text-[11px] font-bold text-slate-500"><span className="uppercase">Recogida</span>{pick ? ` · ${pick}` : ''} </span>
          <b className="text-ink">{b.lodging ?? 'Sin hotel registrado'}</b>
        </span>
        {b.lodging && <a href={mapsLink(b.lodging)} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-extrabold text-deep underline">Mapa</a>}
      </p>
      {/* Los 3 valores en casillas iguales: se leen igual en todas las tarjetas, sin importar el largo de la cifra. */}
      <dl className="grid grid-cols-3 gap-1.5 text-center" aria-label="Valores (solo consulta)">
        <div className="rounded-xl bg-slate-50 px-1 py-1.5"><dt className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Valor</dt><dd className="text-sm font-extrabold tabular-nums text-ink">{money(b.payable_cop)}</dd></div>
        <div className="rounded-xl bg-slate-50 px-1 py-1.5"><dt className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Abono</dt><dd className="text-sm font-extrabold tabular-nums text-ink">{money(b.paid_cop)}</dd></div>
        <div className={cx('rounded-xl px-1 py-1.5', b.balance_cop > 0 ? 'bg-rose-50' : 'bg-slate-50')}><dt className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Saldo</dt><dd className={cx('text-sm font-extrabold tabular-nums', b.balance_cop > 0 ? 'text-coral-dark' : 'text-ink')}>{money(b.balance_cop)}</dd></div>
      </dl>
      {pending > 0 && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 ring-1 ring-amber-200">Pago por verificar: {money(pending)}. Lo aprueba el administrador.</p>}
      {/* Las acciones, al pie de la tarjeta (en la grilla las tarjetas de una fila tienen el mismo alto). */}
      {(due > 0 || b.date <= todayIso()) && (
        <div className="mt-auto space-y-2">
          {due > 0 && (
            <Button className="w-full" onClick={() => setPaying(true)}>
              <Wallet className="size-4" aria-hidden /> Registrar pago
            </Button>
          )}
          <Attendance b={b} onDone={onDone} />
        </div>
      )}
      {paying && <AvailabilityPaymentModal bookingId={b.id} name={shortName(b.holder_name)} balance={due} experienceId={b.experience_id} onClose={() => setPaying(false)} onDone={onDone} />}
    </li>
  )
}

/** Reserva ya atendida (asistió / no asistió) o de un día pasado: una fila corta; se abre para ver todo o corregir. */
function DoneRow({ e, onDone, pending = 0, onMarked }: { e: Entry; onDone: () => void; pending?: number; onMarked?: () => void }) {
  const [open, setOpen] = useState(false)
  // Una venta propia ya atendida: se abre para ver el detalle o corregir si salió o no se presentó.
  if (e.kind === 'own')
    return (
      <li className="px-3 py-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 text-left text-sm">
          <span className="w-16 shrink-0 text-xs font-bold tabular-nums text-slate-500">{turnLabel(e.m.turn)}</span>
          <span className="min-w-0 flex-1 truncate"><b>{e.m.customer_name ? shortName(e.m.customer_name) : 'Sin nombre'}</b> <span className="text-xs text-slate-500">· {productLabel(e.m.experience_id)} · {e.m.net_units} {e.m.net_units === 1 ? 'cupo' : 'cupos'}</span></span>
          {e.m.attendance ? <StatusBadge dict={SALE_ATTENDANCE} value={e.m.attendance} /> : <Badge tone={e.m.seller ? 'info' : 'warning'}>{saleBadge(e.m)}</Badge>}
          <ChevronRight className={cx('size-4 shrink-0 text-slate-400 transition', open && 'rotate-90')} aria-hidden />
        </button>
        {open && <ul className="mt-2"><OwnSaleCard m={e.m} onMarked={onMarked} /></ul>}
      </li>
    )
  const b = e.b
  return (
    <li className="px-3 py-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 text-left text-sm">
        <span className="w-16 shrink-0 text-xs font-bold tabular-nums text-slate-500">{timeOf(b)}</span>
        <span className="min-w-0 flex-1 truncate"><b>{shortName(b.holder_name)}</b> <span className="text-xs text-slate-500">· {productLabel(b.experience_id)} · {b.pax} {b.pax === 1 ? 'persona' : 'personas'}</span></span>
        <StatusBadge dict={ATTENDANCE_DICT} value={b.attendance_status} />
        <ChevronRight className={cx('size-4 shrink-0 text-slate-400 transition', open && 'rotate-90')} aria-hidden />
      </button>
      {open && <ul className="mt-2"><BookingCard b={b} pending={pending} onDone={onDone} /></ul>}
    </li>
  )
}

const entryDate = (e: Entry) => (e.kind === 'company' ? e.b.date : e.m.activity_date)
/** Ya atendida: marcada (asistió / no asistió; o, si es una venta de un aliado, salió / no se presentó) o de un día que ya pasó. */
const isDone = (e: Entry, today: string) => entryDate(e) < today || (e.kind === 'company' ? e.b.attendance_status === 'attended' || e.b.attendance_status === 'no_show' : !!e.m.attendance)

/** Agrupa por día, en orden. */
function byDay(entries: Entry[]): { date: string; items: Entry[] }[] {
  const out: { date: string; items: Entry[] }[] = []
  for (const e of entries) {
    const d = entryDate(e)
    let g = out.at(-1)
    if (!g || g.date !== d) out.push((g = { date: d, items: [] }))
    g.items.push(e)
  }
  return out
}
const paxOf = (items: Entry[]) => items.reduce((n, e) => n + (e.kind === 'company' ? e.b.pax : (e.m.net_units ?? 0)), 0)

export function Bookings() {
  const today = todayIso()
  const profile = useProfile()
  const products = sortProducts(profile.data?.products.map((p) => p.experience_id) ?? [])
  const [range, setRange] = useState<(typeof BK_RANGES)[number]['id']>('upcoming')
  const [product, setProduct] = useState('')
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const [showDone, setShowDone] = useState(false)
  const [deleting, setDeleting] = useState<Mv | null>(null)
  const [editing, setEditing] = useState<Mv | null>(null)
  const r = BK_RANGES.find((x) => x.id === range)!
  // El vendedor ve solo lo suyo; el guía y el admin del operador, además las reservas de Parasail Cartagena y las ventas de los demás vendedores.
  const all = seesAll(profile.data)
  const list = useQuery<Page<Bk>>(profile.data && all ? 'availability-bookings' : null, { from: addDays(today, r.from), to: addDays(today, r.to), experience: product || undefined, q: dq || undefined, size: 100 }, { refreshMs: REFRESH })
  const own = useOwnSales(addDays(today, r.from), addDays(today, r.to), product, dq)
  const others = usePartnerSales(!!profile.data && all, addDays(today, r.from), addDays(today, r.to), product, dq)
  const rows = list.data?.rows ?? []
  const saleMarks = useSaleAttendance([...(own.data?.rows ?? []), ...others])
  const mine = saleMarks.mark([...(own.data?.rows ?? []), ...others]).filter((m) => (m.net_units ?? 0) > 0)
  const entries = mergeEntries(rows, mine)
  const pays = usePendingPayments(rows.filter((b) => b.balance_cop > 0).map((b) => b.id))
  const reload = () => { list.reload(); pays.reload() }
  // Pendientes por día arriba; las ya atendidas (y las de días pasados) abajo, plegadas. En «Pasadas» todo es historia: se ve abierto.
  const pastRange = range === 'past'
  const pending = pastRange ? [] : entries.filter((e) => !isDone(e, today))
  const done = pastRange ? entries : entries.filter((e) => isDone(e, today))
  const doneOpen = showDone || pastRange
  return (
    <div className="space-y-4">
      {/* Fechas, producto y buscador juntos en una sola barra (la misma de las demás listas del panel). */}
      <FilterBar>
        <ChipRow label="Fechas">
          {BK_RANGES.map((x) => <Chip key={x.id} on={range === x.id} onClick={() => setRange(x.id)}>{x.label}</Chip>)}
        </ChipRow>
        {products.length > 1 && <span aria-hidden className="hidden h-7 w-0.5 rounded-full bg-navy/10 sm:block" />}
        <ProductChips products={products} value={product} onChange={setProduct} />
        <SearchInput label="Buscar por nombre, teléfono u hotel" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente u hotel" />
      </FilterBar>
      {list.loading && <Loading />}
      {list.error && !list.data && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.data && own.data && entries.length === 0 && <Empty title="Sin reservas en estas fechas" hint="Prueba con otras fechas u otro producto." />}
      {entries.length > 0 && (
        <p className="px-1 text-sm font-bold text-navy">
          {rows.length} de Parasail Cartagena · {rows.reduce((n, b) => n + b.pax, 0)} personas
          {mine.length > 0 && <> · {mine.length} {mine.length === 1 ? 'tuya' : 'tuyas'} · {mine.reduce((n, m) => n + (m.net_units ?? 0), 0)} cupos</>}
        </p>
      )}
      {byDay(pending).map((g) => (
        <section key={g.date} className="space-y-2" aria-label={cap(longDay(g.date))}>
          <h2 className="flex items-baseline justify-between gap-2 px-1">
            <span className="font-brand text-lg text-navy">{g.date === today ? 'Hoy' : g.date === addDays(today, 1) ? 'Mañana' : cap(day(g.date, false))}{g.date <= addDays(today, 1) && <span className="ml-2 text-xs font-bold text-slate-500">{cap(day(g.date, false))}</span>}</span>
            <span className="text-xs font-bold text-slate-500">{g.items.length} {g.items.length === 1 ? 'reserva' : 'reservas'} · {paxOf(g.items)} pax</span>
          </h2>
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {g.items.map((e) => (e.kind === 'company' ? <BookingCard key={e.b.id} b={e.b} pending={pays.pendingOf(e.b.id)} onDone={reload} /> : <OwnSaleCard key={e.m.id} m={e.m} onEdit={setEditing} onDelete={setDeleting} onMarked={saleMarks.ready ? saleMarks.reload : undefined} />))}
          </ul>
        </section>
      ))}
      {done.length > 0 && (
        <section className="rounded-2xl bg-white/70 ring-1 ring-slate-200">
          {!pastRange && (
            <button type="button" onClick={() => setShowDone((v) => !v)} aria-expanded={doneOpen} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left">
              <span className="font-extrabold text-slate-700">Ya atendidas <span className="text-slate-500">({done.length})</span></span>
              <ChevronRight className={cx('size-5 text-slate-400 transition', doneOpen && 'rotate-90')} aria-hidden />
            </button>
          )}
          {doneOpen && byDay(done).map((g) => (
            <div key={g.date} className="border-t border-slate-100 first:border-t-0">
              <p className="px-4 pt-2 text-xs font-extrabold uppercase tracking-wide text-slate-500">{g.date === today ? 'Hoy' : cap(day(g.date, false))}</p>
              <ul className="divide-y divide-slate-100">{g.items.map((e) => <DoneRow key={e.kind === 'company' ? e.b.id : e.m.id} e={e} pending={e.kind === 'company' ? pays.pendingOf(e.b.id) : 0} onDone={reload} onMarked={saleMarks.ready ? saleMarks.reload : undefined} />)}</ul>
            </div>
          ))}
        </section>
      )}
      {(list.data?.total ?? 0) > rows.length && <Notice>Se muestran las primeras {rows.length}. Usa la búsqueda o elige otro rango para ver las demás.</Notice>}
      {deleting && <DeleteSaleModal m={deleting} onClose={() => setDeleting(null)} onDone={own.reload} />}
      {editing && <CorrectModal m={editing} onClose={() => setEditing(null)} onDone={own.reload} />}
    </div>
  )
}

// ============================================================================================================
// 4. Registrar unidades vendidas (movimiento de inventario, NO es una venta de la empresa)
// ============================================================================================================
export function Register() {
  const { go, route } = useAdmin()
  const today = todayIso()
  const profile = useProfile()
  const products = sortProducts(profile.data?.products.map((p) => p.experience_id) ?? [])
  // Desde el detalle de una salida (Inicio o Disponibilidad) llega ya elegida: producto, fecha y hora.
  const [f, setF] = useState(() => {
    const pre = parseRegisterKey(route.id)
    return { product: pre?.product ?? '', date: pre && pre.date >= today ? pre.date : today, turn: pre?.turn ?? '', units: 1, customer: '', lodging: '', note: '' }
  })
  const [wa, setWa] = useState<WaValue>(emptyWa)
  const hotels = useHotelNames()
  const product = f.product || (products.length === 1 ? products[0]! : '')
  const turns = profile.data?.products.find((p) => p.experience_id === product)?.turns ?? []
  // Si TODAS las salidas de hoy ya cerraron (30 min después de su hora), el formulario pasa solo a mañana: sin avisos.
  const closedToday = turns.length > 0 && turns.every((t) => turnClosed(today, t))
  const minDate = closedToday ? addDays(today, 1) : today
  const date = f.date < minDate ? minDate : f.date
  const isClosed = (t: string) => turnClosed(date, t)
  const turn = (f.turn && !isClosed(f.turn) ? f.turn : '') || (turns.length === 1 && !isClosed(turns[0]!) ? turns[0]! : '')
  const board = useQuery<Board<OwnSlot>>(product && date >= today ? 'availability-board' : null, { from: date, to: date, experience: product }, { refreshMs: REFRESH })
  const slotOf = (t: string) => board.data?.slots.find((s) => s.turn === t)
  const chosen = turn ? slotOf(turn) : undefined
  const left = chosen?.available ?? null
  const tooMany = left !== null && f.units > left
  const [done, setDone] = useState<{ units: number; product: string; date: string; turn: string; available: number | null; customer: string; contactError: string | null } | null>(null)
  const act = useAction(async () => {
    const r = await api.rpc<{ id: string; turn: string; available: number | null }>('record_inventory_units', {
      p_experience: product, p_date: date, p_turn: turn || null, p_units: f.units, p_note: f.note.trim() || null, p_customer: f.customer.trim() || null,
    })
    // Hotel y contacto del cliente (opcionales): van aparte. Si fallan, la venta ya quedó; se completan desde el Historial.
    let contactError: string | null = null
    const contact = waToContact(wa)
    if (f.lodging.trim() || contact) {
      try {
        await api.rpc('set_sale_contact', { p_id: r.result.id, p_lodging: f.lodging.trim() || null, p_contact: contact })
      } catch (e) {
        contactError = e instanceof Error ? e.message : 'No se pudo guardar.'
      }
    }
    setDone({ units: f.units, product, date, turn: r.result.turn, available: r.result.available, customer: f.customer.trim(), contactError })
    setF({ ...f, units: 1, customer: '', lodging: '', note: '' })
    setWa({ ...emptyWa(), country: wa.country })
    board.reload()
  })

  if (done)
    return (
      <PageWidth width="narrow" className="space-y-4">
        <div role="status" className="rounded-3xl bg-emerald-50 p-5 text-center ring-1 ring-emerald-200">
          <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
          <p className="mt-2 text-lg font-extrabold text-emerald-900">Registraste {done.units} {done.units === 1 ? 'cupo' : 'cupos'}</p>
          <p className="text-sm text-emerald-900">{productLabel(done.product)} · {cap(day(done.date, false))} · {turnLabel(done.turn)}</p>
          {done.customer && <p className="text-sm font-bold text-emerald-900">Cliente: {done.customer}</p>}
          {done.available !== null && <p className="mt-2 text-sm font-bold text-emerald-900">Quedan {done.available} cupos en ese horario.</p>}
        </div>
        {done.contactError && <Notice tone="warning">La venta quedó registrada, pero no se guardaron el hotel ni el contacto ({done.contactError}). Agrégalos en el Historial.</Notice>}
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="primary" className="min-h-12" onClick={() => setDone(null)}><Plus className="size-4" aria-hidden /> Registrar otra</Button>
          <Button className="min-h-12" onClick={() => go('historial')}><HistoryIcon className="size-4" aria-hidden /> Ver historial</Button>
        </div>
      </PageWidth>
    )

  // Dos bloques, como un formulario del panel: la salida (qué, cuándo y a qué hora, con los cupos libres) y el cliente.
  return (
    <PageWidth width="narrow">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <p className="px-1 text-center text-sm font-semibold text-navy/70">Los cupos se descuentan solos del inventario compartido.</p>
        {profile.data && products.length === 0 && <NoProducts />}
        <Card title="Salida">
          <div className="space-y-4">
            <fieldset>
              <legend className="mb-1 text-xs font-extrabold text-navy">Producto</legend>
              <div className="flex flex-wrap gap-1.5">
                {products.map((p) => <Chip key={p} on={product === p} onClick={() => setF({ ...f, product: p, turn: '' })}>{productLabel(p)}</Chip>)}
              </div>
            </fieldset>
            {/* El mismo calendario de la web (marca y comportamiento iguales): en el celular sube como hoja desde abajo. */}
            <Field label="Fecha de la experiencia">{(id) => <DateField id={id} value={date} min={minDate} onChange={(v) => setF({ ...f, date: v })} placeholder="Elige la fecha" />}</Field>
            {product && turns.length > 1 && (
              <fieldset>
                <legend className="mb-1 text-xs font-extrabold text-navy">Horario</legend>
                {/* Una columna por horario (hasta 4): con 3 horarios no queda uno solo en otra fila. */}
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(turns.length, 4)}, minmax(0, 1fr))` }}>
                  {turns.map((t) => {
                    const s = slotOf(t)
                    const closed = isClosed(t)
                    const out = s?.available === 0 || closed
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={turn === t}
                        disabled={out}
                        onClick={() => setF({ ...f, turn: t })}
                        className={cx('min-h-14 whitespace-nowrap rounded-2xl px-1 text-sm font-extrabold ring-1 ring-inset transition disabled:opacity-40', turn === t ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25')}
                      >
                        {turnLabel(t)}
                        <span className="block text-[11px] font-bold opacity-80">{closed ? 'Ya salió' : s ? seatText(s.available, s.capacity) : '…'}</span>
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            )}
            {product && turns.length === 1 && <p className="text-sm text-slate-600">Horario: <b>{turnLabel(turns[0]!)}</b></p>}
            {chosen && (
              <p className={cx('rounded-xl px-3 py-2 text-sm font-bold ring-1 ring-inset', TONE_BG[seatTone(chosen.available, chosen.capacity)])}>
                {chosen.capacity === null ? 'Este horario no tiene límite de cupos.' : `Quedan ${chosen.available} de ${chosen.capacity} cupos.`}
              </p>
            )}
          </div>
        </Card>
        <Card title="Cliente">
          <div className="space-y-4">
            <Field label="Nombre del cliente" hint="Solo tú lo ves: ni Parasail Cartagena ni otros proveedores.">
              {(id) => <TextInput id={id} value={f.customer} onChange={(e) => setF({ ...f, customer: e.target.value })} required minLength={2} maxLength={120} autoComplete="off" autoCapitalize="words" placeholder="Ej.: María Gómez" />}
            </Field>
            <HotelChoice value={f.lodging} onChange={(v) => setF({ ...f, lodging: v })} hotels={hotels} />
            <WhatsAppField value={wa} onChange={setWa} />
            <fieldset>
              <legend className="mb-1 text-xs font-extrabold text-navy">Cupos</legend>
              <div className="flex max-w-xs items-center gap-3">
                <button type="button" aria-label="Una menos" onClick={() => setF({ ...f, units: Math.max(1, f.units - 1) })} className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-deep ring-2 ring-deep/20"><Minus className="size-5" aria-hidden /></button>
                {/* Vacío mientras se escribe (0): así se puede borrar y escribir otra cantidad; el botón exige al menos 1. */}
                <TextInput aria-label="Cantidad" inputMode="numeric" className="min-w-0 flex-1 text-center text-xl font-extrabold" value={f.units ? String(f.units) : ''} onChange={(e) => setF({ ...f, units: Math.min(1000, Number(e.target.value.replace(/\D/g, '').slice(0, 4)) || 0) })} />
                <button type="button" aria-label="Una más" onClick={() => setF({ ...f, units: Math.min(1000, f.units + 1) })} className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-deep ring-2 ring-deep/20"><Plus className="size-5" aria-hidden /></button>
              </div>
            </fieldset>
          </div>
        </Card>

        {tooMany && <Notice tone="danger">Solo quedan {left} cupos en ese horario.</Notice>}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <Button type="submit" variant="primary" className="min-h-14 w-full text-base" busy={act.busy} disabled={!product || (turns.length > 1 && !turn) || (turns.length === 1 && isClosed(turns[0]!)) || tooMany || f.units < 1 || f.customer.trim().length < 2 || !date || !waValid(wa)}>
          {f.units < 1 ? 'Escribe los cupos' : `Registrar ${f.units} ${f.units === 1 ? 'cupo' : 'cupos'}`}
        </Button>
      </form>
    </PageWidth>
  )
}

// ============================================================================================================
// 5. Historial de movimientos (propios) con correcciones trazables
// ============================================================================================================
/** La venta de la que se habla en una ventana: cliente, producto, día y hora (y, si se pide, los cupos). */
function SaleLine({ m, units }: { m: Mv; units?: number }) {
  return (
    <p className="rounded-2xl bg-sand/50 px-3 py-2 text-sm text-slate-700">
      <b className="text-ink">{m.customer_name ? shortName(m.customer_name) : 'Sin nombre'}</b> · {productLabel(m.experience_id)} · {cap(day(m.activity_date, false))} · {turnLabel(m.turn)}
      {units !== undefined && <> · <b className="text-ink">{units} {units === 1 ? 'cupo' : 'cupos'}</b></>}
    </p>
  )
}

/** Pie de las ventanas: en el celular la acción principal a todo el ancho y «Cancelar» debajo; en el computador, juntas a la derecha. */
function ModalActions({ children }: { children: ReactNode }) {
  return <div className="grid gap-2 pt-1 sm:flex sm:flex-row-reverse sm:justify-start">{children}</div>
}

/**
 * Editar los cupos de una venta propia (el cliente agregó o quitó personas). No borra nada: la base agrega un ajuste con la diferencia
 * (correct_inventory_movement); si se suben cupos, comprueba que haya espacio en esa salida. Botones − / +, y el motivo se sugiere solo.
 */
function CorrectModal({ m, onClose, onDone }: { m: Mv; onClose: () => void; onDone: () => void }) {
  const now = m.net_units ?? m.units
  const [units, setUnits] = useState(String(now))
  const [typed, setTyped] = useState<string | null>(null)
  const n = Number(units)
  // Motivo sugerido según lo que cambió; si la persona escribe otro, se respeta el suyo.
  const auto = n > now ? 'El cliente agregó personas' : n < now ? (n === 0 ? 'El cliente canceló' : 'El cliente quitó personas') : ''
  const reason = typed ?? auto
  const act = useAction(async () => {
    await api.rpc('correct_inventory_movement', { p_id: m.id, p_new_units: n, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  const valid = /^\d{1,4}$/.test(units) && n !== now && reason.trim().length >= 3
  const step = (d: number) => setUnits(String(Math.min(1000, Math.max(0, (Number(units) || 0) + d))))
  return (
    <Modal title="Editar cupos" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <SaleLine m={m} units={now} />
        <Field label="Cantidad correcta">
          {(id) => (
            <div className="flex items-center justify-center gap-3">
              <button type="button" aria-label="Una menos" onClick={() => step(-1)} className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-deep ring-2 ring-deep/20"><Minus className="size-5" aria-hidden /></button>
              <TextInput id={id} inputMode="numeric" className="w-24 text-center text-xl font-extrabold" value={units} onChange={(e) => setUnits(e.target.value.replace(/\D/g, '').slice(0, 4))} required />
              <button type="button" aria-label="Una más" onClick={() => step(1)} className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-deep ring-2 ring-deep/20"><Plus className="size-5" aria-hidden /></button>
            </div>
          )}
        </Field>
        {n !== now && /^\d{1,4}$/.test(units) && (
          <Notice tone={n > now ? 'info' : 'warning'}>
            {n > now ? `Se suman ${n - now} ${n - now === 1 ? 'cupo' : 'cupos'} (si hay espacio en esa salida).` : n === 0 ? 'Queda en 0: se liberan todos los cupos y la venta deja de salir en tus reservas y en la ruta.' : `Se liberan ${now - n} ${now - n === 1 ? 'cupo' : 'cupos'}.`}
          </Notice>
        )}
        <Field label="Motivo de la corrección">{(id) => <TextInput id={id} value={reason} onChange={(e) => setTyped(e.target.value)} required minLength={3} maxLength={300} placeholder="Ej.: el cliente agregó una persona" />}</Field>
        <p className="text-xs font-medium text-slate-500">Queda anotado en tu historial: el registro original no se borra.</p>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalActions>
          <Button type="submit" variant="primary" busy={act.busy} disabled={!valid}>Guardar</Button>
          <Button onClick={onClose}>Cancelar</Button>
        </ModalActions>
      </form>
    </Modal>
  )
}

/**
 * Eliminar una venta propia (p. ej. registrada dos veces). La base no borra el registro: la deja en 0 con un ajuste trazable
 * (correct_inventory_movement), así el cupo se libera al instante y la venta deja de salir en Reservas y en la ruta del conductor.
 */
const DELETE_REASONS = ['Venta registrada dos veces', 'El cliente canceló', 'Me equivoqué al registrarla'] as const
function DeleteSaleModal({ m, onClose, onDone }: { m: Mv; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState<string>(DELETE_REASONS[0])
  const act = useAction(async () => {
    await api.rpc('correct_inventory_movement', { p_id: m.id, p_new_units: 0, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  const n = m.net_units ?? m.units
  return (
    <Modal title="Eliminar venta" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <SaleLine m={m} units={n} />
        <Notice tone="warning">Se liberan {n === 1 ? 'el cupo' : `los ${n} cupos`} y la venta sale de tus reservas y de la ruta del conductor. Queda en tu historial con el motivo.</Notice>
        {/* Motivos frecuentes: un toque (los mismos chips pequeños de «Eliminar cotización»). */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Motivos frecuentes">
          {DELETE_REASONS.map((r) => (
            <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={cx('rounded-full px-3 py-1.5 text-xs font-bold ring-1', reason === r ? 'bg-navy text-white ring-navy' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}>{r}</button>
          ))}
        </div>
        <Field label="Motivo">{(id) => <TextInput id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalActions>
          <Button type="submit" variant="danger" busy={act.busy} disabled={reason.trim().length < 3 || n <= 0}><Trash2 className="size-4" aria-hidden /> Eliminar venta</Button>
          <Button onClick={onClose}>Cancelar</Button>
        </ModalActions>
      </form>
    </Modal>
  )
}

/** Hotel y contacto de una venta propia: se pueden agregar o cambiar después (la venta en sí no cambia). */
function ContactModal({ m, onClose, onDone }: { m: Mv; onClose: () => void; onDone: () => void }) {
  const [lodging, setLodging] = useState(m.lodging ?? '')
  const [wa, setWa] = useState<WaValue>(() => contactToWa(m.contact))
  const hotels = useHotelNames()
  const act = useAction(async () => {
    await api.rpc('set_sale_contact', { p_id: m.id, p_lodging: lodging.trim() || null, p_contact: waToContact(wa) })
    onDone()
    onClose()
  })
  return (
    <Modal title="Hotel y contacto" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <div className="space-y-1">
          <SaleLine m={m} />
          <p className="px-1 text-xs font-medium text-slate-500">Solo tú ves estos datos.</p>
        </div>
        <HotelChoice value={lodging} onChange={setLodging} hotels={hotels} label="Hotel del cliente" />
        <WhatsAppField value={wa} onChange={setWa} label="WhatsApp del cliente" />
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalActions>
          <Button type="submit" variant="primary" busy={act.busy} disabled={!waValid(wa)}>Guardar</Button>
          <Button onClick={onClose}>Cancelar</Button>
        </ModalActions>
      </form>
    </Modal>
  )
}

export function History() {
  const profile = useProfile()
  const products = sortProducts(profile.data?.products.map((p) => p.experience_id) ?? [])
  const [product, setProduct] = useState('')
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const list = useWithContacts(useQuery<Page<Mv>>('my-movements', { experience: product || undefined, q: dq || undefined, size: 100 }))
  const [fix, setFix] = useState<Mv | null>(null)
  const [edit, setEdit] = useState<Mv | null>(null)
  const [deleting, setDeleting] = useState<Mv | null>(null)
  const rows = list.data?.rows ?? []
  const adjustments = new Map<string, Mv[]>()
  for (const m of rows) if (m.corrects_id) adjustments.set(m.corrects_id, [...(adjustments.get(m.corrects_id) ?? []), m])
  const sales = rows.filter((m) => m.kind === 'sale')
  // Posible duplicado: otra venta viva del mismo cliente, producto, día y salida (el caso típico: se registró dos veces).
  const dupKey = (m: Mv) => [m.experience_id, m.activity_date, m.turn, (m.customer_name ?? '').trim().toLowerCase()].join('|')
  const liveCount = new Map<string, number>()
  for (const m of sales) if ((m.net_units ?? 0) > 0) liveCount.set(dupKey(m), (liveCount.get(dupKey(m)) ?? 0) + 1)
  return (
    <div className="space-y-4">
      <p className="px-1 text-center text-sm font-semibold text-navy/70">Tus ventas registradas. Solo tú las ves. Si el cliente agrega o quita personas, «Editar cupos»; cada cambio queda anotado.</p>
      <FilterBar>
        <SearchInput label="Buscar por nombre del cliente" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre del cliente" />
        <ProductChips products={products} value={product} onChange={setProduct} />
      </FilterBar>
      {list.loading && <Loading />}
      {list.error && !list.data && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.data && sales.length === 0 && <Empty title={dq ? 'Ningún cliente con ese nombre' : 'Aún no has registrado ventas'} hint={dq ? 'Revisa cómo está escrito.' : 'Usa «Registrar» para anotar la primera.'} />}
      {/* Tarjetas en grilla (2 o 3 por fila en el computador), del mismo alto: las acciones quedan alineadas al pie. */}
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {sales.map((m) => {
          const adj = adjustments.get(m.id) ?? []
          const editable = profile.data?.products.some((p) => p.experience_id === m.experience_id)
          const deleted = (m.net_units ?? 0) <= 0
          const dup = !deleted && (liveCount.get(dupKey(m)) ?? 0) > 1
          const hasContact = !!(m.lodging || m.contact)
          return (
            <li key={m.id} className={cx('flex flex-col gap-2.5 rounded-2xl bg-white p-4 shadow-card ring-1', deleted ? 'ring-slate-200' : 'ring-sea/15')}>
              <div className="min-w-0">
                {m.customer_name && <p className="truncate text-base font-extrabold text-navy" title={m.customer_name}>{shortName(m.customer_name)}</p>}
                <p className={cx(m.customer_name ? 'text-sm font-bold' : 'font-extrabold', deleted ? 'text-slate-500' : 'text-ink')}>{deleted ? 'Eliminada' : `${m.net_units} ${m.net_units === 1 ? 'cupo' : 'cupos'}`} · {productLabel(m.experience_id)}</p>
                <p className="text-sm text-slate-600">{cap(day(m.activity_date, false))} · {turnLabel(m.turn)}</p>
                <p className="text-xs text-slate-500">Registrado {stamp(m.created_at)}{m.note ? ` · ${m.note}` : ''}</p>
                {dup && <p className="mt-1.5"><Badge tone="warning">¿Repetida? Hay otra igual</Badge></p>}
              </div>
              {/* Hotel y contacto, con su botón al lado: se ve qué se edita. */}
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {m.lodging && <span className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full bg-sand/70 px-3 font-bold text-ink"><MapPin className="size-4 shrink-0 text-coral-strong" aria-hidden /><span className="truncate">{m.lodging}</span></span>}
                {m.contact && <ContactLine contact={m.contact} />}
                <button type="button" onClick={() => setEdit(m)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-2.5 text-sm font-extrabold text-deep transition hover:bg-sea-50">
                  {hasContact ? <Pencil className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />} {hasContact ? 'Editar' : 'Agregar hotel y contacto'}
                </button>
              </div>
              {adj.length > 0 && (
                <ul className="space-y-1 border-l-2 border-amber-300 pl-3 text-xs text-slate-600" aria-label="Ajustes">
                  <li>Reportado al inicio: {m.units}</li>
                  {[...adj].reverse().map((a) => (
                    <li key={a.id}>Ajuste {a.units > 0 ? `+${a.units}` : a.units} · {stamp(a.created_at)} · {a.note}</li>
                  ))}
                </ul>
              )}
              {editable && (
                <div className="mt-auto flex gap-2 border-t border-slate-100 pt-3">
                  <Button small className="flex-1" onClick={() => setFix(m)}><SlidersHorizontal className="size-4" aria-hidden /> Editar cupos</Button>
                  {!deleted && (
                    <button type="button" onClick={() => setDeleting(m)} className="inline-flex min-h-9 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-bold text-rose-700 ring-2 ring-inset ring-rose-200 transition hover:bg-rose-50">
                      <Trash2 className="size-4" aria-hidden /> Eliminar
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {fix && <CorrectModal m={fix} onClose={() => setFix(null)} onDone={list.reload} />}
      {edit && <ContactModal m={edit} onClose={() => setEdit(null)} onDone={list.reload} />}
      {deleting && <DeleteSaleModal m={deleting} onClose={() => setDeleting(null)} onDone={list.reload} />}
    </div>
  )
}

// ============================================================================================================
// 6. Mi perfil
// ============================================================================================================
export function Profile() {
  const { me, signOut } = useAdmin()
  const profile = useProfile()
  const p = profile.data
  return (
    <PageWidth width="narrow" className="space-y-4">
      {profile.loading && <Loading rows={2} />}
      {profile.error && !p && <ErrorState message={profile.error.message} onRetry={profile.reload} />}
      <Card title="Tus datos">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs font-bold uppercase tracking-wide text-navy/60">Nombre</dt><dd className="text-base font-extrabold text-ink">{p?.full_name ?? me.full_name}</dd></div>
          <div><dt className="text-xs font-bold uppercase tracking-wide text-navy/60">Rol</dt><dd className="font-semibold text-slate-700">Control de disponibilidad</dd></div>
          {p?.email && <div className="min-w-0"><dt className="text-xs font-bold uppercase tracking-wide text-navy/60">Correo de acceso</dt><dd className="truncate font-semibold text-slate-700" title={p.email}>{p.email}</dd></div>}
          <div><dt className="text-xs font-bold uppercase tracking-wide text-navy/60">Último registro</dt><dd className="font-semibold text-slate-700">{p?.last_update ? stamp(p.last_update) : 'Sin registros todavía'}</dd></div>
        </dl>
      </Card>
      <Card title="Productos autorizados">
        {p && p.products.length === 0 && <NoProducts />}
        <ul className="divide-y divide-slate-100 text-sm">
          {sortProducts(p?.products.map((x) => x.experience_id) ?? []).map((id) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2 first:pt-0 last:pb-0">
              <b className="text-ink">{productLabel(id)}</b>
              <span className="font-semibold tabular-nums text-slate-600">{(p!.products.find((x) => x.experience_id === id)?.turns ?? []).map(turnLabel).join(' · ') || 'Sin horarios'}</span>
            </li>
          ))}
        </ul>
      </Card>
      <Notice>Para cambiar tu contraseña o tus productos, escríbele al administrador.</Notice>
      <Button className="min-h-12 w-full" onClick={signOut}><LogOut className="size-4" aria-hidden /> Cerrar sesión</Button>
    </PageWidth>
  )
}
