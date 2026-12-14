import { useCallback, useState } from 'react'
import { CalendarClock, Flag, PhoneCall, Target, TrendingUp, Users } from 'lucide-react'
import { api, type Page } from '../../api'
import { useAdmin } from '../../context'
import { useAction, useQuery, useRefreshOn } from '../../hooks'
import { longDay, monthLabel, money, num, relativeDay, shortDay } from '../../format'
import { Badge, BarList, Button, Empty, ErrorState, Field, LineChart, Loading, Modal, Notice, TextInput, cx } from '../../ui'
import { Mascot } from '../../../components/brand/Mascot'
import { useMounted } from '../../home/motion'
import { plural, type Kpis } from './types'
import { Panel, Stat } from './kit'

const pct = (done: number, goal: number): number => (goal > 0 ? Math.round((done / goal) * 100) : 0)
const digits = (v: string): number => Number(v.replace(/\D/g, '')) || 0

/* ---------- Meta del mes e indicadores de ventas ---------- */

function GoalModal({ k, onClose, onDone }: { k: Kpis; onClose: () => void; onDone: () => void }) {
  const [sales, setSales] = useState(k.goal?.sales_cop ? String(k.goal.sales_cop) : '')
  const [bookings, setBookings] = useState(k.goal?.bookings ? String(k.goal.bookings) : '')
  const act = useAction(async () => {
    await api.rpc('admin_save_goal', { p_month: k.month, p_sales: digits(sales) || null, p_bookings: digits(bookings) || null })
    onDone()
    onClose()
  })
  return (
    <Modal title={`Meta de ${monthLabel(k.month)}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Field label="Meta de ventas (COP, valor neto)" hint="Lo que se espera vender en el mes, con descuentos.">
          {(id) => <TextInput id={id} inputMode="numeric" value={sales} onChange={(e) => setSales(e.target.value)} placeholder="Ej. 80000000" autoComplete="off" />}
        </Field>
        {digits(sales) > 0 && <p className="-mt-1 text-sm font-extrabold text-deep">{money(digits(sales))}</p>}
        <Field label="Meta de reservas (opcional)">
          {(id) => <TextInput id={id} inputMode="numeric" value={bookings} onChange={(e) => setBookings(e.target.value)} placeholder="Ej. 200" autoComplete="off" />}
        </Field>
        <p className="text-xs font-medium text-slate-600">Deja los dos campos vacíos para quitar la meta.</p>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={act.busy}>Guardar</Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * La pista hacia la meta: la barra se llena al aparecer y el cangrejo camina hasta donde va el avance. `pace` (0–100) marca con una raya
 * dónde iría el avance vendiendo parejo todos los días; solo la pista principal lleva cangrejo y bandera.
 */
function Progress({ label, done, goal, format, pace, crab }: { label: string; done: number; goal: number; format: (n: number) => string; pace?: number | null; crab?: boolean }) {
  const on = useMounted()
  const p = pct(done, goal)
  const width = Math.min(100, Math.max(done > 0 ? 2 : 0, p))
  const at = on ? width : 0
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
        <span className="font-extrabold text-navy">{label}</span>
        <span className="tabular-nums text-slate-600"><b className="text-ink">{format(done)}</b> de {format(goal)} · <b className={cx('font-brand text-base', p >= 100 ? 'text-emerald-700' : 'text-navy')}>{p} %</b></span>
      </div>
      <div className={cx('relative', crab ? 'mr-5 mt-9' : 'mt-1.5')}>
        <div className={cx('overflow-hidden rounded-full bg-navy/10 ring-2 ring-navy/10', crab ? 'h-4' : 'h-3')} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(p, 100)}>
          <div className={cx('h-full rounded-full transition-[width] duration-1000 ease-out', p >= 100 ? 'bg-palm' : crab ? 'bg-crab' : 'bg-lagoon')} style={{ width: `${at}%` }} />
        </div>
        {pace != null && pace > 0 && pace < 100 && (
          <span aria-hidden title="Donde iríamos vendiendo parejo todos los días" className="absolute -top-1.5 bottom-[-0.375rem] w-[3px] -translate-x-1/2 rounded-full bg-navy" style={{ left: `${pace}%` }} />
        )}
        {crab && (
          <>
            <span aria-hidden className="absolute -top-7 -translate-x-1/2 transition-[left] duration-1000 ease-out" style={{ left: `${at}%` }}>
              <Mascot name="paracaidas" motion="bob" className="w-11" />
            </span>
            <span aria-hidden className="absolute -right-5 -top-6 text-navy"><Flag className={cx('size-6', p >= 100 ? 'fill-palm' : 'fill-sand')} /></span>
          </>
        )}
      </div>
      {crab && pace != null && pace > 0 && pace < 100 && <p aria-hidden className="mt-1.5 text-xs font-bold text-navy/65">La raya azul: donde iríamos hoy vendiendo parejo ({Math.round(pace)} %).</p>}
    </div>
  )
}

/** Cómo va frente a la meta: ritmo, cuánto falta y cuánto toca vender por día. */
function GoalCard({ k, onEdit }: { k: Kpis; onEdit: () => void }) {
  const sales = k.goal?.sales_cop ?? null
  const bookings = k.goal?.bookings ?? null
  const edit = <Button small onClick={onEdit}><Target className="size-4" aria-hidden /> {k.goal ? 'Editar meta' : 'Fijar meta'}</Button>
  const title = 'Meta del mes'
  if (!k.goal) {
    return (
      <Panel title={title} icon={Target} action={edit}>
        <Empty title="Este mes todavía no tiene meta" hint="Fíjala para ver el avance y el ritmo del equipo." />
      </Panel>
    )
  }
  // Ritmo: ¿el avance de la meta va a la par con los días que ya pasaron del mes?
  const timePct = k.days_in_month > 0 ? k.days_elapsed / k.days_in_month : 0
  const mainDone = sales ? k.team.sales_cop : k.team.bookings
  const mainGoal = sales ?? bookings ?? 0
  const onPace = mainGoal > 0 && mainDone / mainGoal >= timePct
  const missing = Math.max(mainGoal - mainDone, 0)
  const perDay = k.is_current && k.days_left > 0 ? Math.ceil(missing / k.days_left) : 0
  const unit = (n: number): string => (sales ? money(n) : plural(n, 'reserva', 'reservas'))
  // El ritmo parejo solo tiene sentido mientras el mes corre.
  const pace = k.is_current ? timePct * 100 : null
  return (
    <Panel title={title} icon={Target} action={edit}>
      <div className="space-y-4">
        {sales && <Progress crab label="Ventas" done={k.team.sales_cop} goal={sales} format={money} pace={pace} />}
        {bookings && <Progress crab={!sales} label="Reservas" done={k.team.bookings} goal={bookings} format={num} pace={pace} />}
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
          {k.is_future ? (
            <Badge tone="info">Mes por venir</Badge>
          ) : missing === 0 ? (
            <Badge tone="success">{k.is_current ? 'Meta cumplida' : 'Cumplida'}</Badge>
          ) : k.is_current ? (
            <Badge tone={onPace ? 'success' : 'warning'}>{onPace ? 'Vas al día' : 'Por debajo del ritmo'}</Badge>
          ) : (
            <Badge tone="warning">No se alcanzó</Badge>
          )}
          {k.is_current && missing > 0 && (
            <span>
              Faltan <b className="tabular-nums text-ink">{unit(missing)}</b> · {k.days_left === 1 ? 'queda' : 'quedan'} {plural(k.days_left, 'día', 'días')}
              {perDay > 0 && <> · hay que {sales ? 'vender' : 'cerrar'} <b className="tabular-nums text-ink">{unit(perDay)}</b> al día</>}
            </span>
          )}
          {!k.is_current && !k.is_future && missing > 0 && <span>Faltaron <b className="tabular-nums text-ink">{unit(missing)}</b></span>}
        </div>
      </div>
    </Panel>
  )
}

/** «+12 % vs. mes anterior (…)» frente a lo del mes anterior a esta misma fecha. El porcentaje va primero: en el celular el texto se recorta al final. */
function versus(now: number, before: number, until: string, isMoney: boolean): { text: string; tone?: 'danger' } {
  const was = `${isMoney ? money(before) : num(before)} al ${shortDay(until)}`
  if (before <= 0) return { text: 'Sin ventas el mes anterior a esta fecha para comparar' }
  const d = Math.round(((now - before) / before) * 100)
  return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)} % vs. mes anterior (${was})`, tone: d < 0 ? 'danger' : undefined }
}

function Indicators({ k }: { k: Kpis }) {
  const { go } = useAdmin()
  // Pendientes del propio día (los mismos números del menú); solo tienen sentido en el mes en curso.
  const leads = useQuery<Page<unknown>>(k.is_current ? 'leads' : null, { status: 'open', size: 1 }, { refreshMs: 60_000 })
  const prospects = useQuery<Page<unknown>>(k.is_current ? 'prospects' : null, { status: 'open', due: 1, size: 1 }, { refreshMs: 60_000 })
  const vsSales = versus(k.team.sales_cop, k.previous.sales_cop, k.previous.until, true)
  const vsBookings = versus(k.team.bookings, k.previous.bookings, k.previous.until, false)
  const avg = k.team.bookings > 0 ? Math.round(k.team.sales_cop / k.team.bookings) : null
  const goalSales = k.goal?.sales_cop ?? 0
  // Por día (no acumulado): la leyenda de la gráfica suma cada serie y un acumulado sumado daría un total falso.
  const series = [{ name: 'Ventas', color: '#015ca2', values: k.daily.map((d) => d.sales_cop) }]
  if (goalSales > 0) series.push({ name: 'Ritmo de la meta', color: '#f7c304', values: k.daily.map(() => Math.round(goalSales / k.days_in_month)) })
  // Los dos pendientes del día (solo en el mes en curso) van en la misma grilla: 6 cifras en 3 columnas, sin una fila suelta.
  const press = 'h-full rounded-3xl text-left transition [&>*]:h-full duration-150 hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-deep'
  return (
    <>
      <div className={cx('grid grid-cols-2 gap-3', k.is_current ? 'lg:grid-cols-3' : 'lg:grid-cols-4')}>
        <Stat index={0} label="Ventas del mes" value={money(k.team.sales_cop)} hint={k.is_future ? undefined : vsSales.text} tone={vsSales.tone} icon={TrendingUp} />
        <Stat index={1} label="Reservas vendidas" value={num(k.team.bookings)} hint={k.is_future ? undefined : vsBookings.text} tone={vsBookings.tone} icon={Flag} />
        <Stat index={2} label="Pasajeros" value={num(k.team.passengers)} icon={Users} />
        <Stat index={3} label="Ticket promedio" value={avg === null ? '—' : money(avg)} hint="Por reserva vendida" icon={Target} />
        {k.is_current && (
          <>
            <button type="button" onClick={() => go('seguimiento')} className={press}>
              <Stat index={4} color="sea" label="Clientes sin pagar" value={leads.data ? num(leads.data.total) : '…'} hint="No terminaron de pagar · Ver →" icon={PhoneCall} />
            </button>
            <button type="button" onClick={() => go('potenciales')} className={press}>
              <Stat index={5} color="sun" label="Seguimientos para hoy" value={prospects.data ? num(prospects.data.total) : '…'} hint="Potenciales por escribir · Ver →" icon={CalendarClock} />
            </button>
          </>
        )}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Ventas por día">
          {k.daily.length >= 2 ? <LineChart points={k.daily.map((d) => shortDay(d.day))} series={series} format={money} /> : <p className="py-6 text-center text-sm text-slate-500">{k.is_future ? 'Este mes todavía no empieza.' : 'La gráfica aparece desde el segundo día del mes.'}</p>}
        </Panel>
        <Panel title="Ventas por asesor">
          <BarList items={k.by_advisor.map((a) => ({ label: a.name, value: a.sales_cop, sub: plural(a.bookings, 'reserva', 'reservas') }))} format={money} />
        </Panel>
      </div>
    </>
  )
}

/** La meta del mes y los indicadores de ventas contra el mes anterior (solo cuando el periodo es un mes). */
export default function MonthPanel({ month, signal }: { month: string; signal: number }) {
  const [goalOpen, setGoalOpen] = useState(false)
  const q = useQuery<Kpis>('kpis', { month }, { refreshMs: 60_000 })
  useRefreshOn(signal, q.reload)
  const closeGoal = useCallback(() => setGoalOpen(false), [])
  const k = q.data
  return (
    <section aria-label="Indicadores del mes" className="space-y-3">
      {q.loading && <Panel pad={false}><Loading rows={4} /></Panel>}
      {q.error && !q.data && <Panel><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>}
      {k && (
        <>
          <GoalCard k={k} onEdit={() => setGoalOpen(true)} />
          <Indicators k={k} />
          {k.is_current && <p className="text-xs text-slate-500">Venta = reserva confirmada, contada por la fecha en que se creó y por su valor neto (después de descuentos). Hoy es {longDay(k.today)} ({relativeDay(k.today)}).</p>}
        </>
      )}
      {k && goalOpen && <GoalModal k={k} onClose={closeGoal} onDone={q.reload} />}
    </section>
  )
}
