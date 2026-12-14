import { useState } from 'react'
import { CustomerName } from '../customers/CustomerDrawer'
import { BadgeCheck, BellRing, CalendarClock, CircleDollarSign, ClipboardCheck, Download, History, MessageCircle, Sun, Truck, Users, Wallet } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useDebounced, usePage, useQuery } from '../hooks'
import { ATTENDANCE, BOOKING_STATUS, EXPERIENCES, SLOTS, SLOT_TIME, expLabel } from '../labels'
import { day, longDay, money, relativeDay, timeLabel, todayIso, waDigits } from '../format'
import { ChatLink } from '../ChatLink'
import { AttendanceBar, ChangeModal, ManualPaymentModal } from '../Actions'
import { LodgingLine, LodgingModal } from '../LodgingChange'
import { Badge, Button, Card, Empty, ErrorState, FilterBar, LINK_BTN, Loading, PageTitle, Pagination, RefreshButton, SearchInput, Segmented, Select, StatusBadge, cx } from '../ui'

interface OpsRow {
  id: string; date: string; slot_id: string; experience_id: string; pax: number; adults: number; children: number; infants?: number
  // Venta manual (WhatsApp / llamada): su producto y su hora vienen escritos, no de la lista de la web.
  sale_channel?: string; plan_name?: string | null; hotel_name?: string | null; start_time?: string | null
  holder_name: string; holder_phone: string | null; lodging: string | null; provider_name: string | null; payable_cop: number | null; paid_cop: number | null; balance_due_cop: number | null
  booking_status: string; attendance_status: string; notes: string | null; original_date: string | null; reschedule_count: number; pending_changes: number
}

const RANGES = [
  { id: 'today', label: 'Hoy', icon: Sun },
  { id: 'upcoming', label: 'Próximas', icon: CalendarClock },
  { id: 'past', label: 'Pasadas', icon: History },
] as const
type Range = (typeof RANGES)[number]['id']

/** La hora de salida, tal como se le dice al cliente: «5:30 a. m.». La de la web sale de su horario; la de una venta manual viene escrita. */
export function departure(r: Pick<OpsRow, 'slot_id' | 'experience_id' | 'start_time'>): string {
  return r.slot_id !== 'manual' ? (SLOT_TIME[r.experience_id]?.[r.slot_id] ?? '') : timeLabel(r.start_time)
}

/** Minutos desde la medianoche de «5:30 a. m.» / «6:15 p. m. (recogida…)», para ordenar las salidas del día; sin hora, al final. */
export function departureMinutes(text: string): number {
  const m = /^(\d{1,2}):(\d{2})\s*([ap])/i.exec(text)
  if (!m) return 24 * 60
  return ((Number(m[1]) % 12) + (m[3]!.toLowerCase() === 'p' ? 12 : 0)) * 60 + Number(m[2])
}

/** Las reservas de la página, juntas por día y, dentro del día, por hora de salida. */
export function groupByDay<T extends Pick<OpsRow, 'date' | 'slot_id' | 'experience_id' | 'start_time'>>(rows: T[]): { date: string; rows: T[] }[] {
  const out: { date: string; rows: T[] }[] = []
  for (const r of rows) {
    const g = out.find((x) => x.date === r.date)
    if (g) g.rows.push(r)
    else out.push({ date: r.date, rows: [r] })
  }
  for (const g of out) g.rows = g.rows.map((r, i) => ({ r, i, m: departureMinutes(departure(r)) })).sort((a, b) => a.m - b.m || a.i - b.i).map((x) => x.r)
  return out
}

/** Borde de la tarjeta según la asistencia: de un vistazo se ve qué falta por marcar. */
const EDGE: Record<string, string> = { pending: 'border-l-slate-300', attended: 'border-l-emerald-500', no_show: 'border-l-rose-500', incident: 'border-l-amber-400' }

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** La hora de recogida que trae un horario de la web entre paréntesis («6:15 p. m. (recogida 5:30 p. m.)» → «5:30 p. m.»). */
const pickupOf = (text: string): string | null => /\(recogida ([^)]+)\)/.exec(text)?.[1] ?? null

/**
 * La hora en una ficha a la izquierda: es lo primero que se busca en la operación («5:30» grande, «a. m.» debajo). La hora de recogida,
 * si la hay, no se apila aquí (quedaba en cuatro renglones diminutos): va junto a la experiencia.
 */
