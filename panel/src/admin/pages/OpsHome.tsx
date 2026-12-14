import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BellRing, CalendarCheck, CalendarRange, ClipboardCheck, MessageCircle, Wallet, Hourglass } from 'lucide-react'
import { AttendanceBar, ChangeModal, ManualPaymentModal } from '../Actions'
import { LodgingLine, LodgingModal } from '../LodgingChange'
import { useAdmin } from '../context'
import { type Page } from '../api'
import { useQuery } from '../hooks'
import { SLOTS, expLabel } from '../labels'
import { addDays, day, money, num, todayIso } from '../format'
import { ChatLink } from '../ChatLink'
import { Badge, Button, Card, ErrorState, Loading, Modal, Notice, cx } from '../ui'
import { celebrate } from '../home/Celebrate'
import { Count, useNow } from '../home/motion'
import { dueOf, isMarked, progressOf, type Item, type Summary } from '../home/model'
import { BrandCard, DayProgress, DayTimeline, Hero, Tile } from '../home/Portada'

/** «Hoy · sáb, 7 nov.», «Mañana · dom, 8 nov.» o solo el día. */
function dayHeader(date: string, today: string): string {
  const base = day(date, false)
  if (date === today) return `Hoy · ${base}`
  if (date === addDays(today, 1)) return `Mañana · ${base}`
  return base
}

/** Etiqueta de dinero: lo que falta, lo que ya se envió a revisión del administrador, o pagado. */
function PayChip({ it }: { it: Item }) {
  if (it.payable_cop == null) return null
  if (it.payment_status === 'in_verification') return <Badge tone="info">Cobro en revisión</Badge>
  return dueOf(it) > 0 ? <Badge tone="warning">Cobrar {money(dueOf(it))}</Badge> : <Badge tone="success">Pagado ✓</Badge>
}
/** Solo aparece cuando ya se marcó la asistencia (pendiente no dice nada). */
function AttendanceChip({ status }: { status?: string }) {
  if (status === 'attended') return <Badge tone="success">Asistió ✓</Badge>
  if (status === 'no_show') return <Badge tone="danger">No asistió</Badge>
  if (status === 'incident') return <Badge tone="warning">Incidencia</Badge>
  return null
}

