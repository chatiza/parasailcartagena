import { useState } from 'react'
import { CalendarClock, CalendarRange, Download, Eraser, MessageCircle, Sun, Trash2, X } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useDebounced, usePage, useQuery } from '../hooks'
import { ATTENDANCE, BOOKING_STATUS, EXPERIENCES, PAYMENT_STATUS, SALE_CHANNEL, SLOTS, expLabel, slotClock } from '../labels'
import { day, stamp, timeLabel, money, peopleText, todayIso } from '../format'
import { ChatLink } from '../ChatLink'
import { DeleteBookingsModal, useProviders } from '../Actions'
import { customerOpener } from '../customers/CustomerDrawer'
import { Badge, Button, Card, ChannelBadge, ClientCell, Col, DataTable, Empty, ErrorState, FilterBar, LINK_BTN, Loading, MenuButton, MenuItem, PageTitle, Pagination, SearchInput, Segmented, Select, StatusBadge, cx } from '../ui'
import BookingDetail from './BookingDetail'

export interface BookingRow {
  id: string
  created_at: string
  date: string
  slot_id: string
  experience_id: string
  sale_channel?: string
  start_time?: string | null
  plan_name?: string | null
  hotel_name?: string | null
  pax: number
  adults: number
  children: number
  infants?: number
  holder_name: string
  holder_phone: string
  booking_status: string
  attendance_status: string
  payment_status: string
  online_status: string
  payable_cop: number
  net_paid_cop: number
  balance_due_cop: number
  provider_id: string | null
  provider_name: string | null
  advisor_name: string | null
  commission_cop: number | null
  commission_status: string
  origin: string
  reschedule_count: number
  cancel_reason: string | null
  /** Capacidad habitual u operador alternativo, y quién la opera (migración 20270224000000). */
  fulfillment?: string | null
  operator_name?: string | null
}

