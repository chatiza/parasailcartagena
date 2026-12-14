import { useState } from 'react'
import { customerOpener } from '../customers/CustomerDrawer'
import { CalendarClock, History, ListChecks, MessageCircle, Sun, Wallet } from 'lucide-react'
import { type Page } from '../api'
import { useAdmin } from '../context'
import { CopyReportButton } from '../CopyReport'
import { useDebounced, usePage, useQuery } from '../hooks'
import { APPROVAL, ATTENDANCE, BOOKING_STATUS, CHANGE_KINDS, EXPERIENCES, LEDGER_KIND, LEDGER_STATUS, PAY_METHODS, PAYMENT_STATUS, SLOTS, SLOT_TIME, expLabel, slotClock } from '../labels'
import { day, money, peopleText, stamp, timeLabel, todayIso } from '../format'
import { ChatLink } from '../ChatLink'
import { FulfillmentSection, type Assignment } from '../AltOperator'
import { Button, Card, ChannelBadge, ClientCell, Col, DataTable, Empty, ErrorState, FilterBar, Loading, Modal, PageTitle, Pagination, RefreshButton, SearchInput, Segmented, Select, StatusBadge, cx } from '../ui'

interface Row {
  id: string; date: string; slot_id: string; experience_id: string; pax: number; adults: number; children: number; infants?: number
  start_time?: string | null; sale_channel?: string; plan_name?: string | null; hotel_name?: string | null; check_out?: string | null
  holder_name: string; holder_phone: string | null; lodging: string | null; provider_name: string | null; advisor_name: string | null
  payable_cop: number | null; paid_cop: number | null; balance_due_cop: number | null; payment_status: string | null
  booking_status: string; attendance_status: string; notes: string | null; original_date: string | null; reschedule_count: number; created_at: string; pending_changes: number
}
interface Detail {
  booking: Row
  payments: { id: string; kind: string; status: string; amount_cop: number; method: string | null; occurred_at: string }[]
  changes: { id: string; kind: string; reason: string; reported_at: string; original_date: string | null; new_date: string | null; approval_status: string; decided_at: string | null; admin_comment: string | null }[]
  /** Historial de operadores (capacidad habitual / operador alternativo); solo el asesor de la venta y el administrador lo reciben. */
  assignments?: Assignment[]
}

const KV = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium text-ink">{v}</dd></div>
)
const H = ({ children }: { children: React.ReactNode }) => <h3 className="mb-1.5 mt-5 text-xs font-bold uppercase tracking-wide text-navy/60">{children}</h3>

