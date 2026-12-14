import { useEffect, useMemo, useState } from 'react'
import { BellRing, CalendarCheck, CalendarDays, Check, CheckCheck, CheckCircle2, ChevronDown, ChevronRight, Clock, Flag, LogOut, MapPin, MapPinCheck, MessageCircle, Moon, Navigation, PartyPopper, Phone, Route, Search, SendHorizontal, SkipForward, Undo2, UserX, Van, type LucideIcon } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, useDebounced, useQuery } from '../hooks'
import { addDays, longDay, peopleText, stamp, timeLabel, todayIso, waLink } from '../format'
import { Badge, Button, Card, ErrorState, Field, LINK_BTN, Loading, Modal, Notice, TextInput, cx } from '../ui'
import { greetingFor, bogotaMinutes } from '../home/model'
import { cap, productLabel, shortName, sortProducts, turnClosed, turnLabel } from '../availability/model'
import { ProductTabs, SeatsGrid, SeatsLegend, SlotSheet, WeekPager, capacityText, useSeatsWeek } from '../availability/SeatsBoard'
import type { AdminSlot } from '../availability/model'
import { MESSAGE_LABEL, departureOf, destinationFor, directionsTo, dueKind, messageFor, pickupOf, routeLinks, routeStops, sentAt, toPlace, suggestedPickup, type DriverBooking, type DriverProfile, type PlaceCoords, type MessageDriver, type MessageKind, type MessageTemplates, type PickupStatus } from './model'

/* Secciones del panel del CONDUCTOR. Todo se lee con su sesión: la base solo entrega las reservas de sus productos, sin dinero. */

const REFRESH = 30_000
export const useDriverProfile = () => useQuery<DriverProfile>('driver-profile')

/** Textos de los avisos que editó el administrador (por producto). Mientras cargan (o si fallan) se usan los ejemplos. */
export function useMessageTemplates(): MessageTemplates {
  const [t, setT] = useState<MessageTemplates>({})
  useEffect(() => {
    let off = false
    api.rpc<{ experience_id: string; kind: string; body: string }[]>('driver_message_templates', {})
      .then((r) => { if (!off) setT(Object.fromEntries((Array.isArray(r.result) ? r.result : []).map((x) => [`${x.experience_id}|${x.kind}`, x.body]))) })
      .catch(() => undefined)
    return () => { off = true }
  }, [])
  return t
}

function NoProducts() {
  return <Notice tone="warning">Aún no tienes productos asignados. Pídele al administrador que te autorice los productos que transportas.</Notice>
}

/**
 * Cambios hechos en esta pantalla que el servidor aún no devuelve: la pantalla responde al instante (sin esperar la red) y se corrige
 * si falla. Cada cambio vale hasta que el servidor ya lo refleja o pasan 30 s; después siempre manda el servidor (otro celular, etc.).
 */
type Patch = Partial<Pick<DriverBooking, 'pickup_status' | 'pickup_status_at' | 'pickup_time' | 'messaged_at' | 'onway_at'>>
const PATCH_TTL = 30_000
const settled = (r: DriverBooking, p: Patch) => Object.entries(p).every(([k, v]) => k.endsWith('_at') ? (r[k as keyof DriverBooking] === null) === (v === null) : r[k as keyof DriverBooking] === v)
function useOptimistic(rows: DriverBooking[] | undefined) {
  const [ov, setOv] = useState<Record<string, { p: Patch; at: number }>>({})
  const merged = useMemo(() => (rows ?? []).map((r) => {
    const o = ov[r.id]
    return o && !settled(r, o.p) ? { ...r, ...o.p } : r
  }), [rows, ov])
  const patch = (id: string, p: Patch | null) => {
    const at = Date.now()
    setOv((prev) => {
      const next = { ...prev }
      if (p) next[id] = { p: { ...prev[id]?.p, ...p }, at }
      else delete next[id]
      return next
    })
    // Pasado un rato, siempre manda el servidor.
    if (p) window.setTimeout(() => setOv((prev) => (prev[id]?.at === at ? Object.fromEntries(Object.entries(prev).filter(([k]) => k !== id)) : prev)), PATCH_TTL)
  }
  return { rows: merged, patch }
}

/** Días que se ven en la ruta: hoy y los 6 siguientes. */
const weekdayShort = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-CO', { weekday: 'short', timeZone: 'UTC' }).replace('.', '')

