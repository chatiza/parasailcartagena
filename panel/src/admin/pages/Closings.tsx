import { useState } from 'react'
import { ArrowRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, Lock, LockOpen, ShieldAlert } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, useQuery } from '../hooks'
import { BOOKING_STATUS, EXPERIENCES } from '../labels'
import { addDays, day, money, monthEnd, monthLabel, monthStart, stamp, todayIso } from '../format'
import { ReasonModal } from '../Actions'
import { Badge, Button, Card, ErrorState, Kpi, LINK_BTN, Loading, Modal, Notice, PageTitle, ROUND_BTN, Select, StatusBadge, TextInput, cx } from '../ui'
import { THEAD, TROW } from './ads/kit'
import { ActivityCard, type Activity } from '../ActivityReport'

interface Totals {
  sales_created_n: number; sales_created_cop: number; activities_n: number; activities_pax: number; attended_n: number; no_show_n: number; cancellations_n: number; reschedules_n: number
  cash_in_cop: number; cash_in_us_cop?: number; cash_in_provider_cop?: number; cash_in_owner_cop?: number; settlements_collected_cop?: number; settlements_net_cop?: number; cash_refunds_cop: number; cash_net_cop: number; balance_pending_cop: number; commissions_generated_cop: number; commissions_paid_cop: number; commissions_pending_cop: number; adjustments_cop: number
  operator_lost_n?: number; operator_lost_cop?: number; operator_lost_pax?: number
  not_realized_n?: number; not_realized_cop?: number; transfers_n?: number; transferred_cop?: number
  regular_sales_n?: number; regular_sales_cop?: number; alt_sales_n?: number; alt_sales_cop?: number; alt_pax?: number; alt_cost_cop?: number; alt_margin_cop?: number
}
interface Report {
  period: string; totals: Totals
  by_experience: { experience_id: string; sales_n: number; sales_cop: number; activities_n: number }[]
  by_provider: { provider_name: string; activities_n: number; pax: number; sales_cop: number; commission_cop: number }[]
  bookings: { id: string; date: string; created: string; experience: string; pax: number; provider: string | null; payable_cop: number; net_paid_cop: number; balance_cop: number; status: string; attendance: string; commission_cop: number | null }[]
  blockers: { payments_pending_verification: number; changes_pending_approval: number }
  warnings: Record<string, number>
  /** Ventas que se cayeron porque el operador no las reportó a tiempo (por fecha de la venta). */
  operator_losses?: OperatorLosses
  /** Vendido vs. realizado, no realizadas por motivo y traslados de saldo (migración 20270220000000). */
  activity?: Activity
  /** Ventas con operador alternativo (por fecha de la venta): costo del operador y utilidad (migración 20270224000000). */
  alternative?: Alternative
}
interface Alternative {
  by_operator: { operator_name: string; provider_name: string; n: number; pax: number; sales_cop: number; cost_cop: number; margin_cop: number }[]
  by_advisor: { advisor_name: string; n: number; sales_cop: number; margin_cop: number }[]
  rows: { booking_id: string; holder_name: string; experience: string; plan_name: string | null; activity_date: string; sale_date: string; operator_name: string | null; provider_name: string | null; advisor_name: string | null; pax: number; sales_cop: number; cost_cop: number | null; margin_cop: number; reason: string | null }[]
}
interface OperatorLosses {
  by_provider: { provider_name: string; n: number; pax: number; value_cop: number }[]
  by_advisor: { advisor_name: string; n: number; value_cop: number }[]
  rows: { booking_id: string; holder_name: string; experience: string; activity_date: string; sale_date: string; provider_name: string; advisor_name: string | null; value_cop: number; pax: number; net_paid_cop: number; reason: string }[]
}
interface ClosingRow { id: string; period: string; version: number; status: string; approved_at: string; notes: string | null; totals: Totals }
interface Drift { metric: string; closed: number; today: number; difference: number; expected_change: boolean }