/** Ficha de consulta: no edita ni borra. Lo único que cambia aquí es el operador de la venta (sección «Operador»). */
function OpsDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { go, me } = useAdmin()
  const q = useQuery<Detail>(`ops-bookings/${id}`)
  const b = q.data?.booking
  return (
    <Modal title={b ? b.holder_name : 'Reserva'} onClose={onClose} drawer>
      {q.loading && <Loading rows={7} />}
      {q.error && !q.data && <ErrorState message={q.error.message} onRetry={q.reload} />}
      {b && q.data && (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge dict={BOOKING_STATUS} value={b.booking_status} />
            <StatusBadge dict={PAYMENT_STATUS} value={b.payment_status} />
            <StatusBadge dict={ATTENDANCE} value={b.attendance_status} />
          </div>
          <CopyReportButton ids={[b.id]} className="mt-3" />
          <ChatLink phone={b.holder_phone} name={b.holder_name} label={`Escribirle a ${b.holder_name}`} className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"><MessageCircle className="size-4" aria-hidden /> {b.holder_phone}</ChatLink>

          <H>Dinero</H>
          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-sea-50 px-3 py-3 text-center ring-1 ring-sea/20">
            <div><p className="text-xs font-bold text-navy/70">Valor</p><p className="text-base font-bold tabular-nums text-ink sm:text-lg">{money(b.payable_cop)}</p></div>
            <div><p className="text-xs font-bold text-navy/70">Abonado</p><p className="text-base font-bold tabular-nums text-ink sm:text-lg">{money(b.paid_cop)}</p></div>
            <div><p className="text-xs font-bold text-navy/70">Por cobrar</p><p className={cx('text-base font-bold tabular-nums sm:text-lg', (b.balance_due_cop ?? 0) > 0 ? 'text-amber-700' : 'text-emerald-700')}>{money(b.balance_due_cop ?? 0)}</p></div>
          </div>
          {q.data.payments.length > 0 && (
            <ul className="mt-2 divide-y divide-navy/5 rounded-2xl bg-white ring-1 ring-navy/10">
              {q.data.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span>{p.kind === 'refund' ? '−' : ''}{money(p.amount_cop)} · {LEDGER_KIND[p.kind]}{p.method ? ` · ${PAY_METHODS[p.method] ?? p.method}` : ''}<span className="block text-xs text-slate-600">{stamp(p.occurred_at)}</span></span>
                  <StatusBadge dict={LEDGER_STATUS} value={p.status} />
                </li>
              ))}
            </ul>
          )}

          <H>Actividad</H>
          <dl className="divide-y divide-slate-100">
            <KV k="Experiencia" v={expLabel(b.experience_id, b.plan_name, b.hotel_name)} />
            <KV k={b.hotel_name ? 'Llegada' : 'Fecha'} v={day(b.date)} />
            {b.check_out && <KV k="Salida" v={day(b.check_out)} />}
            <KV k="Canal" v={<ChannelBadge value={b.sale_channel} />} />
            {b.slot_id !== 'manual' ? <KV k="Horario" v={`${SLOTS[b.slot_id] ?? b.slot_id} · ${SLOT_TIME[b.experience_id]?.[b.slot_id] ?? ''}`} /> : b.start_time ? <KV k="Horario" v={timeLabel(b.start_time)} /> : null}
            <KV k="Pasajeros" v={peopleText(b.adults, b.children, b.infants)} />
            <KV k="Recogida" v={b.lodging ?? '—'} />
            <KV k="Proveedor" v={b.provider_name ?? 'Sin proveedor'} />
            <KV k="Asesor" v={b.advisor_name ?? 'Sin asignar'} />
            <KV k="Registrada" v={stamp(b.created_at)} />
            {b.original_date && <KV k="Fecha original" v={`${day(b.original_date)} (${b.reschedule_count} cambio${b.reschedule_count === 1 ? '' : 's'})`} />}
          </dl>
          {/* El asesor también puede pasar SU venta a un operador alternativo (la base revisa que sea suya). */}
          {me.role !== 'provider' && (
            <div className="mt-5">
              <FulfillmentSection bookingId={b.id} experience={b.experience_id} saleValue={b.payable_cop ?? 0} assignments={q.data.assignments ?? []} cancelled={b.booking_status === 'cancelled'} onChanged={q.reload}
                trip={{ holder: b.holder_name, plan: expLabel(b.experience_id, b.plan_name, b.hotel_name), date: b.date, time: b.start_time ?? null, people: peopleText(b.adults, b.children, b.infants), lodging: b.lodging?.trim() || null }} />
            </div>
          )}
          {b.notes && <><H>Observaciones</H><p className="whitespace-pre-line rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{b.notes}</p></>}

          <H>Novedades</H>
          {q.data.changes.length === 0 ? <p className="text-sm text-slate-600">Sin novedades.</p> : (
            <ul className="space-y-2">
              {q.data.changes.map((c) => (
                <li key={c.id} className="rounded-2xl bg-white p-3 text-sm ring-1 ring-navy/10">
                  <div className="flex flex-wrap items-center justify-between gap-2"><b>{CHANGE_KINDS[c.kind] ?? c.kind}</b><StatusBadge dict={APPROVAL} value={c.approval_status} /></div>
                  <p className="mt-1">{c.reason}</p>
                  <p className="mt-1 text-xs text-slate-600">{stamp(c.reported_at)}{c.new_date ? ` · ${day(c.original_date)} → ${day(c.new_date)}` : ''}{c.admin_comment ? ` · «${c.admin_comment}»` : ''}</p>
                </li>
              ))}
            </ul>
          )}

          {/* Solo consulta: lo que se hace con la reserva (asistencia, novedades, cobros) está en Operación. */}
          <div className="mt-5 flex flex-col gap-3 rounded-2xl bg-sky-50 p-3 ring-1 ring-sky-200 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium text-sky-900">Asistencia, novedades y cobros se registran en <b>Operación</b>.</p>
            <Button variant="primary" className="shrink-0" onClick={() => { onClose(); go('operacion') }}>Ir a Operación</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

type Range = 'upcoming' | 'today' | 'past' | 'collect' | 'all'

/** Consulta de reservas para el asesor: todo ordenado y filtrable, sin acciones de edición. */
export default function AdvisorBookings() {
  const { me, route, go } = useAdmin()
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  const [f, setF] = useState({ range: 'upcoming', experience: '', paymentStatus: '', attendance: '' })
  const [sort, setSort] = useState('date.asc')
  const key = JSON.stringify([q, f, sort])
  const [page, setPage] = usePage(key)
  const today = todayIso()
  const params = {
    q: q || undefined, experience: f.experience || undefined, paymentStatus: f.paymentStatus || undefined, attendance: f.attendance || undefined,
    ...(f.range === 'today' ? { today: 1 } : f.range === 'upcoming' ? { upcoming: 1 } : f.range === 'past' ? { to: today } : f.range === 'collect' ? { toCollect: 1 } : {}),
    page, size: 25, sort,
  }
  const res = useQuery<Page<Row>>('ops-bookings', params, { refreshMs: 30_000 })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  // Las mismas piezas que la lista del administrador (experiencia y proveedor juntos, día y hora en dos líneas): la tabla cabe completa.
  const cols: Col<Row>[] = [
    { key: 'client', header: 'Cliente', sort: 'name', mobile: 'title', wrap: true, render: (r) => <span className="flex flex-wrap items-center gap-x-2 gap-y-1 md:block"><ClientCell name={r.holder_name} onOpen={customerOpener(me.role, { phone: r.holder_phone, name: r.holder_name })} /><span className="md:mt-1 md:block"><ChannelBadge value={r.sale_channel} /></span></span> },
    { key: 'exp', header: 'Experiencia y proveedor', mobile: 'subtitle', wrap: true, render: (r) => (
      <span className="block min-w-[9rem] max-w-[14rem]">
        <span className="block font-bold text-navy">{expLabel(r.experience_id, r.plan_name, r.hotel_name)}</span>
        <span className="block text-xs font-semibold text-slate-600">{r.slot_id !== 'manual' && <>{SLOTS[r.slot_id] ?? r.slot_id} · </>}{r.pax} pax</span>
        <span className={cx('block text-xs font-bold', r.provider_name ? 'text-navy/60' : 'text-amber-700')}>{r.provider_name ?? 'Sin proveedor'}</span>
      </span>
    ) },
    { key: 'date', header: 'Actividad', sort: 'date', render: (r) => {
      const clock = r.slot_id === 'manual' ? timeLabel(r.start_time) : slotClock(r.experience_id, r.slot_id)
      return (
        <span className="block">
          <span className="block font-semibold text-slate-800">{day(r.date)}</span>
          {clock && <span className="block text-xs font-semibold text-slate-600">{clock}</span>}
        </span>
      )
    } },
    { key: 'created', header: 'Registrada', wrap: true, render: (r) => <span className="block md:max-w-[6rem] md:text-balance text-xs font-semibold text-slate-600">{stamp(r.created_at)}</span> },
    { key: 'pay', header: 'Pago', render: (r) => <StatusBadge dict={PAYMENT_STATUS} value={r.payment_status} /> },
    { key: 'val', header: 'Valor', align: 'right', render: (r) => <span className="font-bold text-navy">{money(r.payable_cop)}</span> },
    { key: 'paid', header: 'Abonado', align: 'right', render: (r) => money(r.paid_cop) },
    { key: 'bal', header: 'Por cobrar', align: 'right', render: (r) => ((r.balance_due_cop ?? 0) > 0 ? <span className="rounded-full bg-sand/60 px-2 py-0.5 font-extrabold text-amber-900">{money(r.balance_due_cop)}</span> : <span className="font-semibold text-emerald-700">{money(0)}</span>) },
    { key: 'att', header: 'Asistencia', render: (r) => <StatusBadge dict={ATTENDANCE} value={r.attendance_status} /> },
  ]
  return (
    <>
      <PageTitle title="Reservas" sub={res.data ? `${res.data.total} ${res.data.total === 1 ? 'reserva' : 'reservas'} · solo consulta` : 'Solo consulta'} actions={<RefreshButton onClick={res.reload} busy={res.refreshing} />} />
      {/* La misma barra de filtros que la lista del administrador. */}
      <FilterBar>
        <Segmented
          label="Qué reservas ver"
          value={f.range as Range}
          onChange={(k) => { setF({ ...f, range: k }); setSort(k === 'past' ? 'date.desc' : 'date.asc') }}
          options={[
            { id: 'upcoming', label: 'Próximas', icon: CalendarClock },
            { id: 'today', label: 'Hoy', icon: Sun },
            { id: 'past', label: 'Pasadas', icon: History },
            { id: 'collect', label: 'Por cobrar', icon: Wallet },
            { id: 'all', label: 'Todas', icon: ListChecks },
          ]}
        />
        <SearchInput label="Buscar" placeholder="Cliente o teléfono" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3">
          <Select aria-label="Experiencia" value={f.experience} onChange={set('experience')}><option value="">Experiencia</option>{Object.entries(EXPERIENCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Select aria-label="Estado de pago" value={f.paymentStatus} onChange={set('paymentStatus')}><option value="">Pago</option>{Object.entries(PAYMENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
          <Select aria-label="Asistencia" className="col-span-2 sm:col-span-1" value={f.attendance} onChange={set('attendance')}><option value="">Asistencia</option>{Object.entries(ATTENDANCE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
        </div>
      </FilterBar>
      <Card pad={false}>
        {res.loading && <Loading rows={6} />}
        {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
        {res.data && res.data.rows.length === 0 && <Empty title="No hay reservas con estos filtros" hint="Solo salen las reservas con pago confirmado que te corresponden." />}
        {res.data && res.data.rows.length > 0 && (
          <>
            <DataTable cols={cols} rows={res.data.rows} sort={sort} onSort={setSort} onRow={(r) => go('consulta', r.id)} />
            <Pagination page={res.data.page} size={res.data.size} total={res.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {route.id && <OpsDetail id={route.id} onClose={() => go('consulta')} />}
    </>
  )
}