/** Agenda: solo qué se hace y cuándo; el dinero y la asistencia son etiquetas, no renglones. */
function AgendaRow({ it, money: showMoney, onOpen }: { it: Item; money: boolean; onOpen: (id: string) => void }) {
  // Las ventas manuales no siempre tienen un horario de la lista: sin él no queda un «· ·» vacío.
  const meta = [expLabel(it.experience_id, it.plan_name, it.hotel_name), SLOTS[it.slot_id], `${it.pax} pax`].filter(Boolean).join(' · ')
  return (
    <li>
      <button type="button" onClick={() => onOpen(it.id)} className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-sea-50">
        <span className="min-w-0">
          <b className="block break-words text-ink">{it.holder_name}</b>
          <span className="block text-sm text-slate-600">{meta}</span>
          {it.provider_name && <span className="block text-xs font-medium text-slate-600">{it.provider_name}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
          {showMoney && <PayChip it={it} />}
          <AttendanceChip status={it.attendance_status} />
        </span>
      </button>
    </li>
  )
}

/** Por cobrar: lo que importa es cuánto falta y cuánto ya se abonó (barra), no el estado ni la actividad. */
function DueRow({ it, onOpen }: { it: Item; onOpen: (id: string) => void }) {
  const payable = it.payable_cop ?? 0
  const paid = it.paid_cop ?? 0
  const pct = payable > 0 ? Math.min(100, Math.round((paid / payable) * 100)) : 0
  return (
    <li>
      <button type="button" onClick={() => onOpen(it.id)} className="block w-full px-4 py-3 text-left hover:bg-sea-50">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <b className="block break-words text-ink">{it.holder_name}</b>
            <span className="block text-sm text-slate-600">{expLabel(it.experience_id, it.plan_name, it.hotel_name)} · {day(it.date, false)}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <b className="font-display text-lg tabular-nums text-amber-700">{money(dueOf(it))}</b>
            {it.payment_status === 'in_verification' && <Badge tone="info">Cobro en revisión</Badge>}
          </span>
        </span>
        <span role="progressbar" aria-label={`Abonado ${pct} %`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="mt-2 block h-1.5 overflow-hidden rounded-full bg-slate-100">
          <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
        </span>
        <span className="mt-1 block text-xs font-medium tabular-nums text-slate-600">Abonado {money(paid)} de {money(payable)}</span>
      </button>
    </li>
  )
}

/**
 * Hoja de acciones de una reserva: lo que el asesor hace en el momento, sin salir del Resumen y sin formularios largos.
 * Botones grandes, en este orden: asistencia (desde el día de la actividad), cobrar el saldo, novedad y WhatsApp.
 */
function ActionSheet({ it, showMoney, isAdmin, today, onClose, onPay, onChange, onHotel, onAttendance }: { it: Item; showMoney: boolean; isAdmin: boolean; today: string; onClose: () => void; onPay: () => void; onChange: () => void; onHotel: (current: string | null) => void; onAttendance: (status: string) => void }) {
  // El resumen del inicio no trae el hotel: se consulta la reserva al abrir la hoja (para verlo y cambiarlo aquí mismo).
  const det = useQuery<{ booking: { lodging: string | null } }>(`ops-bookings/${it.id}`)
  const lodging = det.data?.booking?.lodging ?? null
  const meta = [expLabel(it.experience_id, it.plan_name, it.hotel_name), SLOTS[it.slot_id], `${it.pax} pax`].filter(Boolean).join(' · ')
  const due = dueOf(it)
  const verifying = it.payment_status === 'in_verification'
  return (
    <Modal title={it.holder_name} onClose={onClose}>
      <div className="space-y-4">
        <div>
          <p className="text-sm text-slate-600">{meta}</p>
          <p className="text-sm text-slate-600">{day(it.date)}{it.provider_name ? ` · ${it.provider_name}` : ''}</p>
          {det.data?.booking && <LodgingLine lodging={lodging} onEdit={it.date >= today ? () => onHotel(lodging) : undefined} className="mt-1" />}
        </div>
        {/* El contacto va primero: lo que más se hace con una reserva es escribirle al cliente. El proveedor no ve el celular. */}
        <ChatLink phone={it.holder_phone} name={it.holder_name} className="flex min-h-12 items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-2 text-emerald-900 ring-1 ring-emerald-200 hover:bg-emerald-100">
          <MessageCircle className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0">
            <b className="block text-sm">WhatsApp</b>
            <span className="block truncate text-sm tabular-nums">{it.holder_phone}</span>
          </span>
        </ChatLink>
        {showMoney && it.payable_cop != null && (
          <div className="rounded-xl bg-sea-50 px-4 py-3 ring-1 ring-sea/20">
            <p className="text-xs font-bold text-deep/70">{verifying ? 'Por cobrar · hay un cobro en revisión' : 'Por cobrar'}</p>
            <p className={cx('font-display text-2xl font-semibold tabular-nums', due > 0 ? 'text-amber-700' : 'text-emerald-700')}>{money(due)}</p>
            <p className="text-xs font-medium tabular-nums text-slate-600">Abonado {money(it.paid_cop)} de {money(it.payable_cop)}</p>
          </div>
        )}
        {it.date <= today ? (
          <section>
            <h3 className="mb-2 text-sm font-bold text-ink">¿Asistió?</h3>
            <AttendanceBar bookingId={it.id} current={it.attendance_status ?? 'pending'} isAdmin={isAdmin} big onDone={onAttendance} />
          </section>
        ) : (
          <p className="text-sm text-slate-600">La asistencia se marca desde el día de la actividad.</p>
        )}
        {showMoney && due > 0 && (verifying ? (
          <div className="space-y-2">
            <Notice>Ya enviaste un cobro. El administrador lo está revisando.</Notice>
            <Button className="w-full" onClick={onPay}><Wallet className="size-4" aria-hidden /> Registrar otro cobro</Button>
          </div>
        ) : (
          <Button variant="primary" className="min-h-12 w-full text-base" onClick={onPay}><Wallet className="size-5" aria-hidden /> Cobré el saldo · {money(due)}</Button>
        ))}
        <Button className="min-h-11 w-full" onClick={onChange}><BellRing className="size-4" aria-hidden /> Novedad</Button>
      </div>
    </Modal>
  )
}

/**
 * ¿Queda algo por hacer en la hoja de una reserva? Marcar la asistencia (desde el día de la actividad) y cobrar el saldo.
 * Cuando ya no queda nada, la hoja se cierra sola al terminar el último ajuste; si queda algo, sigue abierta para hacerlo.
 */
const pendingOf = (it: Item, showMoney: boolean, today: string) => ({
  attendance: it.date <= today && !isMarked(it),
  money: showMoney && dueOf(it) > 0 && it.payment_status !== 'in_verification',
})

/** Agrupa reservas ya ordenadas por día (cada día, un grupo), agregándolas a `into`. */
function groupByDate(items: Item[], into: { date: string; items: Item[] }[]) {
  for (const it of items) {
    const last = into[into.length - 1]
    if (last && last.date === it.date) last.items.push(it)
    else into.push({ date: it.date, items: [it] })
  }
  return into
}

const TILE_COLS: Record<number, string> = { 3: 'xl:grid-cols-3', 4: 'xl:grid-cols-4', 5: 'xl:grid-cols-5' }

const GroupHeader = ({ children, today }: { children: string; today?: boolean }) => (
  <h3 className={cx('border-y-2 border-navy/10 px-4 py-1.5 text-xs font-extrabold uppercase tracking-wide first:border-t-0', today ? 'bg-sand/60 text-navy' : 'bg-cream text-deep')}>{children}</h3>
)

/** Portada de asesores y proveedores: bienvenida, progreso y línea de tiempo del día, y debajo la agenda y lo que falta por cobrar. */
export default function OpsHome() {
  const { me, go } = useAdmin()
  const q = useQuery<Summary>('ops-summary', {}, { refreshMs: 30_000 })
  const d = q.data
  // El asesor ve el dinero de sus ventas y el proveedor (la operación) el de todas.
  const showMoney = true
  const today = todayIso()
  const now = useNow()
  // La reserva abierta se busca en los datos más recientes (así la hoja se actualiza sola después de marcar asistencia o cobrar).
  const [openId, setOpenId] = useState<string | null>(null)
  const [sub, setSub] = useState<'pay' | 'change' | null>(null)
  const [hotel, setHotel] = useState<{ id: string; current: string | null } | null>(null)
  // Reservas después de la ventana de 7 días del resumen: el asesor ve TODAS las registradas, no solo la semana (las más cercanas primero).
  const later = useQuery<Page<Item>>('ops-bookings', { from: addDays(today, 8), sort: 'date.asc', size: 8 }, { refreshMs: 30_000 })
  const laterRows = later.data?.rows ?? []
  const selected = openId && d ? [...d.today, ...d.upcoming, ...(d.to_collect ?? []), ...laterRows].filter((i) => i.id === openId).reduce<Item | null>((acc, i) => ({ ...acc, ...i }), null) : null
  const open = (id: string) => setOpenId(id)

  // Celebraciones: solo cuando ESTA persona hace algo (marca asistencia o cobra), no cuando otro dispositivo cambia los datos.
  const acted = useRef(false)
  const before = useRef<Summary | null>(null)
  const changed = () => {
    acted.current = true
    q.reload()
  }
  useEffect(() => {
    if (!d) return
    const prev = before.current
    before.current = d
    if (!prev || !acted.current) return
    acted.current = false
    const was = new Map(prev.today.map((i) => [i.id, i]))
    const attended = d.today.some((i) => i.attendance_status === 'attended' && was.get(i.id)?.attendance_status === 'pending')
    const closed = !progressOf(prev.today).complete && progressOf(d.today).complete
    if (closed) celebrate('day')
    else if (attended) celebrate('attended')
  }, [d])

  // Agenda: hoy primero (aunque esté vacío) y luego cada día con actividades, en orden.
  const groups: { date: string; items: Item[] }[] = d ? [{ date: today, items: d.today }] : []
  groupByDate(d?.upcoming ?? [], groups)
  const laterGroups = groupByDate(laterRows, [])

  // «Más adelante» (reservas después de los 7 días) y «Por cobrar»: se arman aquí y se acomodan en la grilla de abajo.
  const moreLater = d && later.data && later.data.total > 0 && (
    <BrandCard
      title={<span className="flex items-center gap-2"><CalendarRange className="size-5 text-crab" aria-hidden /> Más adelante</span>}
      action={<span className="rounded-full bg-sea px-3 py-1 text-xs font-extrabold text-navy">{num(later.data.total)} {later.data.total === 1 ? 'reserva' : 'reservas'} después de los 7 días</span>}
      pad={false}
    >
      {laterGroups.map((g) => (
        <div key={g.date}>
          <GroupHeader>{dayHeader(g.date, today)}</GroupHeader>
          <ul className="divide-y divide-navy/10">{g.items.map((it) => <AgendaRow key={it.id} it={it} money={showMoney} onOpen={open} />)}</ul>
        </div>
      ))}
      <div className="border-t-2 border-navy/10 px-4 py-3">
        <Button className="w-full sm:w-auto" onClick={() => go('consulta')}>
          {later.data.total > laterRows.length ? `Ver las ${num(later.data.total)} reservas` : 'Ver todas las reservas'} <ArrowRight className="size-4" aria-hidden />
        </Button>
      </div>
    </BrandCard>
  )
  const toCollect = d && showMoney && d.to_collect && (
    <BrandCard
      title={<span className="flex items-center gap-2"><Wallet className="size-5 text-crab" aria-hidden /> Por cobrar</span>}
      action={<b className="font-brand text-2xl tabular-nums text-navy">{money(d.to_collect_cop)}</b>}
      pad={false}
    >
      {d.to_collect.length === 0 ? (
        <p className="px-4 py-3 text-sm font-medium text-slate-600">No hay saldos por cobrar.</p>
      ) : (
        <>
          <p className="border-b-2 border-navy/10 px-4 py-2 text-xs font-bold text-slate-600">
            {num(d.to_collect_n)} {d.to_collect_n === 1 ? 'reserva' : 'reservas'} con saldo{(d.today_to_collect_cop ?? 0) > 0 ? ` · de hoy: ${money(d.today_to_collect_cop)}` : ''} · primero las más cercanas
          </p>
          <ul className="divide-y divide-navy/10">{d.to_collect.map((it) => <DueRow key={it.id} it={it} onOpen={open} />)}</ul>
          {(d.to_collect_n ?? 0) > d.to_collect.length && <p className="border-t-2 border-navy/10 px-4 py-2 text-xs font-medium text-slate-600">Se muestran las {d.to_collect.length} de fecha más cercana.</p>}
        </>
      )}
    </BrandCard>
  )
  const side = showMoney ? toCollect : moreLater
  return (
    <>
      <Hero fullName={me.full_name} d={d} showMoney={showMoney} now={now} refreshing={q.refreshing || later.refreshing} onRefresh={() => { q.reload(); later.reload() }} />
      {q.loading && <div className="mt-5"><Card pad={false}><Loading rows={5} /></Card></div>}
      {q.error && !d && <div className="mt-5"><Card><ErrorState message={q.error.message} onRetry={q.reload} /></Card></div>}
      {d && (
        <div className="mt-5 space-y-5">
          <div className="grid gap-5 lg:grid-cols-5">
            <DayProgress d={d} showMoney={showMoney} className="lg:col-span-2" />
            <DayTimeline d={d} showMoney={showMoney} now={now} onOpen={open} className="min-w-0 lg:col-span-3" />
          </div>

          {/* Una fila en pantallas grandes (tantas columnas como cifras) y de a dos en el resto; si quedan impares, la última va a
              todo el ancho para no dejar un hueco. */}
          <div className={cx('grid grid-cols-2 gap-3 [&>*:last-child:nth-child(odd)]:col-span-2 xl:[&>*:last-child:nth-child(odd)]:col-span-1', TILE_COLS[3 + (showMoney ? 1 : 0) + (d.with_pending_changes > 0 ? 1 : 0)])}>
            <Tile index={0} color="sea" icon={CalendarCheck} label="Actividades hoy" value={<Count value={d.today_n} format={num} />} unit={d.today_n === 1 ? 'reserva' : 'reservas'} hint={`${num(d.today_pax)} ${d.today_pax === 1 ? 'pasajero' : 'pasajeros'}`} />
            <Tile index={1} color="palm" icon={CalendarRange} label="Próximos 7 días" value={<Count value={d.next7_n} format={num} />} unit={d.next7_n === 1 ? 'reserva' : 'reservas'} hint={`${num(d.next7_pax)} ${d.next7_pax === 1 ? 'pasajero' : 'pasajeros'} · de mañana en adelante`} />
            {showMoney && <Tile index={2} color="sun" icon={Wallet} label="Por cobrar" value={<Count value={d.to_collect_cop ?? 0} format={money} />} hint={`${num(d.to_collect_n)} ${d.to_collect_n === 1 ? 'reserva' : 'reservas'} con saldo`} />}
            <Tile index={3} color="bubble" icon={ClipboardCheck} label="Asistencia sin marcar" value={<Count value={d.attendance_pending_past} format={num} />} hint="actividades ya realizadas" />
            {d.with_pending_changes > 0 && <Tile index={4} color="crab" icon={Hourglass} label="Con novedad pendiente" value={<Count value={d.with_pending_changes} format={num} />} hint="esperan aprobación" />}
          </div>

          {/* En pantallas grandes, la agenda a la izquierda y lo que falta por cobrar (o lo de más adelante) a la derecha: sin filas
              de lado a lado con el nombre en un extremo y la etiqueta en el otro. */}
          <div className={cx('grid items-start gap-5', side && 'xl:grid-cols-2')}>
            <div className="min-w-0 space-y-5">
          <BrandCard title={<span className="flex items-center gap-2"><CalendarCheck className="size-5 text-crab" aria-hidden /> Agenda</span>} pad={false}>
            {groups.map((g) => (
              <div key={g.date}>
                <GroupHeader today={g.date === today}>{dayHeader(g.date, today)}</GroupHeader>
                {g.items.length === 0
                  ? <p className="px-4 py-3 text-sm font-medium text-slate-600">No hay actividades hoy.</p>
                  : <ul className="divide-y divide-navy/10">{g.items.map((it) => <AgendaRow key={it.id} it={it} money={showMoney} onOpen={open} />)}</ul>}
              </div>
            ))}
            {d.upcoming.length === 0 && <p className="border-t-2 border-navy/10 px-4 py-3 text-sm font-medium text-slate-600">No hay actividades en los próximos 7 días.</p>}
          </BrandCard>
              {showMoney && moreLater}
            </div>
            {side && <div className="min-w-0 xl:sticky xl:top-4">{side}</div>}
          </div>

          {selected && !sub && hotel?.id !== selected.id && <ActionSheet it={selected} showMoney={showMoney} isAdmin={me.role === 'admin'} today={today} onClose={() => setOpenId(null)} onPay={() => setSub('pay')} onChange={() => setSub('change')} onHotel={(current) => setHotel({ id: selected.id, current })} onAttendance={(status) => { changed(); if (status !== 'pending' && !pendingOf(selected, showMoney, today).money) setOpenId(null) }} />}
          {selected && sub === 'pay' && <ManualPaymentModal bookingId={selected.id} name={selected.holder_name} balance={dueOf(selected)} isAdmin={me.role === 'admin'} providerName={selected.provider_name} experienceId={selected.experience_id} simple onClose={() => setSub(null)} onDone={() => { celebrate('paid'); q.reload(); if (!pendingOf(selected, showMoney, today).attendance) setOpenId(null) }} />}
          {selected && hotel?.id === selected.id && <LodgingModal bookingId={selected.id} name={selected.holder_name} current={hotel.current} onClose={() => setHotel(null)} onDone={() => q.reload()} />}
          {selected && sub === 'change' && <ChangeModal bookingId={selected.id} name={selected.holder_name} currentExperience={selected.experience_id} slotId={selected.slot_id} role={me.role} onClose={() => setSub(null)} onDone={() => { q.reload(); setOpenId(null) }} />}
        </div>
      )}
    </>
  )
}