const WARN: Record<string, string> = {
  attendance_pending: 'actividades realizadas sin asistencia marcada',
  paid_online_without_ledger: 'reservas pagadas en línea sin registro en el ledger',
  online_amount_differs: 'pagos en línea con monto distinto al esperado',
  sales_without_provider: 'ventas sin proveedor asignado',
  provider_without_commission_rule: 'ventas con proveedor y sin valor neto definido',
  overpaid: 'reservas con más dinero recibido que su valor',
  integration_errors_open: 'errores de integración sin revisar en el mes',
}
const METRIC: Record<string, string> = {
  sales_created_n: 'Ventas (cantidad)', sales_created_cop: 'Valor de las reservas', activities_n: 'Actividades', activities_pax: 'Pasajeros', attended_n: 'Asistieron', no_show_n: 'No asistieron',
  cancellations_n: 'Cancelaciones', reschedules_n: 'Reprogramaciones', cash_in_cop: 'Recaudo', cash_in_us_cop: 'Recaudo por nosotros', cash_in_provider_cop: 'Recaudo por proveedores', cash_in_owner_cop: 'Recaudo por el dueño (dueña del parasail)', settlements_collected_cop: 'Cobrado por proveedores (liquidado)', settlements_net_cop: 'Neto liquidado a proveedores', cash_refunds_cop: 'Reembolsos', cash_net_cop: 'Recaudo neto', balance_pending_cop: 'Saldos pendientes',
  commissions_generated_cop: 'Comisiones generadas', commissions_paid_cop: 'Comisiones pagadas', commissions_pending_cop: 'Comisiones pendientes', adjustments_cop: 'Ajustes autorizados',
  not_realized_n: 'No realizadas (cantidad)', not_realized_cop: 'No realizadas (valor)', transfers_n: 'Traslados de saldo (cantidad)', transferred_cop: 'Trasladado entre actividades',
  regular_sales_n: 'Ventas con capacidad habitual (cantidad)', regular_sales_cop: 'Ventas con capacidad habitual (valor)',
  alt_sales_n: 'Ventas con operador alterno (cantidad)', alt_sales_cop: 'Ventas con operador alterno (valor)', alt_pax: 'Operador alterno (personas)',
  alt_cost_cop: 'Operador alterno: a pagar', alt_margin_cop: 'Operador alterno: utilidad',
  operator_lost_n: 'Perdidas por el operador (cantidad)', operator_lost_cop: 'Perdidas por el operador (valor)', operator_lost_pax: 'Perdidas por el operador (personas)',
}
const isMoneyMetric = (k: string) => k.endsWith('_cop')

function periods(): string[] {
  const out: string[] = []
  let cur = monthStart(todayIso())
  for (let i = 0; i < 18; i++) {
    cur = monthStart(addDays(cur, -1))
    out.push(cur)
  }
  return out
}

/**
 * En cuatro columnas (dos en el celular), la última fila se completa: si sobran 1, 2 o 3 cifras, las últimas se ensanchan para
 * no dejar huecos en blanco.
 */
function spanOf(i: number, n: number): string | undefined {
  const r4 = n % 4
  const fromEnd = n - 1 - i
  const md = r4 === 1 && fromEnd === 0 ? 'md:col-span-4' : r4 === 2 && fromEnd < 2 ? 'md:col-span-2' : r4 === 3 && fromEnd === 0 ? 'md:col-span-2' : undefined
  const sm = n % 2 === 1 && fromEnd === 0 ? 'col-span-2' : undefined
  return cx(sm, md, sm && !md && 'md:col-span-1') || undefined
}