function TimeChip({ text }: { text: string }) {
  const m = /^(\d{1,2}:\d{2})\s*(.*?)\s*(?:\(recogida [^)]+\))?$/.exec(text)
  return (
    <div className="grid w-[4.5rem] shrink-0 place-items-center self-start rounded-2xl bg-sea-50 px-1 py-2 text-center text-navy ring-1 ring-sea/25 sm:w-20">
      {m ? (
        <p aria-label={`Hora: ${text}`}>
          <span className="block font-brand text-xl leading-none tabular-nums sm:text-2xl">{m[1]}</span>
          <span className="mt-0.5 block text-[11px] font-extrabold leading-tight text-navy/70">{m[2]}</span>
        </p>
      ) : (
        <p className="text-[11px] font-extrabold leading-tight text-navy/60">Sin hora</p>
      )}
    </div>
  )
}

/** El pago en un renglón de la ficha: «Pagado» si no debe nada; si debe, cuánto falta (resaltado) y cuánto lleva abonado. */
function MoneyLine({ r }: { r: OpsRow }) {
  const due = r.balance_due_cop ?? 0
  if (due <= 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800">
        <BadgeCheck className="size-4 shrink-0" aria-hidden /> Pagado <span className="tabular-nums">{money(r.payable_cop)}</span>
      </span>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 font-extrabold text-amber-900 ring-1 ring-amber-300">
        <CircleDollarSign className="size-4 shrink-0" aria-hidden /> Por cobrar <span className="tabular-nums">{money(due)}</span>
      </span>
      <span className="text-xs font-semibold text-slate-600">Abonado <span className="tabular-nums">{money(r.paid_cop)}</span> de <span className="tabular-nums">{money(r.payable_cop)}</span></span>
    </span>
  )
}