function DayPills({ value, onChange, counts }: { value: string; onChange: (d: string) => void; counts: Record<string, { total: number; pending: number }> }) {
  const today = todayIso()
  const tomorrow = addDays(today, 1)
  const later = Array.from({ length: 5 }, (_, i) => addDays(today, i + 2))
  const [more, setMore] = useState(value > tomorrow)
  const big = (d: string, label: string) => {
    const on = d === value
    const c = counts[d]
    return (
      <button
        type="button"
        aria-pressed={on}
        onClick={() => { onChange(d); setMore(false) }}
        className={cx('flex min-h-16 flex-1 flex-col items-center justify-center rounded-2xl px-2 ring-2 ring-inset transition active:scale-[0.98]', on ? 'bg-deep text-white ring-deep shadow-md' : 'bg-white text-navy ring-sea/30')}
      >
        <span className="text-lg font-extrabold leading-tight">{label}</span>
        <span className={cx('inline-flex items-center gap-1 text-xs font-bold', on ? 'text-sea' : c?.pending ? 'text-coral-strong' : c?.total ? 'text-emerald-700' : 'text-slate-500')}>
          {c?.pending ? `${c.pending} por recoger` : c?.total ? <><Check className="size-3.5" aria-hidden /> Todo listo</> : 'Sin clientes'}
        </span>
      </button>
    )
  }
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Día" className="mx-auto flex max-w-md gap-2">
        {big(today, 'HOY')}
        {big(tomorrow, 'MAÑANA')}
        <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className={cx('flex min-h-16 w-24 shrink-0 flex-col items-center justify-center rounded-2xl px-1 ring-2 ring-inset transition active:scale-[0.98]', value > tomorrow ? 'bg-deep text-white ring-deep shadow-md' : 'bg-white text-navy ring-sea/30')}>
          <span className="whitespace-nowrap text-sm font-extrabold leading-tight">{value > tomorrow ? `${cap(weekdayShort(value))} ${Number(value.slice(8, 10))}` : 'Otro día'}</span>
          <ChevronDown className={cx('size-4 transition', more && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {more && (
        // Los 5 días en una fila, como un calendario pequeño (antes el último quedaba solo en otra fila); lo pendiente, en una burbuja.
        <div role="group" aria-label="Otros días" className="mx-auto grid max-w-md grid-cols-5 gap-1.5 pt-1">
          {later.map((d) => {
            const n = counts[d]?.pending ?? 0
            return (
              <button key={d} type="button" aria-pressed={d === value} aria-label={`${weekdayShort(d)} ${Number(d.slice(8, 10))}${n ? `, ${n} por recoger` : ''}`} onClick={() => { onChange(d); setMore(false) }} className={cx('relative flex min-h-14 flex-col items-center justify-center rounded-xl ring-1 ring-inset transition active:scale-[0.97]', d === value ? 'bg-deep text-white ring-deep' : 'bg-white text-navy ring-sea/30')}>
                <span className="text-[11px] font-bold uppercase leading-tight opacity-80">{weekdayShort(d)}</span>
                <span className="text-lg font-extrabold leading-tight tabular-nums">{Number(d.slice(8, 10))}</span>
                {n > 0 && <span aria-hidden className="absolute -right-1 -top-1.5 grid min-w-5 place-items-center rounded-full bg-coral-strong px-1 text-[11px] font-extrabold leading-5 text-white">{n}</span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

const STATUS_TEXT: Record<PickupStatus, string> = { pending: 'Por recoger', picked_up: 'Recogido', no_show: 'No salió' }
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }) : '')

/** Vista previa del mensaje como se ve en WhatsApp (*texto* = negrita). */
export function WaPreview({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap rounded-2xl bg-emerald-50 p-3 text-sm text-ink ring-1 ring-emerald-200">
      {text.split(/(\*[^*\n]+\*)/g).map((part, i) => (part.startsWith('*') && part.endsWith('*') && part.length > 2 ? <b key={i}>{part.slice(1, -1)}</b> : part))}
    </p>
  )
}

// ============================================================================================================
// 1. Ruta del día (lo que más usa): quién falta por recoger, quién ya subió, avisos por WhatsApp y la ruta en el mapa
// ============================================================================================================
export function RoutePage({ name }: { name: string }) {
  const { go } = useAdmin()
  const today = todayIso()
  const profile = useDriverProfile()
  const products = sortProducts(profile.data?.products.map((p) => p.experience_id) ?? [])
  const [date, setDate] = useState(today)
  const [product, setProduct] = useState('')
  const [show, setShow] = useState<'pending' | 'done' | 'all'>('pending')
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const [open, setOpen] = useState<string | null>(null)
  // Aviso corto después de marcar (con «Deshacer»): se va solo a los 6 segundos.
  const [toast, setToastState] = useState<{ b: DriverBooking; text: string } | null>(null)
  const setToast = (t: { b: DriverBooking; text: string } | null) => {
    setToastState(t)
    if (t) window.setTimeout(() => setToastState((cur) => (cur === t ? null : cur)), 6000)
  }
  const list = useQuery<Page<DriverBooking>>('driver-bookings', { from: date, to: date, size: 100 }, { refreshMs: REFRESH })
  const week = useQuery<Page<DriverBooking>>('driver-bookings', { from: today, to: addDays(today, 6), size: 100 }, { refreshMs: REFRESH })
  const { rows, patch } = useOptimistic(list.data?.rows)

  const counts = useMemo(() => {
    const out: Record<string, { total: number; pending: number }> = {}
    for (const b of week.data?.rows ?? []) {
      const c = (out[b.date] ??= { total: 0, pending: 0 })
      c.total++
      if (b.pickup_status === 'pending') c.pending++
    }
    // El día elegido con lo marcado aquí mismo (sin esperar la recarga).
    if (list.data) out[date] = { total: rows.length, pending: rows.filter((b) => b.pickup_status === 'pending').length }
    return out
  }, [week.data, rows, list.data, date])

  const dayRows = useMemo(() => rows.filter((b) => !product || b.experience_id === product), [rows, product])
  const needle = dq.trim().toLowerCase()
  const visible = useMemo(
    () =>
      dayRows
        .filter((b) => (show === 'pending' ? b.pickup_status === 'pending' : show === 'done' ? b.pickup_status !== 'pending' : true))
        .filter((b) => !needle || `${b.holder_name} ${b.lodging ?? ''} ${b.holder_phone}`.toLowerCase().includes(needle))
        .sort((a, b) => (pickupOf(a) ?? '99').localeCompare(pickupOf(b) ?? '99') || (a.lodging ?? '').localeCompare(b.lodging ?? '') || a.holder_name.localeCompare(b.holder_name)),
    [dayRows, show, needle],
  )
  const groups = useMemo(() => {
    const out: { key: string; product: string; departure: string | null; rows: DriverBooking[] }[] = []
    for (const b of [...visible].sort((a, b) => (departureOf(a) ?? '99').localeCompare(departureOf(b) ?? '99') || a.experience_id.localeCompare(b.experience_id))) {
      const key = `${departureOf(b) ?? ''}|${b.experience_id}`
      let g = out.find((x) => x.key === key)
      if (!g) out.push((g = { key, product: b.experience_id, departure: departureOf(b), rows: [] }))
      g.rows.push(b)
    }
    for (const g of out) g.rows.sort((a, b) => (pickupOf(a) ?? '99').localeCompare(pickupOf(b) ?? '99') || (a.lodging ?? '').localeCompare(b.lodging ?? ''))
    return out
  }, [visible])

  // Recordatorio en el panel (sin Superchat: el conductor usa su WhatsApp personal). Desde las 7 p. m., el aviso de la noche de mañana;
  // el mismo día, desde 1 hora antes de su primera recogida, «Voy en camino». Usa lo marcado aquí mismo si es el día que está viendo.
  const tomorrow = addDays(today, 1)
  const rowsOf = (d: string) => (d === date ? rows : (week.data?.rows ?? []).filter((b) => b.date === d))
  const nowMin = bogotaMinutes()
  const nightLeft = nowMin >= NIGHT_REMINDER_HOUR * 60 ? rowsOf(tomorrow).filter((b) => b.pickup_status === 'pending' && !b.messaged_at && waLink(b.holder_phone)).length : 0
  const todayPending = rowsOf(today).filter((b) => b.pickup_status === 'pending')
  const firstToday = todayPending.map(pickupOf).filter((t): t is string => !!t).sort()[0]
  const firstMin = firstToday ? Number(firstToday.slice(0, 2)) * 60 + Number(firstToday.slice(3, 5)) : null
  const onwayLeft = firstMin !== null && nowMin >= firstMin - MORNING_REMINDER_LEAD_MIN && nowMin < firstMin + 180 ? todayPending.filter((b) => !b.onway_at && waLink(b.holder_phone)).length : 0

  const total = dayRows.length
  const picked = dayRows.filter((b) => b.pickup_status === 'picked_up')
  const noShow = dayRows.filter((b) => b.pickup_status === 'no_show').length
  const pending = dayRows.filter((b) => b.pickup_status === 'pending')
  const paxTotal = dayRows.reduce((n, b) => n + b.pax, 0)
  const paxPicked = picked.reduce((n, b) => n + b.pax, 0)
  // El aviso que toca hoy en este día: antes del día, el de la noche; el mismo día, «voy en camino».
  const kind = dueKind({ date }, today)
  // «Enviar en cadena»: los que faltan por avisar (en orden de recogida). Al volver de WhatsApp el botón ya muestra al siguiente.
  const [skipped, setSkipped] = useState<string[]>([])
  const toNotify = [...pending].sort((a, b) => (pickupOf(a) ?? '99').localeCompare(pickupOf(b) ?? '99')).filter((b) => !sentAt(kind, b) && waLink(b.holder_phone))
  const queue = toNotify.filter((b) => !skipped.includes(`${kind}|${b.id}`))
  const nextToNotify = queue[0]
  const opened = rows.find((b) => b.id === open) ?? null

  const setStatus = useAction(async (b: DriverBooking, status: PickupStatus) => {
    patch(b.id, { pickup_status: status, pickup_status_at: status === 'pending' ? null : new Date().toISOString() })
    try {
      await api.rpc('driver_set_pickup', { p_id: b.id, p_status: status })
      if (navigator.vibrate) navigator.vibrate(30)
    } catch (e) {
      patch(b.id, null)
      throw e
    }
    list.reload()
    week.reload()
  })
  const markMessaged = (b: DriverBooking, k: MessageKind) => {
    patch(b.id, k === 'night' ? { messaged_at: new Date().toISOString() } : { onway_at: new Date().toISOString() })
    void api.rpc('driver_mark_messaged', { p_id: b.id, p_kind: k }).then(() => list.reload(), () => patch(b.id, null))
  }
  const templates = useMessageTemplates()
  const driver: MessageDriver = { ...(profile.data ?? { full_name: name, vehicle: null, plate: null }), templates }
  // A dónde los lleva: el punto del producto (parasail) o la oficina. Con varios productos en el día y sin filtro, la oficina.
  const dayProducts = [...new Set(dayRows.map((b) => b.experience_id))]
  const dest = destinationFor(product || (dayProducts.length === 1 ? dayProducts[0] : null))

  // Día cerrado: todos recogidos (o «no salió») y la última salida del día ya pasó (cierra 30 min después de su hora), o un día anterior.
  const lastDeparture = dayRows.map(departureOf).filter((t): t is string => !!t).sort().at(-1)
  const dayClosed = total > 0 && (date < today || (date === today && (!lastDeparture || turnClosed(date, lastDeparture))))
  const tomorrowRows = rowsOf(tomorrow).filter((b) => b.pickup_status === 'pending')
  const tomorrowTotal = tomorrowRows.length
  const tomorrowToNotify = tomorrowRows.filter((b) => !b.messaged_at && waLink(b.holder_phone)).length
  const nextPickup = [...pending].sort((a, b) => (pickupOf(a) ?? '99').localeCompare(pickupOf(b) ?? '99') || (a.lodging ?? '').localeCompare(b.lodging ?? ''))[0]
  const isFuture = date > today
  return (
    <div className="space-y-4 text-[17px]">
      <div className="px-1 text-center">
        <p className="font-brand text-2xl text-navy">{greetingFor(bogotaMinutes())}, {name.split(' ')[0]}!</p>
        <p className={cx('text-base', date === today ? 'text-slate-600' : 'font-bold text-deep')}>{date === today ? `Hoy, ${longDay(date).replace(/ de \d{4}$/, '')}` : `Viendo: ${longDay(date).replace(/ de \d{4}$/, '')}`}</p>
      </div>
      {profile.data && products.length === 0 && <NoProducts />}
      {profile.data && products.length > 0 && !profile.data.vehicle && !profile.data.plate && (
        <Notice tone="warning">
          Agrega tu carro y placa en <button type="button" className="font-extrabold underline" onClick={() => go('perfil')}>Mi perfil</button> para que el cliente sepa en qué carro lo recoges.
        </Notice>
      )}

      {onwayLeft > 0 && date !== today && (
        <ReminderBanner text={`Hoy recoges desde las ${timeLabel(firstToday!)}`} left={onwayLeft} action={() => setDate(today)} />
      )}
      {nightLeft > 0 && date !== tomorrow && !(date === today && pending.length === 0 && dayClosed) && (
        <ReminderBanner text="Es hora de avisar a tus clientes de mañana" left={nightLeft} action={() => setDate(tomorrow)} />
      )}
      <DayPills value={date} onChange={setDate} counts={counts} />
      {products.length > 1 && (
        // Celular: una sola línea que se desliza de lado (antes «Parasail» quedaba solo en otra fila); computador: centradas.
        <div role="group" aria-label="Producto" className="-mx-3 flex gap-1.5 overflow-x-auto px-3 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden">
          {['', ...products].map((p) => (
            <button key={p || 'todos'} type="button" aria-pressed={product === p} onClick={() => setProduct(p)} className={cx('min-h-10 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-extrabold ring-1 ring-inset transition', product === p ? 'bg-navy text-white ring-navy' : 'bg-white text-navy ring-navy/20')}>
              {p ? productLabel(p) : 'Todos'}
            </button>
          ))}
        </div>
      )}

      {list.loading && <Loading rows={3} />}
      {list.error && !list.data && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {setStatus.error && <Notice tone="danger">{setStatus.error}</Notice>}

      {list.data && (
        <>
          {/* «Lo que sigue»: siempre UN paso claro, en grande. */}
          <section aria-label="Lo que sigue" className="mx-auto max-w-xl overflow-hidden rounded-3xl bg-white shadow-card ring-2 ring-navy/10">
            {total === 0 ? (
              <div className="flex flex-col items-center gap-2 p-6 text-center">
                <span aria-hidden className="grid size-14 place-items-center rounded-full bg-sea-50 text-navy/60 ring-2 ring-navy/10"><CalendarCheck className="size-7" /></span>
                <p className="font-brand text-xl text-navy">Sin clientes este día</p>
              </div>
            ) : pending.length === 0 && dayClosed ? (
              <DayClosed
                date={date}
                clients={total}
                pax={paxPicked}
                noShow={noShow}
                tomorrowLeft={tomorrowToNotify}
                tomorrowTotal={tomorrowTotal}
                isToday={date === today}
                onTomorrow={() => setDate(tomorrow)}
              />
            ) : pending.length === 0 ? (
              <div className="space-y-3 p-5 text-center">
                <BigIcon icon={Van} tone="success" />
                <p className="font-brand text-2xl text-emerald-700">¡Todos a bordo!</p>
                <p className="text-base text-slate-600">{paxPicked} {paxPicked === 1 ? 'pasajero' : 'pasajeros'} contigo. Rumbo {toPlace(dest.name)}.</p>
                <a href={`https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(dest.query)}`} target="_blank" rel="noopener noreferrer" className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-deep px-4 text-lg font-extrabold text-white shadow-md active:scale-[0.98]">
                  <Navigation className="size-6" aria-hidden /> Ir {toPlace(dest.name)}
                </a>
              </div>
            ) : isFuture ? (
              <NotifyStep
                kind={kind}
                next={nextToNotify}
                done={toNotify.length === 0}
                index={pending.length - queue.length + 1}
                total={pending.length}
                skippedCount={skipped.length && toNotify.length ? toNotify.length : 0}
                date={date}
                firstTime={pending.map(pickupOf).filter((t): t is string => !!t).sort()[0] ?? null}
                driver={driver}
                onSent={(b) => markMessaged(b, kind)}
                onSkip={(b) => setSkipped((x) => [...x, `${kind}|${b.id}`])}
                onUnskip={() => setSkipped([])}
              />
            ) : nextPickup ? (
              <PickupStep
                key={nextPickup.id}
                b={nextPickup}
                driver={driver}
                position={picked.length + noShow + 1}
                total={total}
                busy={setStatus.busy}
                onMessaged={(k) => markMessaged(nextPickup, k)}
                onPicked={() => { setToast({ b: nextPickup, text: `Listo: ${shortName(nextPickup.holder_name)} va a bordo` }); void setStatus.run(nextPickup, 'picked_up') }}
                onNoShow={() => { setToast({ b: nextPickup, text: `${shortName(nextPickup.holder_name)}: no salió` }); void setStatus.run(nextPickup, 'no_show') }}
                onOpen={() => setOpen(nextPickup.id)}
              />
            ) : null}
            {total > 0 && (
              <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-3">
                <div className="mb-1 flex justify-between text-sm font-bold text-slate-600">
                  <span>Recogidos <b className="text-navy">{picked.length} de {total - noShow}</b></span>
                  <span>{paxPicked} de {paxTotal} pasajeros</span>
                </div>
                <div className="flex h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={picked.length} aria-label="Recogidos">
                  <span className="bg-emerald-500 transition-all" style={{ width: `${(picked.length / total) * 100}%` }} />
                  <span className="bg-slate-400 transition-all" style={{ width: `${(noShow / total) * 100}%` }} />
                </div>
              </div>
            )}
          </section>

          {pending.length > 0 && <div className="mx-auto max-w-xl"><RouteCard rows={pending} destination={dest} /></div>}

          {total > 0 && (
            <div className="mx-auto max-w-xl space-y-2">
              <h2 className="px-1 pt-2 font-brand text-xl text-navy">Tus clientes de {date === today ? 'hoy' : date === tomorrow ? 'mañana' : 'este día'}</h2>
              <div role="group" aria-label="Mostrar" className="grid grid-cols-3 gap-1 rounded-2xl bg-white p-1 shadow-card ring-1 ring-sea/15">
                {([['pending', `Faltan (${pending.length})`], ['done', `Listos (${total - pending.length})`], ['all', `Todos (${total})`]] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={cx('min-h-12 rounded-xl px-1 text-base font-extrabold transition', show === k ? 'bg-deep text-white' : 'text-deep')}>{l}</button>
                ))}
              </div>
              {total > 8 && (
                <label className="relative block">
                  <span className="sr-only">Buscar por nombre, hotel o celular</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
                  <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre, hotel o celular" className="pl-9" />
                </label>
              )}
            </div>
          )}

          {total > 0 && visible.length === 0 && (
            <p className="mx-auto flex max-w-xl items-center justify-center gap-2 rounded-2xl bg-white p-4 text-center text-base font-bold text-slate-600 shadow-card ring-1 ring-sea/15">
              {show === 'pending' ? <><PartyPopper className="size-5 shrink-0 text-azul" aria-hidden /> ¡No falta nadie por recoger!</> : 'Nada que mostrar con este filtro.'}
            </p>
          )}
          {groups.map((g) => (
            <section key={g.key} className="mx-auto max-w-xl space-y-2">
              <h3 className="flex items-baseline justify-between gap-2 px-1">
                <span className="text-base font-extrabold text-navy">{productLabel(g.product)}{g.departure ? ` · salida ${turnLabel(g.departure)}` : ''}</span>
                <span className="text-sm font-bold text-slate-500">{g.rows.reduce((n, b) => n + b.pax, 0)} pasajeros</span>
              </h3>
              <ul className="space-y-2.5">
                {g.rows.map((b) => (
                  <PickupCard key={b.id} b={b} driver={driver} busy={setStatus.busy} onStatus={(st) => void setStatus.run(b, st)} onMessaged={(k) => markMessaged(b, k)} onOpen={() => setOpen(b.id)} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      {toast && (
        <div role="status" className="fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-navy px-4 py-3 text-white shadow-xl md:bottom-6">
          <CheckCircle2 className="size-5 shrink-0 text-palm" aria-hidden />
          <span className="min-w-0 flex-1 text-base font-bold">{toast.text}</span>
          <button type="button" onClick={() => { void setStatus.run(toast.b, 'pending'); setToast(null) }} className="shrink-0 rounded-xl bg-white/15 px-3 py-2 text-sm font-extrabold">Deshacer</button>
        </div>
      )}
      {opened && (
        <DetailSheet
          b={opened}
          driver={driver}
          onClose={() => setOpen(null)}
          onStatus={(s) => void setStatus.run(opened, s)}
          onMessaged={(k) => markMessaged(opened, k)}
          onTime={(t) => {
            patch(opened.id, { pickup_time: t })
            return api.rpc('driver_set_pickup_time', { p_id: opened.id, p_time: t }).then(() => list.reload(), (e: unknown) => {
              patch(opened.id, null)
              throw e
            })
          }}
        />
      )}
    </div>
  )
}

/** Ícono grande en un círculo de color (en vez de un emoji): el estado de «Lo que sigue» de un vistazo. */
function BigIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: 'success' | 'info' }) {
  return (
    <span aria-hidden className={cx('mx-auto grid size-16 place-items-center rounded-full ring-4', tone === 'success' ? 'bg-emerald-50 text-emerald-600 ring-emerald-100' : 'bg-sea-50 text-deep ring-sea/20')}>
      <Icon className="size-8" />
    </span>
  )
}

/** Día cerrado: resumen del día y el siguiente paso (avisar a los clientes de mañana). */
function DayClosed({ date, clients, pax, noShow, tomorrowLeft, tomorrowTotal, isToday, onTomorrow }: {
  date: string
  clients: number
  pax: number
  noShow: number
  tomorrowLeft: number
  tomorrowTotal: number
  isToday: boolean
  onTomorrow: () => void
}) {
  return (
    <div className="space-y-4 p-5 text-center">
      <BigIcon icon={CheckCircle2} tone="success" />
      <p className="font-brand text-2xl text-navy">Día cerrado</p>
      <p className="text-base text-slate-600">{isToday ? '¡Buen trabajo hoy!' : `Así terminó el ${longDay(date).replace(/ de \d{4}$/, '')}.`}</p>
      <dl className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-sand/60 p-3"><dt className="text-xs font-bold text-slate-600">Clientes</dt><dd className="font-brand text-2xl text-navy tabular-nums">{clients}</dd></div>
        <div className="rounded-2xl bg-emerald-50 p-3"><dt className="text-xs font-bold text-emerald-800">Pasajeros llevados</dt><dd className="font-brand text-2xl text-emerald-700 tabular-nums">{pax}</dd></div>
        <div className="rounded-2xl bg-slate-50 p-3"><dt className="text-xs font-bold text-slate-600">No salieron</dt><dd className="font-brand text-2xl text-slate-600 tabular-nums">{noShow}</dd></div>
      </dl>
      {isToday && (
        tomorrowLeft > 0 ? (
          <div className="space-y-2">
            <p className="text-sm font-bold text-slate-600">Mañana: {tomorrowLeft} {tomorrowLeft === 1 ? 'cliente' : 'clientes'} sin aviso.</p>
            {/* Texto corto (antes se partía en 2 renglones); el número va en la burbuja. */}
            <button type="button" onClick={onTomorrow} className="flex min-h-14 w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-emerald-600 px-4 text-base font-extrabold text-white shadow-md active:scale-[0.98] sm:text-lg">
              <MessageCircle className="size-6 shrink-0" aria-hidden /> Avisar a los de mañana
              <span className="grid min-w-7 place-items-center rounded-full bg-white px-1.5 text-sm font-extrabold tabular-nums text-emerald-700">{tomorrowLeft}</span>
            </button>
          </div>
        ) : tomorrowTotal > 0 ? (
          <div className="space-y-2">
            <p className="inline-flex items-center justify-center gap-1.5 text-sm font-bold text-emerald-700"><CheckCircle2 className="size-4 shrink-0" aria-hidden /> Tus {tomorrowTotal} {tomorrowTotal === 1 ? 'cliente' : 'clientes'} de mañana ya tienen el aviso.</p>
            <button type="button" onClick={onTomorrow} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-white px-4 text-base font-extrabold text-deep ring-2 ring-inset ring-deep/30 active:scale-[0.98]">
              <CalendarDays className="size-5" aria-hidden /> Ver mañana
            </button>
          </div>
        ) : (
          <p className="rounded-2xl bg-slate-50 p-3 text-base font-bold text-slate-600">Mañana no tienes clientes por ahora.</p>
        )
      )}
    </div>
  )
}

/** Paso grande de la noche anterior: avisar a los clientes, uno por uno («Enviar en cadena»). */
function NotifyStep({ kind, next, done, index, total, skippedCount, date, firstTime, driver, onSent, onSkip, onUnskip }: {
  kind: MessageKind
  next: DriverBooking | undefined
  done: boolean
  index: number
  total: number
  skippedCount: number
  date: string
  firstTime: string | null
  driver: MessageDriver
  onSent: (b: DriverBooking) => void
  onSkip: (b: DriverBooking) => void
  onUnskip: () => void
}) {
  const today = todayIso()
  if (done)
    return (
      <div className="space-y-2 p-5 text-center">
        <BigIcon icon={CheckCircle2} tone="success" />
        <p className="font-brand text-2xl text-emerald-700">Todos tus clientes ya tienen el aviso</p>
        <p className="text-base text-slate-600">{date === addDays(today, 1) ? 'Mañana' : cap(longDay(date))} tu primera recogida es{firstTime ? ` a las ${timeLabel(firstTime)}` : ''}. ¡Descansa!</p>
      </div>
    )
  if (!next)
    return (
      <div className="space-y-3 p-5 text-center">
        <p className="text-base font-bold text-slate-600">Saltaste {skippedCount} {skippedCount === 1 ? 'cliente' : 'clientes'}.</p>
        <Button className="min-h-12 w-full text-base" onClick={onUnskip}><Undo2 className="size-5" aria-hidden /> Volver a los que salté</Button>
      </div>
    )
  const link = waLink(next.holder_phone, messageFor(kind, next, driver, today))
  return (
    <div className="space-y-4 p-5">
      <div className="text-center">
        <p className="text-sm font-extrabold uppercase tracking-wide text-azul">Lo que sigue</p>
        <p className="font-brand text-2xl text-navy">Avisa a tus clientes</p>
        <p className="text-base text-slate-600">Cliente <b>{index} de {total}</b></p>
      </div>
      <div className="rounded-2xl bg-sand/60 p-4 text-center">
        <p className="text-2xl font-extrabold text-ink">{shortName(next.holder_name)}</p>
        <p className="text-base text-slate-700">{next.pax} {next.pax === 1 ? 'pasajero' : 'pasajeros'}{next.lodging ? ` · ${next.lodging}` : ''}</p>
      </div>
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onSent(next)}
          aria-label={`${MESSAGE_LABEL[kind]} → ${next.holder_name}`}
          className="flex min-h-16 items-center justify-center gap-3 rounded-2xl bg-emerald-600 px-4 text-xl font-extrabold text-white shadow-md active:scale-[0.98]"
        >
          <MessageCircle className="size-7 shrink-0" aria-hidden /> <span className="truncate">Avisar a {shortName(next.holder_name).split(' ')[0]}</span>
        </a>
      )}
      <ol className="space-y-1 rounded-2xl bg-emerald-50 p-3 text-base text-emerald-900">
        <li>1. Toca el botón verde: se abre WhatsApp con el mensaje listo.</li>
        <li>2. En WhatsApp toca <b>Enviar</b> <SendHorizontal className="inline size-4 align-[-2px]" aria-hidden /></li>
        <li>3. Vuelve aquí: aparece el siguiente cliente.</li>
      </ol>
      <div className="flex justify-center">
        <Button small variant="ghost" onClick={() => onSkip(next)}><SkipForward className="size-4" aria-hidden /> Saltar este cliente</Button>
      </div>
    </div>
  )
}

/** Paso grande del día de la recogida: el próximo cliente, con 3 pasos numerados. */
function PickupStep({ b, driver, position, total, busy, onMessaged, onPicked, onNoShow, onOpen }: {
  b: DriverBooking
  driver: MessageDriver
  position: number
  total: number
  busy: boolean
  onMessaged: (k: MessageKind) => void
  onPicked: () => void
  onNoShow: () => void
  onOpen: () => void
}) {
  const time = pickupOf(b)
  const wa = waLink(b.holder_phone, messageFor('onway', b, driver))
  const step = (n: number, doneStep: boolean, children: React.ReactNode) => (
    <li className="flex items-center gap-3">
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-full text-base font-extrabold', doneStep ? 'bg-emerald-500 text-white' : 'bg-navy text-white')} aria-hidden>{doneStep ? <Check className="size-5" strokeWidth={3} /> : n}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
  return (
    <div className="space-y-4 p-5">
      <div className="text-center">
        <p className="text-sm font-extrabold uppercase tracking-wide text-azul">Lo que sigue · cliente {position} de {total}</p>
        <p className="font-brand text-3xl text-navy">{time ? timeLabel(time) : 'Sin hora'}</p>
      </div>
      <button type="button" onClick={onOpen} className="w-full rounded-2xl bg-sand/60 p-4 text-center" aria-label={`Ver datos de ${b.holder_name}`}>
        <p className="text-2xl font-extrabold text-ink">{shortName(b.holder_name)}</p>
        <p className="text-base text-slate-700"><b>{b.pax} {b.pax === 1 ? 'pasajero' : 'pasajeros'}</b>{b.infants ? ` + ${b.infants} ${b.infants === 1 ? 'bebé' : 'bebés'}` : ''}</p>
        <p className={cx('mt-1 flex items-center justify-center gap-1 text-lg font-bold', b.lodging ? 'text-navy' : 'text-amber-700')}><MapPin className="size-5 shrink-0" aria-hidden />{b.lodging ?? 'Sin hotel: llámalo'}</p>
        {b.source === 'proveedor' && <p className="mt-1"><Badge tone="warning">Venta de {b.seller ? shortName(b.seller).split(' ')[0] : 'proveedor'}</Badge></p>}
      </button>
      <ol className="space-y-3">
        {step(1, !!b.onway_at, wa ? (
          <a href={wa} target="_blank" rel="noopener noreferrer" onClick={() => onMessaged('onway')} className={cx('flex min-h-14 items-center justify-center gap-2 rounded-2xl px-3 text-lg font-extrabold ring-2 ring-inset active:scale-[0.98]', b.onway_at ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-emerald-600 text-white ring-emerald-600 shadow-md')}>
            <Van className="size-6 shrink-0" aria-hidden /> {b.onway_at ? 'Avisado: voy en camino' : 'Avisar: voy en camino'}
          </a>
        ) : (
          <a href={`tel:${b.holder_phone.replace(/[^\d+]/g, '')}`} className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white px-3 text-lg font-extrabold text-deep ring-2 ring-inset ring-deep/30"><Phone className="size-5" aria-hidden /> Llamar{b.contact ? ` (${b.contact})` : ''}</a>
        ))}
        {step(2, false, (
          <a href={b.lodging ? directionsTo(b.lodging) : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!b.lodging} className={cx('flex min-h-14 items-center justify-center gap-2 rounded-2xl px-3 text-lg font-extrabold ring-2 ring-inset active:scale-[0.98]', b.lodging ? 'bg-white text-deep ring-deep/30' : 'pointer-events-none bg-slate-50 text-slate-400 ring-slate-200')}>
            <Navigation className="size-6" aria-hidden /> Cómo llegar
          </a>
        ))}
        {step(3, false, (
          <button type="button" disabled={busy} onClick={onPicked} className="flex min-h-16 w-full items-center justify-center gap-2 rounded-2xl bg-navy px-3 text-xl font-extrabold text-white shadow-md active:scale-[0.98] disabled:opacity-60">
            <CheckCheck className="size-7" aria-hidden /> Ya lo recogí
          </button>
        ))}
      </ol>
      {/* Lo de menos uso, en dos botones pequeños del mismo tamaño. */}
      <div className="grid grid-cols-2 gap-2">
        <a href={`tel:${b.holder_phone.replace(/[^\d+]/g, '')}`} className={LINK_BTN}><Phone className="size-4" aria-hidden /> Llamar</a>
        <Button small disabled={busy} onClick={onNoShow}><UserX className="size-4" aria-hidden /> No salió</Button>
      </div>
    </div>
  )
}

/** Desde esta hora (Colombia) el panel le recuerda el aviso de la noche; y este tiempo antes de su primera recogida, «Voy en camino». */
const NIGHT_REMINDER_HOUR = 19
const MORNING_REMINDER_LEAD_MIN = 60

function ReminderBanner({ text, left, action }: { text: string; left: number; action?: () => void }) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-2xl bg-sun/70 p-3 ring-2 ring-inset ring-navy/15">
      <BellRing className="size-6 shrink-0 text-navy" aria-hidden />
      <p className="min-w-0 flex-1 text-sm font-bold text-navy">{text} · <span className="tabular-nums">faltan {left}</span></p>
      {action && <button type="button" onClick={action} className="shrink-0 rounded-full bg-navy px-3 py-2 text-xs font-extrabold text-white">Ir</button>}
    </div>
  )
}

/** Ícono de cada aviso (en lugar de los emojis 🌙 y 🚐): la noche anterior y «voy en camino». */
const MESSAGE_ICONS: Record<MessageKind, LucideIcon> = { night: Moon, onway: Van }

/** Tarjeta de una recogida: hora, cliente, hotel y los botones grandes (recogido, WhatsApp, llamar). */
function PickupCard({ b, driver, busy, onStatus, onMessaged, onOpen }: {
  b: DriverBooking
  driver: MessageDriver
  busy: boolean
  onStatus: (s: PickupStatus) => void
  onMessaged: (k: MessageKind) => void
  onOpen: () => void
}) {
  const time = pickupOf(b)
  const kind = dueKind(b)
  const done = b.pickup_status !== 'pending'
  return (
    <li className={cx('overflow-hidden rounded-2xl bg-white shadow-card ring-1 transition', b.pickup_status === 'picked_up' ? 'ring-emerald-300' : b.pickup_status === 'no_show' ? 'ring-slate-200 opacity-75' : 'ring-sea/20')}>
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 p-4 text-left" aria-label={`Ver detalle de ${b.holder_name}`}>
        <span className={cx('grid w-[4.5rem] shrink-0 rounded-xl px-1 py-1.5 text-center', done ? 'bg-slate-100 text-slate-500' : 'bg-sand text-navy')}>
          <span className="text-[10px] font-extrabold uppercase">Recoger</span>
          <span className="text-base font-extrabold leading-tight tabular-nums">{time ? timeLabel(time).replace(' a. m.', '').replace(' p. m.', '') : '—'}</span>
          <span className="text-[10px] font-bold">{time ? (Number(time.slice(0, 2)) >= 12 ? 'p. m.' : 'a. m.') : 'sin hora'}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <b className={cx('block truncate text-base', done ? 'text-slate-500 line-through decoration-2' : 'text-ink')} title={b.holder_name}>{shortName(b.holder_name)}</b>
            <ChevronRight className="mt-0.5 size-5 shrink-0 text-slate-300" aria-hidden />
          </span>
          <span className="block text-sm text-slate-600"><b className="text-navy">{b.pax} {b.pax === 1 ? 'pasajero' : 'pasajeros'}</b>{b.infants ? ` + ${b.infants} ${b.infants === 1 ? 'bebé' : 'bebés'}` : ''}</span>
          {b.source === 'proveedor' && (
            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
              <Badge tone="warning">Venta de {b.seller ? shortName(b.seller).split(' ')[0] : 'proveedor'}</Badge>
              {b.contact && !b.holder_phone && <span className="font-bold text-sky-800">{b.contact}</span>}
            </span>
          )}
          <span className={cx('mt-0.5 flex items-center gap-1 text-sm font-semibold', b.lodging ? 'text-navy' : 'text-amber-700')}>
            <MapPin className="size-4 shrink-0" aria-hidden /><span className="truncate">{b.lodging ?? 'Sin hotel registrado'}</span>
          </span>
        </span>
      </button>
      {/* Los 2 avisos por WhatsApp, con su nombre: el que toca ahora resaltado; los ya enviados dicen «Enviado» y la hora, debajo
          (antes la hora iba al lado y cortaba el nombre del aviso). Los dos del mismo alto. */}
      <div className="grid grid-cols-2 gap-2 border-t border-slate-100 px-2.5 pt-2.5">
        {(['night', 'onway'] as const).map((k) => {
          const link = waLink(b.holder_phone, messageFor(k, b, driver))
          const sent = sentAt(k, b)
          const due = k === kind && !sent && b.pickup_status === 'pending'
          const Icon = MESSAGE_ICONS[k]
          const cls = cx(
            'flex min-h-12 min-w-0 flex-col items-center justify-center rounded-xl px-2 text-[13px] font-extrabold leading-tight ring-1 ring-inset active:scale-[0.98]',
            sent ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : due ? 'bg-emerald-600 text-white ring-emerald-600 shadow-sm' : 'bg-white text-emerald-700 ring-emerald-200',
          )
          const body = (
            <>
              <span className="flex max-w-full items-center gap-1.5"><Icon className="size-4 shrink-0" aria-hidden /><span className="truncate">{MESSAGE_LABEL[k]}</span></span>
              {sent && <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold opacity-80"><Check className="size-3 shrink-0" strokeWidth={3} aria-hidden />Enviado {clock(sent)}</span>}
            </>
          )
          return link ? (
            <a key={k} href={link} target="_blank" rel="noopener noreferrer" onClick={() => onMessaged(k)} aria-label={`${MESSAGE_LABEL[k]} por WhatsApp a ${b.holder_name}`} className={cls}>{body}</a>
          ) : <span key={k} className={cx(cls, 'opacity-40')} title="Celular no válido para WhatsApp">{body}</span>
        })}
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-2 p-2.5">
        {b.pickup_status === 'pending' ? (
          <button type="button" disabled={busy} onClick={() => onStatus('picked_up')} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-navy px-3 text-base font-extrabold text-white shadow-sm active:scale-[0.98] disabled:opacity-60">
            <CheckCheck className="size-5" aria-hidden /> Recogido
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => onStatus('pending')} className={cx('flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 text-sm font-extrabold ring-1 ring-inset active:scale-[0.98] disabled:opacity-60', b.pickup_status === 'picked_up' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200')}>
            {STATUS_TEXT[b.pickup_status]} {clock(b.pickup_status_at)} <Undo2 className="size-4" aria-label="Deshacer" />
          </button>
        )}
        <a href={`tel:${b.holder_phone.replace(/[^\d+]/g, '')}`} aria-label={`Llamar a ${b.holder_name}`} className="grid size-12 place-items-center rounded-xl bg-white text-deep ring-1 ring-inset ring-deep/20 active:scale-95">
          <Phone className="size-5" aria-hidden />
        </a>
      </div>
    </li>
  )
}

/** Ubicación exacta (catálogo de hoteles) de los lugares de la ruta, por el nombre que quedó en la reserva. Si falla, se busca por nombre. */
function useStopCoords(places: string[]): PlaceCoords {
  const key = [...new Set(places)].sort().join('|')
  const [state, setState] = useState<{ key: string; coords: PlaceCoords }>({ key: '', coords: {} })
  useEffect(() => {
    if (!key) return
    let off = false
    api.rpc<{ query: string; lat: number; lng: number }[]>('lodgings_by_names', { p_names: key.split('|') })
      .then((r) => { if (!off) setState({ key, coords: Object.fromEntries((r.result ?? []).map((x) => [x.query, { lat: x.lat, lng: x.lng }])) }) })
      .catch(() => undefined)
    return () => { off = true }
  }, [key])
  return state.key === key ? state.coords : {}
}

/** Ruta aproximada: paradas en orden de hora de recogida y, al final, la oficina. Se abre en Google Maps (navegación paso a paso). */
function RouteCard({ rows, destination }: { rows: DriverBooking[]; destination: { name: string; query: string } }) {
  const [open, setOpen] = useState(false)
  const { stops, withoutHotel } = routeStops(rows)
  const coords = useStopCoords(open ? stops.map((s) => s.place) : [])
  if (!stops.length && !withoutHotel.length) return null
  const links = routeLinks(stops, destination, coords)
  return (
    <Card>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 text-left">
        <span className="flex items-center gap-2 font-extrabold text-navy"><Route className="size-5 text-deep" aria-hidden /> Ruta aproximada · {stops.length} {stops.length === 1 ? 'parada' : 'paradas'}</span>
        <ChevronRight className={cx('size-5 text-slate-400 transition', open && 'rotate-90')} aria-hidden />
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <ol className="relative space-y-0">
            {stops.map((s, i) => (
              <li key={s.place} className="flex gap-3 pb-3">
                <span className="flex flex-col items-center">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-deep text-xs font-extrabold text-white">{i + 1}</span>
                  <span className="w-0.5 flex-1 bg-deep/20" aria-hidden />
                </span>
                <span className="min-w-0 flex-1 pt-0.5">
                  <span className="flex items-baseline justify-between gap-2">
                    <b className="truncate text-sm text-ink">{s.place}</b>
                    {s.time && <span className="shrink-0 text-xs font-extrabold tabular-nums text-navy">{timeLabel(s.time)}</span>}
                  </span>
                  <span className="block truncate text-xs text-slate-500">{s.bookings.map((b) => shortName(b.holder_name)).join(', ')} · {s.pax} pax</span>
                  <span className="flex flex-wrap items-center gap-x-2">
                    <a href={directionsTo(s.place, coords)} target="_blank" rel="noopener noreferrer" className="text-xs font-extrabold text-deep underline">Cómo llegar</a>
                    {coords[s.place] && <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700"><MapPinCheck className="size-3.5" aria-hidden /> Ubicación exacta</span>}
                  </span>
                </span>
              </li>
            ))}
            <li className="flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-azul text-white" aria-hidden><Flag className="size-4" /></span>
              <b className="pt-1 text-sm text-ink">{cap(destination.name)}</b>
            </li>
          </ol>
          {withoutHotel.length > 0 && <Notice tone="warning">{withoutHotel.length} {withoutHotel.length === 1 ? 'reserva no tiene' : 'reservas no tienen'} hotel ({withoutHotel.map((b) => shortName(b.holder_name)).join(', ')}): escríbeles para confirmar dónde los recoges.</Notice>}
          <div className="space-y-2">
            {links.map((l) => (
              <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-deep px-4 text-sm font-extrabold text-white shadow-sm active:scale-[0.98]">
                <Navigation className="size-5" aria-hidden /> {l.label}
              </a>
            ))}
          </div>
          <p className="text-center text-xs text-slate-500">Ordenada por hora de recogida. El orden real lo decides tú según el tráfico.</p>
        </div>
      )}
    </Card>
  )
}

/** Detalle de una recogida: datos del cliente, hora asignada, mensaje que se le enviará y los estados. */
function DetailSheet({ b, driver, onClose, onStatus, onMessaged, onTime }: {
  b: DriverBooking
  driver: MessageDriver
  onClose: () => void
  onStatus: (s: PickupStatus) => void
  onMessaged: (k: MessageKind) => void
  onTime: (t: string | null) => Promise<unknown>
}) {
  const [kind, setKind] = useState<MessageKind>(dueKind(b))
  const suggested = suggestedPickup(b.experience_id, departureOf(b))
  const [time, setTime] = useState(pickupOf(b) ?? '')
  const save = useAction(async (t: string | null) => {
    await onTime(t)
  })
  const wa = waLink(b.holder_phone, messageFor(kind, b, driver))
  const sent = sentAt(kind, b)
  const past = b.date < todayIso()
  return (
    <Modal title={shortName(b.holder_name)} onClose={onClose}>
      <div className="space-y-4">
        <ul className="divide-y divide-slate-100 rounded-2xl bg-white text-sm ring-1 ring-slate-200">
          <li className="flex justify-between gap-3 px-3 py-2.5"><span className="text-slate-500">Cliente</span><b className="text-right">{b.holder_name}</b></li>
          <li className="flex justify-between gap-3 px-3 py-2.5"><span className="text-slate-500">Celular</span><a className="font-bold text-deep underline" href={`tel:${b.holder_phone.replace(/[^\d+]/g, '')}`}>{b.holder_phone}</a></li>
          <li className="flex justify-between gap-3 px-3 py-2.5"><span className="text-slate-500">Personas</span><b className="text-right">{peopleText(b.adults, b.children, b.infants)}</b></li>
          <li className="flex justify-between gap-3 px-3 py-2.5"><span className="text-slate-500">Experiencia</span><b className="text-right">{productLabel(b.experience_id)}{departureOf(b) ? ` · salida ${turnLabel(departureOf(b)!)}` : ''}</b></li>
          <li className="flex justify-between gap-3 px-3 py-2.5"><span className="text-slate-500">Fecha</span><b className="text-right">{cap(longDay(b.date))}</b></li>
          <li className="flex items-start justify-between gap-3 px-3 py-2.5">
            <span className="text-slate-500">Recogida</span>
            {b.lodging ? (
              <a className="text-right font-bold text-deep underline" href={directionsTo(b.lodging)} target="_blank" rel="noopener noreferrer">{b.lodging}</a>
            ) : <b className="text-right text-amber-700">Sin hotel registrado</b>}
          </li>
        </ul>

        <form className="space-y-2 rounded-2xl bg-sand/60 p-3" onSubmit={(e) => { e.preventDefault(); void save.run(time || null) }}>
          <Field label="Hora de recogida" hint={suggested ? `Sugerida: ${timeLabel(suggested)} (30 min antes de la salida).` : undefined}>
            {(id) => <TextInput id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} disabled={past} />}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" small busy={save.busy} disabled={past || (time || null) === (b.pickup_time ?? suggested ?? null)}><Clock className="size-4" aria-hidden /> Guardar hora</Button>
            {b.pickup_time && suggested && b.pickup_time !== suggested && !past && <Button small onClick={() => { setTime(suggested); void save.run(null) }}>Usar la sugerida</Button>}
          </div>
          {save.error && <Notice tone="danger">{save.error}</Notice>}
        </form>

        <div className="space-y-2">
          <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Avisos al cliente</p>
          <div role="group" aria-label="Aviso" className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
            {(['night', 'onway'] as const).map((k, i) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cx('inline-flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 text-sm font-extrabold transition', kind === k ? 'bg-white text-navy shadow-sm' : 'text-slate-600')}>
                {i + 1}. {MESSAGE_LABEL[k]}
                {sentAt(k, b) && <Check className="size-4 shrink-0 text-emerald-600" strokeWidth={3} aria-label="enviado" />}
              </button>
            ))}
          </div>
          <p className="text-xs font-medium text-slate-500">{kind === 'night' ? 'La noche anterior: confirma la hora y el lugar.' : 'Al salir hacia su hotel, para que esté listo.'}</p>
          <WaPreview text={messageFor(kind, b, driver)} />
          {wa ? (
            // «WhatsApp» (o «Reenviar»), como en el resto del panel: el aviso que se manda es el de la pestaña elegida.
            <a href={wa} target="_blank" rel="noopener noreferrer" onClick={() => onMessaged(kind)} className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-emerald-600 px-4 text-base font-extrabold text-white shadow-sm active:scale-[0.98]">
              <MessageCircle className="size-5" aria-hidden /> {sent ? 'Reenviar' : 'WhatsApp'}
            </a>
          ) : <Notice tone="warning">El celular del cliente no es válido para WhatsApp.</Notice>}
          {sent && <p className="text-center text-xs font-bold text-emerald-700">Enviado el {stamp(sent)}</p>}
        </div>

        <div className="grid grid-cols-3 gap-2">
          {([['picked_up', 'Recogido', CheckCheck], ['no_show', 'No salió', UserX], ['pending', 'Por recoger', Undo2]] as const).map(([s, l, Icon]) => (
            <button
              key={s}
              type="button"
              aria-pressed={b.pickup_status === s}
              onClick={() => onStatus(s)}
              className={cx('flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-extrabold ring-1 ring-inset', b.pickup_status === s ? (s === 'picked_up' ? 'bg-emerald-600 text-white ring-emerald-600' : s === 'no_show' ? 'bg-slate-600 text-white ring-slate-600' : 'bg-deep text-white ring-deep') : 'bg-white text-navy ring-slate-200')}
            >
              <Icon className="size-5" aria-hidden /> {l}
            </button>
          ))}
        </div>
        <p className="text-center text-xs font-medium text-slate-500">«Recogido» y «No salió» son tu control de la ruta: no cambian la reserva.</p>
      </div>
    </Modal>
  )
}

// ============================================================================================================
// 2. Cupos (solo lectura)
// ============================================================================================================
export function SeatsPage() {
  const profile = useDriverProfile()
  const products = sortProducts(profile.data?.products.map((p) => p.experience_id) ?? [])
  const [chosen, setChosen] = useState('')
  const product = chosen && products.includes(chosen) ? chosen : (products[0] ?? '')
  const [start, setStart] = useState(todayIso())
  const [picked, setPicked] = useState<AdminSlot | null>(null)
  const board = useSeatsWeek(product, start)
  const slots = (board.data?.slots ?? []) as AdminSlot[]
  return (
    <div className="space-y-4">
      {profile.data && products.length === 0 && <NoProducts />}
      <ProductTabs products={products} value={product} onChange={setChosen} />
      {product && <WeekPager start={start} onChange={setStart} />}
      {board.loading && <Loading />}
      {board.error && !board.data && <ErrorState message={board.error.message} onRetry={board.reload} />}
      {slots.length > 0 && (
        <Card title={productLabel(product)} action={<span className="text-xs font-bold text-navy/65">{capacityText(slots)}</span>}>
          <SeatsGrid slots={slots} from={start} onPick={(x) => setPicked(x as AdminSlot)} />
          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
            <SeatsLegend />
            <p className="text-xs text-slate-500">Solo consulta: los cupos los cambia el administrador.</p>
          </div>
        </Card>
      )}
      {picked && <SlotSheet s={picked} onClose={() => setPicked(null)} />}
    </div>
  )
}

// ============================================================================================================
// 3. Mi perfil (datos que van en el mensaje al cliente)
// ============================================================================================================
export function ProfilePage() {
  const { signOut } = useAdmin()
  const profile = useDriverProfile()
  const p = profile.data
  const templates = useMessageTemplates()
  const [f, setF] = useState<{ phone: string; vehicle: string; plate: string } | null>(null)
  const form = f ?? { phone: p?.phone ?? '', vehicle: p?.vehicle ?? '', plate: p?.plate ?? '' }
  const save = useAction(async () => {
    await api.rpc('driver_save_profile', { p_phone: form.phone, p_vehicle: form.vehicle, p_plate: form.plate })
    setF(null)
    profile.reload()
  })
  if (profile.loading) return <Loading />
  if (profile.error && !p) return <ErrorState message={profile.error.message} onRetry={profile.reload} />
  if (!p) return null
  const sample: DriverBooking = {
    id: 'ejemplo', date: addDays(todayIso(), 1), experience_id: p.products[0]?.experience_id ?? 'parasail', slot_id: '', start_time: '05:30', turn: '05:30',
    plan_name: null, holder_name: 'Ana Pérez', holder_phone: '', lodging: 'Hotel Sol Caribe', adults: 2, children: 0, infants: 0, pax: 2,
    booking_status: 'confirmed', pickup_status: 'pending', pickup_time: null, pickup_status_at: null, messaged_at: null, onway_at: null,
  }
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-center gap-3">
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-sea text-lg font-extrabold text-navy">{p.full_name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('')}</span>
          <div className="min-w-0">
            <p className="truncate font-brand text-2xl leading-tight text-navy">{p.full_name}</p>
            <p className="truncate text-sm font-semibold text-slate-600">{p.email}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">{sortProducts(p.products.map((x) => x.experience_id)).map((x) => <Badge key={x} tone="info">{productLabel(x)}</Badge>)}</div>
      </Card>
      <Card title="Tus datos para el cliente">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Vehículo" hint="Ej.: Van blanca, Buseta azul">{(id) => <TextInput id={id} value={form.vehicle} maxLength={60} onChange={(e) => setF({ ...form, vehicle: e.target.value })} />}</Field>
            <Field label="Placa">{(id) => <TextInput id={id} value={form.plate} maxLength={12} autoCapitalize="characters" onChange={(e) => setF({ ...form, plate: e.target.value.toUpperCase() })} />}</Field>
          </div>
          <Field label="Tu celular (opcional)">{(id) => <TextInput id={id} type="tel" inputMode="tel" value={form.phone} onChange={(e) => setF({ ...form, phone: e.target.value })} />}</Field>
          {save.error && <Notice tone="danger">{save.error}</Notice>}
          <Button type="submit" variant="primary" className="w-full sm:w-auto" busy={save.busy} disabled={!f}>Guardar</Button>
        </form>
      </Card>
      <Card title="Así se ven tus avisos">
        {/* Uno al lado del otro en el computador (sin hueco a la derecha); uno debajo del otro en el celular. */}
        <div className="grid gap-3 md:grid-cols-2">
          {(['night', 'onway'] as const).map((k, i) => {
            const Icon = MESSAGE_ICONS[k]
            return (
              <div key={k} className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-navy/60"><Icon className="size-4" aria-hidden /> {i + 1}. {MESSAGE_LABEL[k]}</p>
                <WaPreview text={messageFor(k, sample, { full_name: p.full_name, vehicle: form.vehicle || null, plate: form.plate || null, templates })} />
              </div>
            )
          })}
        </div>
      </Card>
      <Button className="min-h-12 w-full" onClick={signOut}><LogOut className="size-4" aria-hidden /> Cerrar sesión</Button>
    </div>
  )
}