function Totals({ t }: { t: Totals }) {
  // Las cuatro que más se miran, con el color de la marca; el resto en blanco.
  const items = [
    <Kpi key="ventas" color="sea" label="Ventas del mes" value={money(t.sales_created_cop)} hint={`${t.sales_created_n} reservas creadas`} />,
    <Kpi key="recaudo" color="palm" label="Recaudo neto" value={money(t.cash_net_cop)} hint={`${money(t.cash_in_cop)} − ${money(t.cash_refunds_cop)} reembolsos`} />,
    <Kpi key="saldos" color={t.balance_pending_cop > 0 ? 'sun' : 'white'} label="Saldos pendientes de clientes" value={money(t.balance_pending_cop)} hint="actividades del mes" />,
    <Kpi key="actividades" color="bubble" label="Actividades realizadas" value={t.activities_n} hint={`${t.activities_pax} pasajeros · ${t.attended_n} asistieron · ${t.no_show_n} no`} />,
    <Kpi key="canceladas" label="Canceladas" value={t.cancellations_n} hint={`${t.reschedules_n} reprogramaciones`} />,
    <Kpi key="generadas" label="Comisiones generadas" value={money(t.commissions_generated_cop)} hint={`${money(t.commissions_pending_cop)} por liquidar`} />,
    <Kpi key="pagadas" label="Comisiones pagadas" value={money(t.commissions_paid_cop)} hint="liquidaciones pagadas en el mes" />,
    t.cash_in_provider_cop !== undefined && <Kpi key="recaudo-prov" label="Recaudo por proveedores" value={money(t.cash_in_provider_cop)} hint={`${t.cash_in_owner_cop ? `Incluye el dueño de la embarcación: ${money(t.cash_in_owner_cop)} · ` : ''}Por nosotros: ${money(t.cash_in_us_cop ?? 0)}`} />,
    t.settlements_net_cop !== undefined && <Kpi key="neto-prov" label="Neto liquidado a proveedores" value={money(t.settlements_net_cop)} hint={`Cobrado por ellos: ${money(t.settlements_collected_cop ?? 0)}`} />,
    <Kpi key="ajustes" label="Ajustes autorizados" value={money(t.adjustments_cop)} />,
    // Ventas que el equipo cerró bien y se cayeron por el operador: no son ventas del mes, pero sí cierres buenos.
    t.operator_lost_n !== undefined && <Kpi key="operador" color={t.operator_lost_n > 0 ? 'sun' : 'white'} label="Perdidas por el operador" value={money(t.operator_lost_cop ?? 0)} hint={`${t.operator_lost_n} ventas · cierres del equipo: ${t.sales_created_n + t.operator_lost_n}`} />,
  ].filter(Boolean)
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 [&>div>*]:h-full">
      {items.map((k, i) => <div key={i} className={spanOf(i, items.length)}>{k}</div>)}
    </div>
  )
}

/**
 * Ventas perdidas por el operador: el asesor cerró la venta, el operador no la reportó a tiempo y se agotó el cupo. Por operador, por
 * asesor y la lista, para saber al cerrar el mes que el cierre estuvo bien y el problema fue el operador.
 */