export default function Bookings() {
  const { me, period, route, go } = useAdmin()
  const providers = useProviders()
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  const [f, setF] = useState({ experience: '', provider: '', bookingStatus: '', paymentStatus: '', attendance: '', channel: '', operation: '', quick: '' })
  const [page, setPage] = usePage(JSON.stringify([q, f, period.from, period.to, period.basis]))
  const [sort, setSort] = useState('date.desc')
  const params = {
    q: q || undefined,
    ...(f.quick ? { [f.quick]: 1 } : { from: period.from, to: period.to, basis: period.basis }),
    experience: f.experience || undefined,
    provider: f.provider || undefined,
    bookingStatus: f.bookingStatus || undefined,
    channel: f.channel || undefined,
    operation: f.operation || undefined,
    paymentStatus: f.paymentStatus || undefined,
    attendance: f.attendance || undefined,
    page,
    size: 25,
    sort,
  }
  const res = useQuery<Page<BookingRow>>('bookings', params, { refreshMs: 30_000 })
  const [selected, setSelected] = useState<string[]>([])
  const [del, setDel] = useState<{ mode: 'ids' | 'cancelled' | 'pending'; ids?: string[]; count: number } | null>(null)
  const cancelled = useQuery<Page<BookingRow>>('bookings', { bookingStatus: 'cancelled', size: 1 })
  const pendingPay = useQuery<Page<BookingRow>>('bookings', { onlineStatus: 'pending_payment', size: 1 })
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const NO_FILTERS = { experience: '', provider: '', bookingStatus: '', paymentStatus: '', attendance: '', channel: '', operation: '' }
  const filtered = !!search || Object.entries(NO_FILTERS).some(([k]) => f[k as keyof typeof f])

  /** Hora de la actividad: la venta manual trae su hora escrita; la reserva de la web, la de su horario (parasail «Tarde» = 5:00 p. m.). */
  const clockOf = (r: BookingRow): string => (r.slot_id === 'manual' ? timeLabel(r.start_time) : slotClock(r.experience_id, r.slot_id))
  const cols: Col<BookingRow>[] = [
    { key: 'sel', header: '', mobile: 'hide', render: (r) => <input type="checkbox" aria-label={`Seleccionar ${r.holder_name}`} checked={selected.includes(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} className="size-4 cursor-pointer accent-[#1d4ed8]" /> },
    // En la tabla el canal va debajo del nombre (así el nombre usa todo el ancho y no se corta a la segunda palabra); en el celular, al lado.
    { key: 'client', header: 'Cliente', sort: 'name', mobile: 'title', wrap: true, render: (r) => <span className="flex flex-wrap items-center gap-x-2 gap-y-1 md:block"><ClientCell name={r.holder_name} onOpen={customerOpener(me.role, { phone: r.holder_phone, name: r.holder_name })} /><span className="md:mt-1 md:block"><ChannelBadge value={r.sale_channel} origin={r.origin} /></span>{r.fulfillment === 'alternative' && <span className="md:mt-1 md:block"><Badge tone="warning">Operador alterno{r.operator_name ? ` · ${r.operator_name}` : ''}</Badge></span>}</span> },
    // Dos líneas: la experiencia arriba y el horario con las personas debajo (así la columna no se aprieta ni alarga la fila).
    { key: 'exp', header: 'Experiencia y proveedor', mobile: 'subtitle', wrap: true, render: (r) => (
      <span className="block min-w-[9rem] max-w-[14rem]">
        <span className="block font-bold text-navy">{expLabel(r.experience_id, r.plan_name, r.hotel_name)}</span>
        <span className="block text-xs font-semibold text-slate-500">{r.slot_id !== 'manual' && <>{SLOTS[r.slot_id] ?? r.slot_id} · </>}{r.pax} pax{(r.children > 0 || (r.infants ?? 0) > 0) && <> ({peopleText(r.adults, r.children, r.infants)})</>}</span>
        <span className={cx('block text-xs font-bold', r.provider_name ? 'text-navy/60' : 'text-amber-700')}>{r.provider_name ?? 'Sin proveedor'}</span>
      </span>
    ) },
    // La marca «reprogramada» va en su propia línea, bajo la hora: así la columna no se ensancha.
    { key: 'date', header: 'Actividad', sort: 'date', render: (r) => (
      <span className="block">
        <span className="block font-semibold text-slate-800">{day(r.date)}</span>
        <span className="block text-xs font-semibold text-slate-600">{clockOf(r)}</span>
        {r.reschedule_count > 0 && <span className="mt-0.5 inline-block rounded-full bg-lagoon/30 px-1.5 text-xs font-bold text-navy">reprogramada</span>}
      </span>
    ) },
    // Día y hora en dos líneas parejas («10 de nov,» / «10:32 a. m.»): la tabla cabe completa en 1440 px sin desplazarse.
    { key: 'created', header: 'Registrada', sort: 'created', wrap: true, render: (r) => <span className="block md:max-w-[6rem] md:text-balance text-xs font-semibold text-slate-600">{stamp(r.created_at)}</span> },
    // Reserva, pago y asistencia juntos: se leen de un vistazo y la tabla cabe sin desplazarse a los lados.
    { key: 'status', header: 'Estado', render: (r) => (
      <span className="flex max-w-[13rem] flex-wrap gap-1">
        <StatusBadge dict={BOOKING_STATUS} value={r.booking_status} />
        <StatusBadge dict={PAYMENT_STATUS} value={r.payment_status} />
        {/* La asistencia «Pendiente» de una actividad futura no dice nada: solo sale cuando ya se marcó o la fecha llegó. */}
        {(r.attendance_status !== 'pending' || r.date <= todayIso()) && <StatusBadge dict={ATTENDANCE} value={r.attendance_status} />}
      </span>
    ) },
    { key: 'total', header: 'Valor', sort: 'total', align: 'right', render: (r) => <span className="font-bold text-navy">{money(r.payable_cop)}</span> },
    { key: 'bal', header: 'Saldo', sort: 'balance', align: 'right', render: (r) => (r.balance_due_cop > 0 ? <span className="rounded-full bg-sand/60 px-2 py-0.5 font-extrabold text-amber-900">{money(r.balance_due_cop)}</span> : <span className="font-semibold text-emerald-700">{money(r.balance_due_cop)}</span>) },
    { key: 'wa', header: '', mobile: 'hide', render: (r) => <ChatLink phone={r.holder_phone} name={r.holder_name} stop label={`Escribirle a ${r.holder_name}`} className="text-emerald-700"><MessageCircle className="size-4" aria-hidden /></ChatLink> },
  ]

  const exportParams = { report: 'reservas', ...(f.quick ? { [f.quick]: 1 } : { from: period.from, to: period.to, basis: period.basis }), q: q || undefined, experience: f.experience || undefined, provider: f.provider || undefined, bookingStatus: f.bookingStatus || undefined, paymentStatus: f.paymentStatus || undefined, attendance: f.attendance || undefined, channel: f.channel || undefined, operation: f.operation || undefined }

  return (
    <>
      <PageTitle
        title="Reservas"
        sub={res.data ? `${res.data.total} ${res.data.total === 1 ? 'reserva' : 'reservas'} con estos filtros` : undefined}
        actions={<>
          <a href={api.exportUrl(exportParams)} className={LINK_BTN}><Download className="size-4" aria-hidden /> Exportar CSV</a>
          {/* Las limpiezas se usan poco: van juntas en un menú para no llenar el encabezado. */}
          <MenuButton label="Limpieza" icon={Eraser}>
            {(close) => <>
              <MenuItem danger icon={Trash2} label={`Eliminar canceladas${cancelled.data?.total ? ` (${cancelled.data.total})` : ''}`} hint="Pide motivo y confirmación." disabled={!cancelled.data?.total} onClick={() => { close(); setDel({ mode: 'cancelled', count: cancelled.data?.total ?? 0 }) }} />
              <MenuItem danger icon={Trash2} label={`Eliminar pendientes de pago${pendingPay.data?.total ? ` (${pendingPay.data.total})` : ''}`} hint="Reservas web que nunca se pagaron." disabled={!pendingPay.data?.total} onClick={() => { close(); setDel({ mode: 'pending', count: pendingPay.data?.total ?? 0 }) }} />
            </>}
          </MenuButton>
        </>}
      />
      <FilterBar>
        <Segmented
          label="Qué reservas ver"
          value={f.quick as '' | 'today' | 'upcoming'}
          onChange={(v) => setF({ ...f, quick: v })}
          // «Del periodo» usa la barra de fechas de arriba; las otras dos miran el día de la actividad (no cuándo se vendió), por eso no se llaman «Hoy».
          options={[{ id: '', label: 'Del periodo', icon: CalendarRange }, { id: 'today', label: 'Salen hoy', icon: Sun }, { id: 'upcoming', label: 'Próximas salidas', icon: CalendarClock }]}
        />
        <SearchInput label="Buscar" placeholder="Cliente, teléfono, correo o ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="grid w-full grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <Select aria-label="Experiencia" value={f.experience} onChange={set('experience')}><option value="">Experiencia</option>{Object.entries(EXPERIENCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Select aria-label="Proveedor" value={f.provider} onChange={set('provider')}><option value="">Proveedor</option><option value="none">Sin proveedor</option>{providers.data?.rows.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          <Select aria-label="Estado de reserva" value={f.bookingStatus} onChange={set('bookingStatus')}><option value="">Estado</option>{Object.entries(BOOKING_STATUS).filter(([k]) => k !== 'rescheduled').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
          <Select aria-label="Estado de pago" value={f.paymentStatus} onChange={set('paymentStatus')}><option value="">Pago</option>{Object.entries(PAYMENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
          <Select aria-label="Asistencia" value={f.attendance} onChange={set('attendance')}><option value="">Asistencia</option>{Object.entries(ATTENDANCE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
          <Select aria-label="Canal de la venta" value={f.channel} onChange={set('channel')}><option value="">Canal</option>{Object.entries(SALE_CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Select aria-label="Quién opera" value={f.operation} onChange={set('operation')}><option value="">Operación</option><option value="regular">Capacidad habitual</option><option value="alternative">Operador alterno</option></Select>
        </div>
        {filtered && (
          <Button small variant="ghost" className="ml-auto" onClick={() => { setSearch(''); setF({ ...f, ...NO_FILTERS }) }}>
            <X className="size-4" aria-hidden /> Limpiar filtros
          </Button>
        )}
      </FilterBar>
      {selected.length > 0 && (
        <div role="status" className="sticky top-16 z-20 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-navy px-4 py-2.5 text-sm font-extrabold text-cream shadow-md">
          <span>{selected.length} {selected.length === 1 ? 'reserva seleccionada' : 'reservas seleccionadas'}</span>
          <span className="flex gap-2">
            <Button small variant="ghost" className="!text-cream hover:!bg-white/10" onClick={() => setSelected([])}>Quitar selección</Button>
            <Button small variant="danger" onClick={() => setDel({ mode: 'ids', ids: selected, count: selected.length })}><Trash2 className="size-4" aria-hidden /> Eliminar ({selected.length})</Button>
          </span>
        </div>
      )}
      <Card pad={false}>
        {res.loading && <Loading rows={6} />}
        {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
        {res.data && res.data.rows.length === 0 && <Empty title="No hay reservas con estos filtros" hint="Prueba ampliar el periodo o quitar filtros." />}
        {res.data && res.data.rows.length > 0 && (
          <>
            <DataTable cols={cols} rows={res.data.rows} sort={sort} onSort={setSort} onRow={(r) => go('reservas', r.id)} />
            <Pagination page={res.data.page} size={res.data.size} total={res.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {del && <DeleteBookingsModal mode={del.mode} ids={del.ids} count={del.count} onClose={() => setDel(null)} onDone={() => { setSelected([]); res.reload(); cancelled.reload(); pendingPay.reload() }} />}
      {route.id && <BookingDetail id={route.id} onClose={() => { go('reservas'); res.reload() }} onChanged={res.reload} />}
    </>
  )
}