/** Vista operativa para todos los roles: qué reservas hay, quién viene y si asistió. Sin precios ni pagos (la base los recorta por rol). */
export default function Operation() {
  const { me } = useAdmin()
  const [range, setRange] = useState<Range>('today')
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  const [experience, setExperience] = useState('')
  const [page, setPage] = usePage(`${range}|${q}|${experience}`)
  const today = todayIso()
  const res = useQuery<Page<OpsRow>>(
    'ops-bookings',
    { ...(range === 'today' ? { today: 1 } : range === 'upcoming' ? { upcoming: 1 } : { to: today }), q: q || undefined, experience: experience || undefined, page, size: 20, sort: range === 'past' ? 'date.desc' : 'date.asc' },
    { refreshMs: 30_000 },
  )
  const [change, setChange] = useState<OpsRow | null>(null)
  const [hotel, setHotel] = useState<OpsRow | null>(null)
  const [pay, setPay] = useState<OpsRow | null>(null)
  // Todos los que entran a Operación ven el dinero: el asesor en sus ventas y el proveedor (la operación) en todas.
  const canCollect = true
  const rows = res.data?.rows ?? []
  const groups = groupByDay(rows)
  // El resumen solo cuando TODO lo de la vista está en pantalla (con varias páginas diría menos de lo que hay).
  const whole = !!res.data && rows.length > 0 && res.data.total <= rows.length
  const live = rows.filter((r) => r.booking_status !== 'cancelled')
  const markable = live.filter((r) => r.date <= today)
  const unmarked = markable.filter((r) => r.attendance_status === 'pending').length
  const dueTotal = canCollect ? live.reduce((n, r) => n + Math.max(0, r.balance_due_cop ?? 0), 0) : 0
  const showDue = canCollect && live.some((r) => r.payable_cop !== null)
  const facts = 2 + (markable.length > 0 ? 1 : 0) + (showDue ? 1 : 0)

  return (
    <>
      <PageTitle title="Operación" sub={me.role === 'advisor' ? 'Tus ventas: quién viene, a qué hora y si asistió' : 'Quién viene, a qué hora y si asistió'} actions={<><RefreshButton onClick={res.reload} busy={res.refreshing} /><a href={api.exportUrl({ report: 'ops_bookings', ...(range === 'today' ? { today: 1 } : range === 'upcoming' ? { upcoming: 1 } : { to: today }) })} className={LINK_BTN}><Download className="size-4" aria-hidden /> Exportar</a></>} />

      {/* Qué se está viendo y cómo filtrarlo: una sola barra. */}
      <FilterBar>
        <Segmented label="Qué reservas ver" value={range} onChange={setRange} options={RANGES.map((o) => ({ id: o.id, label: o.label, icon: o.icon }))} />
        <SearchInput label="Buscar cliente" placeholder="Buscar cliente" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Experiencia" className="min-w-[12rem] flex-1 sm:max-w-xs" value={experience} onChange={(e) => setExperience(e.target.value)}>
          <option value="">Todas las experiencias</option>
          {Object.entries(EXPERIENCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </FilterBar>

      {whole && (
        // Tantas columnas como datos (2 a 4): la fila queda llena y, en el celular, el último dato impar va a todo el ancho.
        <dl aria-label="Resumen de esta vista" className={cx('mb-3 grid grid-cols-2 gap-2 [&>div:last-child:nth-child(odd)]:col-span-2 sm:[&>div:last-child:nth-child(odd)]:col-span-1', FACT_COLS[facts])}>
          <Fact icon={ClipboardCheck} label="Reservas" value={String(live.length)} tone="sea" />
          <Fact icon={Users} label="Pasajeros" value={String(live.reduce((n, r) => n + r.pax, 0))} tone="sand" />
          {markable.length > 0 && <Fact icon={BadgeCheck} label="Asistencia" value={unmarked === 0 ? 'Todo marcado' : `Faltan ${unmarked} por marcar`} tone={unmarked === 0 ? 'palm' : 'white'} small />}
          {showDue && <Fact icon={CircleDollarSign} label="Por cobrar" value={dueTotal > 0 ? money(dueTotal) : 'Nada pendiente'} tone={dueTotal > 0 ? 'amber' : 'palm'} small={dueTotal <= 0} />}
        </dl>
      )}

      {res.loading && <Card pad={false}><Loading rows={5} /></Card>}
      {res.error && !res.data && <Card pad={false}><ErrorState message={res.error.message} onRetry={res.reload} /></Card>}
      {res.data && rows.length === 0 && <Card pad={false}><Empty title={range === 'today' ? 'No hay actividades para hoy' : 'No hay reservas en esta vista'} hint="Las reservas aparecen aquí cuando están confirmadas." /></Card>}

      <div className="space-y-4">
        {groups.map((g) => (
          <section key={g.date} aria-label={longDay(g.date)}>
            <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 px-1">
              <h2 className="font-brand text-lg leading-tight text-navy">{cap(relativeDay(g.date, today))} <span className="font-sans text-sm font-bold text-navy/70">· {longDay(g.date)}</span></h2>
              <p className="text-xs font-bold text-navy/70">{plural(g.rows.length, 'reserva', 'reservas')} · {plural(g.rows.reduce((n, r) => n + r.pax, 0), 'pasajero', 'pasajeros')}</p>
            </header>
            <ul className="space-y-2.5">
              {g.rows.map((r) => {
                const wa = !!waDigits(r.holder_phone)
                const cancelled = r.booking_status === 'cancelled'
                const canMark = r.date <= today && !cancelled
                const slot = r.slot_id !== 'manual' ? SLOTS[r.slot_id] : undefined
                const pickup = pickupOf(departure(r))
                const due = canCollect && r.balance_due_cop !== null && r.balance_due_cop > 0
                // «Finalizada» no dice nada nuevo cuando ya está marcada la asistencia: sobra.
                const showStatus = r.booking_status !== 'confirmed' && !(r.booking_status === 'completed' && r.attendance_status !== 'pending')
                return (
                  <li key={r.id} className={cx('rounded-2xl border-l-[5px] bg-white shadow-card ring-1 ring-sea/15', cancelled ? 'border-l-slate-300 opacity-75' : (EDGE[r.attendance_status] ?? EDGE.pending))}>
                    <div className="flex gap-3 p-3 sm:p-4">
                      <TimeChip text={departure(r)} />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                          <div className="min-w-0">
                            <p className="break-words text-base font-extrabold leading-tight text-slate-900"><CustomerName name={r.holder_name} phone={r.holder_phone} /></p>
                            <p className="text-sm font-semibold text-deep">{expLabel(r.experience_id, r.plan_name, r.hotel_name)}{slot && <span className="font-medium text-slate-600"> · {slot}</span>}{pickup && <span className="font-medium text-slate-600"> · <span className="whitespace-nowrap">recogida {pickup}</span></span>}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                            {/* «Pendiente» a secas no dice de qué: el día de la actividad es «Falta marcar asistencia»; antes de ese día no hay nada que marcar. */}
                            {r.attendance_status !== 'pending' ? <StatusBadge dict={ATTENDANCE} value={r.attendance_status} /> : canMark ? <Badge tone="warning">Falta marcar asistencia</Badge> : null}
                            {showStatus && <StatusBadge dict={BOOKING_STATUS} value={r.booking_status} />}
                            {r.pending_changes > 0 && <Badge tone="warning">{r.pending_changes} novedad pendiente</Badge>}
                          </div>
                        </div>
                        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
                          <li className="inline-flex items-center gap-1.5"><Users className="size-4 shrink-0 text-deep/70" aria-hidden /><span><b>{r.pax} pasajero{r.pax === 1 ? '' : 's'}</b>{r.children > 0 && ` (${r.children} niño${r.children === 1 ? '' : 's'})`}{(r.infants ?? 0) > 0 && <span className="text-slate-500"> · + {r.infants} infante{r.infants === 1 ? '' : 's'} (0-4 años, sin cupo)</span>}</span></li>
                          {r.provider_name && <li className="inline-flex items-center gap-1.5"><Truck className="size-4 shrink-0 text-deep/70" aria-hidden /><span>Proveedor: {r.provider_name}</span></li>}
                          {canCollect && r.payable_cop !== null && <li className="inline-flex items-center"><MoneyLine r={r} /></li>}
                        </ul>
                        {/* El hotel se cambia aquí mismo (directo, sin aprobación); si no tiene, se ve que falta. */}
                        {(r.lodging || (!cancelled && r.date >= today)) && <LodgingLine lodging={r.lodging} onEdit={!cancelled && r.date >= today ? () => setHotel(r) : undefined} />}
                        {r.original_date && <p className="text-xs font-semibold text-sky-700">Reprogramada desde el {day(r.original_date)}</p>}
                        {r.notes && <p className="whitespace-pre-line rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{r.notes}</p>}
                      </div>
                    </div>
                    {/* Abajo, en una sola franja: la asistencia a la izquierda y las acciones a la derecha. En el celular las acciones van en
                        dos columnas iguales (y «Cobré el saldo» a todo el ancho), sin botones sueltos en otra línea. */}
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t-2 border-navy/5 bg-cream/30 px-3 py-2.5 sm:px-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {canMark ? <AttendanceBar bookingId={r.id} current={r.attendance_status} isAdmin={me.role === 'admin'} onDone={res.reload} /> : <span className="text-xs font-semibold text-slate-600">La asistencia se marca desde el día de la actividad.</span>}
                      </div>
                      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
                        {due && <Button small variant="primary" className="col-span-2" onClick={() => setPay(r)}><Wallet className="size-4" aria-hidden /> Cobré el saldo</Button>}
                        <Button small className={cx(!wa && 'col-span-2')} onClick={() => setChange(r)}><BellRing className="size-4" aria-hidden /> Novedad</Button>
                        <ChatLink phone={r.holder_phone} name={r.holder_name} label={`Escribirle a ${r.holder_name}`} className="inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 text-sm font-bold text-emerald-800 ring-2 ring-inset ring-emerald-200 hover:bg-emerald-50"><MessageCircle className="size-4" aria-hidden /> WhatsApp</ChatLink>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
      {res.data && res.data.total > res.data.size && <Card pad={false} className="mt-3"><Pagination page={res.data.page} size={res.data.size} total={res.data.total} onPage={setPage} /></Card>}
      {change && <ChangeModal bookingId={change.id} name={change.holder_name} currentExperience={change.experience_id} slotId={change.slot_id} role={me.role} onClose={() => setChange(null)} onDone={res.reload} />}
      {hotel && <LodgingModal bookingId={hotel.id} name={hotel.holder_name} current={hotel.lodging} onClose={() => setHotel(null)} onDone={res.reload} />}
      {pay && <ManualPaymentModal bookingId={pay.id} name={pay.holder_name} balance={pay.balance_due_cop ?? 0} isAdmin={me.role === 'admin'} providerName={(pay as { provider_name?: string | null }).provider_name} experienceId={pay.experience_id} onClose={() => setPay(null)} onDone={res.reload} />}
    </>
  )
}

const FACT_COLS: Record<number, string> = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4' }
const FACT_TONE = { sea: 'bg-lagoon/35', sand: 'bg-sand/60', palm: 'bg-palm/35', amber: 'bg-amber-100 ring-1 ring-amber-300', white: 'bg-white ring-2 ring-navy/10' } as const

/** Un dato del resumen de la vista (reservas, pasajeros, asistencia, por cobrar). */
function Fact({ icon: Icon, label, value, tone, small }: { icon: typeof Users; label: string; value: string; tone: keyof typeof FACT_TONE; small?: boolean }) {
  return (
    <div className={cx('flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-navy', FACT_TONE[tone])}>
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-white/70"><Icon className="size-[18px]" /></span>
      <div className="min-w-0">
        <dt className="text-[11px] font-extrabold uppercase tracking-wide text-navy/70">{label}</dt>
        <dd className={cx('font-brand leading-tight tabular-nums', small ? 'text-sm sm:text-base' : 'text-lg sm:text-2xl')}>{value}</dd>
      </div>
    </div>
  )
}