function OperatorLossesCard({ o, t }: { o: OperatorLosses; t: Totals }) {
  const n = t.operator_lost_n ?? 0
  return (
    <Card title="Ventas perdidas por el operador">
      {n === 0 ? (
        <Notice tone="info">Ninguna venta del mes se marcó como perdida por el operador. Se marca en la ficha de la reserva (Acciones delicadas → «Perdida por el operador»).</Notice>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            El equipo cerró <b>{t.sales_created_n + n}</b> ventas: <b>{t.sales_created_n}</b> quedaron y <b>{n}</b> ({money(t.operator_lost_cop ?? 0)}, {t.operator_lost_pax ?? 0} personas) se cayeron porque el operador no las reportó a tiempo y se agotó el cupo.
            El cierre de esas ventas estuvo bien.
          </p>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-3 py-2">Operador</th><th className="px-2 text-right">Ventas</th><th className="px-2 text-right">Personas</th><th className="px-3 text-right">Valor</th></tr></thead>
              <tbody>{o.by_provider.map((p) => <tr key={p.provider_name} className={TROW}><td className="px-3 py-2 font-bold text-navy">{p.provider_name}</td><td className="px-2 text-right tabular-nums">{p.n}</td><td className="px-2 text-right tabular-nums">{p.pax}</td><td className="px-3 text-right tabular-nums">{money(p.value_cop)}</td></tr>)}</tbody></table></div>
            <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-3 py-2">Asesor que la cerró</th><th className="px-2 text-right">Ventas</th><th className="px-3 text-right">Valor</th></tr></thead>
              <tbody>{o.by_advisor.map((a) => <tr key={a.advisor_name} className={TROW}><td className="px-3 py-2 font-bold text-navy">{a.advisor_name}</td><td className="px-2 text-right tabular-nums">{a.n}</td><td className="px-3 text-right tabular-nums">{money(a.value_cop)}</td></tr>)}</tbody></table></div>
          </div>
          <ul className="divide-y divide-navy/5 rounded-2xl ring-2 ring-navy/10">
            {o.rows.map((x) => (
              <li key={x.booking_id} className="px-3 py-2 text-sm">
                <p className="flex flex-wrap items-baseline justify-between gap-2"><b className="text-navy">{x.holder_name}</b><span className="tabular-nums font-bold">{money(x.value_cop)}</span></p>
                <p className="text-xs text-slate-600">{EXPERIENCES[x.experience] ?? x.experience} · actividad {day(x.activity_date, false)} · vendida {day(x.sale_date, false)} · {x.pax} pers. · {x.provider_name} · {x.advisor_name ?? 'Sin asesor (web)'}{x.net_paid_cop > 0 ? ` · pagado ${money(x.net_paid_cop)}` : ''}</p>
                <p className="text-xs italic text-slate-500">{x.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

/**
 * Ventas con operador alternativo (cuando el habitual no tenía cupos y se vendió con otro): cuántas fueron con la capacidad habitual y
 * cuántas con otro operador; de estas, lo que pagó el cliente, lo que se le paga al operador y la utilidad. Siguen contando como ventas.
 */
function AlternativeCard({ a, t }: { a: Alternative; t: Totals }) {
  const n = t.alt_sales_n ?? 0
  return (
    <Card title="Ventas con operador alterno">
      {n === 0 ? (
        <Notice tone="info">Todas las ventas del mes fueron con la capacidad habitual. Una venta con otro operador se registra en Nueva venta → «¿Quién opera?» → Operador alternativo.</Notice>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            De <b>{t.sales_created_n}</b> ventas del mes, <b>{t.regular_sales_n ?? t.sales_created_n - n}</b> ({money(t.regular_sales_cop ?? 0)}) fueron con la capacidad habitual y <b>{n}</b> ({money(t.alt_sales_cop ?? 0)}, {t.alt_pax ?? 0} personas) con un operador alterno:
            se le pagan <b>{money(t.alt_cost_cop ?? 0)}</b> y la utilidad de Parasail Cartagena es <b>{money(t.alt_margin_cop ?? 0)}</b>.
          </p>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-3 py-2">Operador</th><th className="px-2 text-right">Ventas</th><th className="px-2 text-right">Valor</th><th className="px-2 text-right">A pagar</th><th className="px-3 text-right">Utilidad</th></tr></thead>
              <tbody>{a.by_operator.map((p) => <tr key={`${p.operator_name}|${p.provider_name}`} className={TROW}><td className="px-3 py-2 font-bold text-navy">{p.operator_name}{p.provider_name !== p.operator_name ? <span className="block text-xs font-medium text-slate-600">se le paga a {p.provider_name}</span> : null}</td><td className="px-2 text-right tabular-nums">{p.n}</td><td className="px-2 text-right tabular-nums">{money(p.sales_cop)}</td><td className="px-2 text-right tabular-nums">{money(p.cost_cop)}</td><td className="px-3 text-right tabular-nums font-bold">{money(p.margin_cop)}</td></tr>)}</tbody></table></div>
            <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-3 py-2">Asesor</th><th className="px-2 text-right">Ventas</th><th className="px-2 text-right">Valor</th><th className="px-3 text-right">Utilidad</th></tr></thead>
              <tbody>{a.by_advisor.map((x) => <tr key={x.advisor_name} className={TROW}><td className="px-3 py-2 font-bold text-navy">{x.advisor_name}</td><td className="px-2 text-right tabular-nums">{x.n}</td><td className="px-2 text-right tabular-nums">{money(x.sales_cop)}</td><td className="px-3 text-right tabular-nums">{money(x.margin_cop)}</td></tr>)}</tbody></table></div>
          </div>
          <ul className="divide-y divide-navy/5 rounded-2xl ring-2 ring-navy/10">
            {a.rows.map((x) => (
              <li key={x.booking_id} className="px-3 py-2 text-sm">
                <p className="flex flex-wrap items-baseline justify-between gap-2"><b className="text-navy">{x.holder_name}</b><span className="tabular-nums font-bold">{money(x.sales_cop)} · utilidad {money(x.margin_cop)}</span></p>
                <p className="text-xs text-slate-600">{x.plan_name || (EXPERIENCES[x.experience] ?? x.experience)} · actividad {day(x.activity_date, false)} · vendida {day(x.sale_date, false)} · {x.pax} pers. · {x.operator_name ?? '—'}{x.cost_cop !== null ? ` (${money(x.cost_cop)})` : ''} · {x.advisor_name ?? 'Sin asesor (web)'}</p>
                {x.reason && <p className="text-xs italic text-slate-500">{x.reason}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

export default function Closings() {
  const opts = periods()
  const [period, setPeriod] = useState(opts[0]!)
  const ym = period.slice(0, 7)
  const preview = useQuery<Report>('closings/preview', { period: ym })
  const history = useQuery<Page<ClosingRow>>('closings', { size: 24 })
  const current = history.data?.rows.find((c) => c.period === period && c.status === 'approved')
  const drift = useQuery<Drift[]>(current ? 'closings/drift' : null, { period: ym })
  const [approve, setApprove] = useState(false)
  const [correct, setCorrect] = useState(false)
  const [showRows, setShowRows] = useState(false)
  const act = useAction(async (notes: string) => { await api.rpc('approve_closing', { p_period: period, ...(notes ? { p_notes: notes } : {}) }); history.reload(); preview.reload(); drift.reload(); return true })
  const [notes, setNotes] = useState('')
  const r = preview.data
  const blockers = r ? r.blockers.payments_pending_verification + r.blockers.changes_pending_approval : 0
  const warns = r ? Object.entries(r.warnings).filter(([, n]) => n > 0) : []
  const finished = monthEnd(period) < todayIso()
  const { go } = useAdmin()
  // Flechas: anterior = más viejo (las opciones van de la más nueva a la más vieja).
  const idx = opts.indexOf(period)

  return (
    <>
      <PageTitle
        title="Cierres mensuales"
        sub="Ventas por fecha de creación; actividades, por fecha de realización"
        actions={<>
          <a href={api.exportUrl({ report: 'reservas', basis: 'activity', from: monthStart(period), to: monthEnd(period) })} className={LINK_BTN}><Download className="size-4" aria-hidden /> Reservas del mes</a>
          <a href={api.exportUrl({ report: 'cierres', from: '2024-01-01', to: todayIso() })} className={LINK_BTN}><Download className="size-4" aria-hidden /> Histórico</a>
        </>}
      />
      {/* El mes en una barra: flechas para moverse, la lista para saltar y si está cerrado o abierto. */}
      <section aria-label="Mes del cierre" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] bg-white p-2.5 shadow-card ring-2 ring-navy/10">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-sand text-navy shadow-sm"><CalendarDays className="size-5" /></span>
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-navy/60">Estás revisando</p>
            <h2 className="font-brand text-lg leading-tight text-navy first-letter:uppercase sm:text-xl">{monthLabel(period)}</h2>
          </div>
          {current ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-palm/40 px-3 py-1 text-xs font-extrabold text-navy"><Lock className="size-3.5" aria-hidden /> Cerrado · v{current.version} · {stamp(current.approved_at)}</span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sand/60 px-3 py-1 text-xs font-extrabold text-amber-900"><LockOpen className="size-3.5" aria-hidden /> Abierto</span>
          )}
        </div>
        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <button type="button" className={ROUND_BTN} aria-label="Mes anterior" disabled={idx >= opts.length - 1} onClick={() => setPeriod(opts[idx + 1]!)}><ChevronLeft className="size-4" /></button>
          <Select aria-label="Mes" className="min-w-0 flex-1 sm:w-52 sm:flex-none" value={period} onChange={(e) => setPeriod(e.target.value)}>{opts.map((p) => <option key={p} value={p}>{monthLabel(p)}</option>)}</Select>
          <button type="button" className={ROUND_BTN} aria-label="Mes siguiente" disabled={idx <= 0} onClick={() => setPeriod(opts[idx - 1]!)}><ChevronRight className="size-4" /></button>
        </div>
      </section>

      {preview.loading && <Card pad={false}><Loading rows={6} /></Card>}
      {preview.error && !r && <Card><ErrorState message={preview.error.message} onRetry={preview.reload} /></Card>}
      {r && (
        <div className="space-y-4">
          {current && (
            <Card title="Evidencia del cierre aprobado" action={<Button small onClick={() => setCorrect(true)}><ShieldAlert className="size-4" aria-hidden /> Corrección extraordinaria</Button>}>
              <p className="mb-3 text-sm text-slate-600">Este mes está bloqueado para cambios ordinarios. Lo que sigue son los totales congelados al aprobar el cierre{current.notes ? ` («${current.notes}»)` : ''}.</p>
              <Totals t={current.totals} />
              <h3 className="mb-1.5 mt-4 font-brand text-base text-navy">Diferencias contra los datos de hoy</h3>
              {drift.loading && <Loading rows={2} />}
              {drift.data && drift.data.length === 0 && <Notice tone="info">Los datos de hoy coinciden con el cierre.</Notice>}
              {drift.data && drift.data.length > 0 && (
                <ul className="divide-y divide-navy/5 rounded-2xl ring-2 ring-navy/10">
                  {drift.data.map((d) => (
                    <li key={d.metric} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span>{METRIC[d.metric] ?? d.metric} {d.expected_change && <Badge>esperado: sigue evolucionando</Badge>}</span>
                      <span className="tabular-nums">{isMoneyMetric(d.metric) ? money(d.closed) : d.closed} → <b className={cx(!d.expected_change && 'text-rose-700')}>{isMoneyMetric(d.metric) ? money(d.today) : d.today}</b></span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          <Card title={current ? 'Datos de hoy para este mes' : 'Totales del mes'}>
            <Totals t={r.totals} />
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title="Totales por experiencia" pad={false}>
              <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-4 py-2">Experiencia</th><th className="px-2 text-right">Ventas</th><th className="px-4 text-right">Actividades</th></tr></thead>
                <tbody>{r.by_experience.map((e) => <tr key={e.experience_id} className={TROW}><td className="px-4 py-2 font-bold text-navy">{EXPERIENCES[e.experience_id]}</td><td className="whitespace-nowrap px-2 text-right tabular-nums">{money(e.sales_cop)} <span className="text-xs text-slate-600">({e.sales_n})</span></td><td className="px-4 text-right tabular-nums">{e.activities_n}</td></tr>)}</tbody></table></div>
            </Card>
            <Card title="Totales por proveedor" pad={false}>
              <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-4 py-2">Proveedor</th><th className="px-2 text-right">Actividades</th><th className="px-2 text-right">Ventas</th><th className="px-4 text-right">Comisión</th></tr></thead>
                <tbody>{r.by_provider.map((p) => <tr key={p.provider_name} className={TROW}><td className="px-4 py-2 font-bold text-navy">{p.provider_name}</td><td className="px-2 text-right tabular-nums">{p.activities_n}</td><td className="px-2 text-right tabular-nums">{money(p.sales_cop)}</td><td className="px-4 text-right tabular-nums">{money(p.commission_cop)}</td></tr>)}</tbody></table></div>
            </Card>
          </div>

          {r.activity && <ActivityCard a={r.activity} />}

          {r.alternative && <AlternativeCard a={r.alternative} t={r.totals} />}

          {r.operator_losses && <OperatorLossesCard o={r.operator_losses} t={r.totals} />}

          <Card title="Conciliación">
            {blockers > 0 && (
              <div className="mb-3 space-y-2">
                <Notice tone="danger"><b>No se puede cerrar todavía.</b> Resuelve esto primero:</Notice>
                {/* Cada pendiente lleva a la pantalla donde se resuelve. */}
                <div className="flex flex-wrap gap-2">
                  {r.blockers.payments_pending_verification > 0 && <button type="button" onClick={() => go('pagos')} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-sand px-4 text-sm font-extrabold text-navy shadow-sm transition hover:-translate-y-px active:translate-y-px"><b className="grid size-6 place-items-center rounded-full bg-white text-xs">{r.blockers.payments_pending_verification}</b> pagos por verificar <ArrowRight className="size-4" aria-hidden /></button>}
                  {r.blockers.changes_pending_approval > 0 && <button type="button" onClick={() => go('novedades')} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-sand px-4 text-sm font-extrabold text-navy shadow-sm transition hover:-translate-y-px active:translate-y-px"><b className="grid size-6 place-items-center rounded-full bg-white text-xs">{r.blockers.changes_pending_approval}</b> novedades por aprobar <ArrowRight className="size-4" aria-hidden /></button>}
                </div>
              </div>
            )}
            {warns.length === 0 && blockers === 0 && <Notice tone="info">Sin inconsistencias detectadas en el mes.</Notice>}
            {warns.length > 0 && <ul className="space-y-1.5 text-sm text-slate-700">{warns.map(([k, n]) => <li key={k} className="flex items-center gap-2"><b className="grid min-w-7 place-items-center rounded-full bg-sand/70 px-1.5 text-xs font-extrabold text-navy">{n}</b> {WARN[k] ?? k}</li>)}</ul>}
            <Button small variant="ghost" className="mt-3 -ml-2" aria-expanded={showRows} onClick={() => setShowRows((s) => !s)}><ChevronDown className={cx('size-4 transition', showRows && 'rotate-180')} aria-hidden /> {showRows ? 'Ocultar' : 'Ver'} {r.bookings.length} reservas</Button>
            {showRows && (
              <div className="mt-2 max-h-96 overflow-auto rounded-2xl ring-2 ring-navy/10">
                <table className="w-full text-xs"><thead className={cx('sticky top-0 text-left', THEAD, 'bg-cream')}><tr><th className="px-3 py-2">Actividad</th><th>Creada</th><th>Exp.</th><th>Pax</th><th>Proveedor</th><th className="text-right">Venta</th><th className="text-right">Pagado</th><th className="text-right">Saldo</th><th className="px-2">Estado</th></tr></thead>
                  <tbody>{r.bookings.map((b) => <tr key={b.id} className={TROW}><td className="px-3 py-1.5">{day(b.date, false)}</td><td>{day(b.created, false)}</td><td>{EXPERIENCES[b.experience]}</td><td>{b.pax}</td><td>{b.provider ?? '—'}</td><td className="text-right tabular-nums">{money(b.payable_cop)}</td><td className="text-right tabular-nums">{money(b.net_paid_cop)}</td><td className="text-right tabular-nums">{money(b.balance_cop)}</td><td className="px-2"><StatusBadge dict={BOOKING_STATUS} value={b.status} /></td></tr>)}</tbody></table>
              </div>
            )}
            {/* La aprobación va al final de la conciliación: es lo que la habilita. */}
            {!current && (
              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t-2 border-navy/5 pt-4">
                <Button variant="primary" className="w-full sm:w-auto" disabled={!finished || blockers > 0} onClick={() => setApprove(true)}><Lock className="size-4" aria-hidden /> Aprobar cierre</Button>
                {!finished ? <span className="text-sm font-semibold text-slate-600">El mes todavía no termina.</span> : blockers > 0 ? <span className="text-sm font-semibold text-slate-600">Resuelve primero lo pendiente.</span> : null}
              </div>
            )}
          </Card>
        </div>
      )}

      {history.data && history.data.rows.length > 0 && (
        <Card title="Cierres anteriores" className="mt-4" pad={false}>
          <ul className="divide-y divide-navy/5">
            {history.data.rows.map((c) => (
              <li key={c.id}><button type="button" onClick={() => setPeriod(c.period)} aria-current={c.period === period || undefined} className={cx('flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-sm transition-colors hover:bg-sea-50/70', c.period === period && 'bg-sea-50')}><span className="inline-block font-extrabold text-navy first-letter:uppercase">{monthLabel(c.period)} <span className="font-semibold text-slate-600">· versión {c.version}</span></span><span className="flex items-center gap-3 tabular-nums"><b className="font-brand text-navy">{money(c.totals.cash_net_cop)}</b> recaudo<Badge tone={c.status === 'approved' ? 'success' : 'neutral'}>{c.status === 'approved' ? 'Vigente' : 'Reemplazado'}</Badge></span></button></li>
            ))}
          </ul>
        </Card>
      )}

      {approve && (
        <Modal title={`Aprobar cierre de ${monthLabel(period)}`} onClose={() => setApprove(false)}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run(notes.trim()).then((ok) => ok && setApprove(false)) }}>
            <Notice tone="warning">Se congelan estos totales y se bloquean los cambios ordinarios a las reservas del mes. Corregir después exige una autorización extraordinaria con motivo.</Notice>
            <TextInput aria-label="Notas del cierre" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notas del cierre (opcional)" maxLength={300} />
            {act.error && <Notice tone="danger">{act.error}</Notice>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={() => setApprove(false)}>Cancelar</Button><Button type="submit" variant="primary" busy={act.busy}><Lock className="size-4" aria-hidden /> Aprobar cierre</Button></div>
          </form>
        </Modal>
      )}
      {correct && <ReasonModal title="Corrección extraordinaria" label="Motivo · mínimo 10 letras, queda en Auditoría" confirm="Autorizar por 2 horas" min={10} onClose={() => setCorrect(false)} onSubmit={async (reason) => { await api.rpc('authorize_period_correction', { p_period: period, p_reason: reason }) }} />}
    </>
  )
}
