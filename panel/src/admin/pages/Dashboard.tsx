import { useState, type CSSProperties } from 'react'
import { AlertTriangle, ArrowRight, Ban, CalendarCheck, CircleDollarSign, Clock, Coins, FileCheck2, HandCoins, Receipt, ShieldCheck, Sparkles, Ticket, TrendingUp, Undo2, Users, Wallet, X } from 'lucide-react'
import { Mascot } from '../../components/brand/Mascot'
import { useAdmin } from '../context'
import { segCls } from '../PeriodStrip'
import { useQuery } from '../hooks'
import { BOOKING_STATUS, EXPERIENCES, PAYMENT_STATUS, SLOT_TIME, SOURCES, expLabel } from '../labels'
import { day, money, num, relativeDay, shortDay } from '../format'
import { useProviders } from '../Actions'
import { Count, useMounted } from '../home/motion'
import { Button, Card, Empty, ErrorState, FilterBar, LINK_BTN, Loading, Notice, PageTitle, RefreshButton, Select, StatusBadge, cx } from '../ui'
import { Panel, Stat } from './ads/kit'

/**
 * «Resumen» del administrador, con el lenguaje de la marca y pensado para tocarlo: el periodo se elige aquí mismo, las cifras llevan a su
 * pantalla, la gráfica dice lo de cada día al pasar o tocar, y las barras de experiencia y proveedor filtran todo el resumen.
 * Los datos son los mismos de siempre (`/dashboard`): solo cambia cómo se muestran.
 */

interface Dash {
  commercial: { bookings_total: number; bookings_new: number; confirmed: number; pending: number; cancelled: number; abandoned: number; rescheduled: number; passengers: number; gross_sales_cop: number; discounts_cop: number; net_sales_cop: number }
  financial: {
    received_in_range_cop: number; refunds_in_range_cop: number; collected_on_these_bookings_cop: number; balance_pending_cop: number; unverified_n: number; unverified_cop: number
    commission_generated_cop: number; commission_paid_cop: number; commission_in_settlement_cop: number; commission_pending_cop: number
    expenses_cop: number | null; operating_result_cop: number | null; note: string
  }
  by_experience: { experience_id: string; bookings: number; passengers: number; sales_cop: number }[]
  by_provider: { provider_id: string | null; provider_name: string; bookings: number; passengers: number; sales_cop: number; commission_cop: number }[]
  by_advisor: { advisor_id: string | null; advisor_name: string; bookings: number; sales_cop: number }[]
  by_origin: { origin: string; bookings: number; sales_cop: number }[]
  series: { day: string; sales_cop: number; received_cop: number }[]
  alerts: {
    upcoming: { id: string; date: string; slot_id: string; experience_id: string; holder_name: string; pax: number; provider_name: string | null; payment_status: string; balance_due_cop: number }[]
    pending_payment_links: number; pending_changes: number; pending_verification: number; attendance_pending_past: number
    confirmed_without_provider: number; provider_without_rule: number; integration_errors: number
  }
}

/* ------------------------------------------------------------------ Gráfica por día ------------------------------------------------------------------ */

export interface Bucket { label: string; from: string; to: string; sales: number; received: number }

/**
 * La serie lista para pintar: un punto por día si caben (hasta 45); si no, por semana (hasta ~6 meses) o por mes. Así un año entero
 * no son 365 barras imposibles de tocar.
 */
export function bucketSeries(series: Dash['series']): { unit: 'día' | 'semana' | 'mes'; buckets: Bucket[] } {
  const one = (s: Dash['series'][number]): Bucket => ({ label: shortDay(s.day), from: s.day, to: s.day, sales: s.sales_cop, received: s.received_cop })
  if (series.length <= 45) return { unit: 'día', buckets: series.map(one) }
  const byMonth = series.length > 190
  const out: Bucket[] = []
  series.forEach((s, i) => {
    const last = out[out.length - 1]
    const same = last && (byMonth ? last.from.slice(0, 7) === s.day.slice(0, 7) : Math.floor(i / 7) === Math.floor((i - 1) / 7))
    if (last && same) {
      last.to = s.day
      last.sales += s.sales_cop
      last.received += s.received_cop
    } else out.push(one(s))
  })
  for (const b of out) b.label = byMonth ? new Date(`${b.from.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('es-CO', { month: 'short', timeZone: 'UTC' }) : b.from === b.to ? shortDay(b.from) : `${shortDay(b.from)} – ${shortDay(b.to)}`
  return { unit: byMonth ? 'mes' : 'semana', buckets: out }
}

const SERIES = [
  { key: 'sales', name: 'Vendido', dot: 'bg-navy-soft', bar: 'bg-navy-soft' },
  { key: 'received', name: 'Recibido', dot: 'bg-palm', bar: 'bg-palm' },
] as const
type SeriesKey = (typeof SERIES)[number]['key']

/** Ventas y recaudo por día (o semana / mes): al pasar o tocar una barra dice lo de ese día; cada serie se puede ocultar. */
function DayChart({ series }: { series: Dash['series'] }) {
  const { unit, buckets } = bucketSeries(series)
  const [active, setActive] = useState<number | null>(null)
  const [hidden, setHidden] = useState<SeriesKey[]>([])
  const grown = useMounted()
  const shown = SERIES.filter((s) => !hidden.includes(s.key))
  const max = Math.max(1, ...buckets.flatMap((b) => shown.map((s) => b[s.key])))
  const best = buckets.reduce((bi, b, i) => (b.sales > (buckets[bi]?.sales ?? -1) ? i : bi), 0)
  const at = active !== null ? buckets[active] : undefined
  const total = (k: SeriesKey) => buckets.reduce((n, b) => n + b[k], 0)
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Series de la gráfica" className="flex flex-wrap gap-1.5">
          {SERIES.map((s) => {
            const on = !hidden.includes(s.key)
            return (
              <button key={s.key} type="button" aria-pressed={on} disabled={on && shown.length === 1} onClick={() => setHidden((h) => (on ? [...h, s.key] : h.filter((k) => k !== s.key)))} className={cx('inline-flex min-h-9 items-center gap-2 rounded-full px-3 text-sm font-extrabold ring-2 ring-inset transition active:scale-[0.97] disabled:cursor-default', on ? 'bg-white text-navy ring-navy/20' : 'bg-transparent text-navy/45 ring-navy/10 line-through')}>
                <span aria-hidden className={cx('size-3 rounded-full', on ? s.dot : 'bg-slate-300')} />{s.name} <span className="font-semibold tabular-nums no-underline">{money(total(s.key))}</span>
              </button>
            )
          })}
        </div>
        {/* Lo que se está señalando; sin señalar nada, el mejor del periodo. */}
        <p role="status" className="min-h-9 rounded-2xl bg-cream/70 px-3 py-1.5 text-sm font-bold text-navy ring-1 ring-navy/10">
          {at ? (
            <><span className="first-letter:uppercase">{at.label}</span>: {shown.map((s) => `${s.name.toLowerCase()} ${money(at[s.key])}`).join(' · ')}</>
          ) : buckets[best] && buckets[best].sales > 0 ? (
            <><Sparkles className="mr-1 inline size-4 text-crab-strong" aria-hidden />Mejor {unit}: {buckets[best].label} con {money(buckets[best].sales)}</>
          ) : (
            <>Toca una barra para ver ese {unit}</>
          )}
        </p>
      </div>
      <div role="group" aria-label={`Ventas y recaudo por ${unit}`} className="mt-3 flex h-44 items-end gap-px sm:h-56 sm:gap-0.5" onMouseLeave={() => setActive(null)}>
        {buckets.map((b, i) => (
          <button
            key={b.from}
            type="button"
            aria-label={`${b.label}: vendido ${money(b.sales)}, recibido ${money(b.received)}`}
            aria-pressed={active === i}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onClick={() => setActive(i)}
            className={cx('group flex h-full min-w-0 flex-1 items-end justify-center gap-px rounded-t-lg px-px transition-colors focus-visible:outline-offset-0', active === i ? 'bg-sand/50' : 'hover:bg-cream')}
          >
            {shown.map((s) => (
              <span key={s.key} aria-hidden className={cx('w-full max-w-7 rounded-t-md transition-[height] duration-700 ease-out', s.bar, active !== null && active !== i && 'opacity-45')} style={{ height: grown ? `${Math.max(b[s.key] > 0 ? 2 : 0, (b[s.key] / max) * 100)}%` : '0%' }} />
            ))}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between border-t-2 border-navy/10 pt-1 text-[11px] font-bold text-navy/60" aria-hidden>
        <span>{buckets[0]?.label}</span>
        {buckets.length > 2 && <span>{buckets[Math.floor((buckets.length - 1) / 2)]?.label}</span>}
        {buckets.length > 1 && <span>{buckets[buckets.length - 1]?.label}</span>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ Barras que filtran ------------------------------------------------------------------ */

interface RankItem { id: string; label: string; value: number; sub: string; pick?: boolean }
const MEDALS = ['bg-sand text-navy', 'bg-lagoon/60 text-navy', 'bg-bubble/70 text-navy']

/**
 * Un reparto de las ventas (por experiencia, proveedor, asesor u origen), de mayor a menor y con su parte del total. Si se le pasa
 * `onPick`, cada fila es un botón que filtra todo el resumen por ese valor (y lo quita al volver a tocarla).
 */
function RankList({ items, picked, onPick, what }: { items: RankItem[]; picked?: string; onPick?: (id: string) => void; what: string }) {
  const grown = useMounted()
  const sorted = [...items].sort((a, b) => b.value - a.value)
  const max = Math.max(1, ...sorted.map((i) => i.value))
  const total = sorted.reduce((n, i) => n + i.value, 0)
  if (!sorted.length) return <p className="py-6 text-center text-sm font-semibold text-slate-500">Sin ventas en este periodo.</p>
  return (
    <ul className="space-y-1.5">
      {sorted.map((i, idx) => {
        const on = !!picked && picked === i.id
        const share = total > 0 ? Math.round((i.value / total) * 100) : 0
        const body = (
          <>
            <span className="flex items-center gap-2.5">
              <span aria-hidden className={cx('grid size-7 shrink-0 place-items-center rounded-full font-brand text-sm', MEDALS[idx] ?? 'bg-navy/5 text-navy/60')}>{idx + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <b className="truncate font-extrabold text-navy">{i.label}</b>
                  <span className="shrink-0 font-brand tabular-nums text-navy">{money(i.value)}</span>
                </span>
                <span className="mt-1 block h-2.5 overflow-hidden rounded-full bg-navy/10" role="img" aria-label={`${i.label}: ${money(i.value)}, ${share} % del total`}>
                  <span className={cx('block h-full rounded-full transition-[width] duration-700 ease-out', on ? 'bg-crab' : idx === 0 ? 'bg-navy-soft' : 'bg-lagoon')} style={{ width: grown ? `${Math.max(i.value > 0 ? 3 : 0, (i.value / max) * 100)}%` : '0%' }} />
                </span>
                <span className="mt-0.5 flex justify-between gap-2 text-xs font-semibold text-slate-500"><span className="truncate">{i.sub}</span><span className="shrink-0 tabular-nums">{share} %</span></span>
              </span>
              {on && <X className="size-4 shrink-0 text-crab-strong" aria-hidden />}
            </span>
          </>
        )
        return (
          <li key={i.id}>
            {onPick && i.pick !== false ? (
              <button type="button" aria-pressed={on} title={on ? 'Quitar el filtro' : `Ver solo ${what} «${i.label}»`} onClick={() => onPick(i.id)} className={cx('block w-full rounded-2xl p-2 text-left transition active:scale-[0.99]', on ? 'bg-sand/45 ring-2 ring-navy' : 'hover:bg-cream')}>{body}</button>
            ) : (
              <div className="p-2">{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/* ------------------------------------------------------------------ Pantalla ------------------------------------------------------------------ */

const TONE = {
  danger: 'bg-crab text-white shadow-md',
  warning: 'bg-sand text-navy shadow-md',
  info: 'bg-lagoon/70 text-navy shadow-md',
} as const

export default function Dashboard() {
  const { period, go } = useAdmin()
  const [experience, setExperience] = useState('')
  const [provider, setProvider] = useState('')
  const [status, setStatus] = useState('')
  const providers = useProviders()
  const q = useQuery<Dash>('dashboard', { from: period.from, to: period.to, basis: period.basis, experience, provider, status }, { refreshMs: 30_000 })
  const d = q.data
  const filtered = !!(experience || provider || status)
  // «Reservas con proveedor sin valor neto»: no hay una pantalla para eso; el aviso despliega aquí mismo cuáles son.
  const [missing, setMissing] = useState(false)
  const toggle = (set: (v: string) => void, current: string) => (v: string) => set(current === v ? '' : v)

  const alerts = d
    ? ([
        { n: d.alerts.integration_errors, text: 'errores de integración sin revisar', to: 'auditoria', tone: 'danger' },
        { n: d.alerts.pending_verification, text: 'pagos por verificar', to: 'pagos', tone: 'warning' },
        { n: d.alerts.pending_changes, text: 'novedades por aprobar', to: 'novedades', tone: 'warning' },
        { n: d.alerts.attendance_pending_past, text: 'actividades pasadas sin asistencia', to: 'reservas', tone: 'warning' },
        { n: d.alerts.confirmed_without_provider, text: 'reservas futuras sin proveedor', to: 'reservas', tone: 'info' },
        { n: d.alerts.provider_without_rule, text: 'reservas con proveedor sin valor neto definido', to: 'sin-valor', tone: 'info' },
        { n: d.alerts.pending_payment_links, text: 'reservas con link de pago abierto', to: 'reservas', tone: 'info' },
      ] as const).filter((a) => a.n > 0)
    : []
  const net = d ? d.financial.received_in_range_cop - d.financial.refunds_in_range_cop : 0
  // De lo vendido en estas reservas, cuánto ya está cobrado (lo que falta es «Por cobrar» + lo que aún no han pagado).
  const collectedPct = d && d.commercial.net_sales_cop > 0 ? Math.min(100, Math.round((d.financial.collected_on_these_bookings_cop / d.commercial.net_sales_cop) * 100)) : 0

  return (
    <>
      <PageTitle title="Resumen" sub="Ventas, dinero y pendientes del periodo" actions={<RefreshButton onClick={q.reload} busy={q.refreshing} />} />

      {/* Filtros: la experiencia con un toque; proveedor y estado, en lista. Las barras de más abajo también filtran. */}
      <FilterBar className="mb-4">
        <div role="group" aria-label="Experiencia" className="flex flex-wrap gap-0.5 rounded-[1.4rem] bg-cream/80 p-1 ring-1 ring-navy/10">
          <button type="button" aria-pressed={!experience} className={segCls(!experience)} onClick={() => setExperience('')}>Todas</button>
          {Object.entries(EXPERIENCES).map(([k, l]) => <button key={k} type="button" aria-pressed={experience === k} className={segCls(experience === k)} onClick={() => toggle(setExperience, experience)(k)}>{l}</button>)}
        </div>
        {/* En el celular, dos columnas iguales a todo lo ancho; con rótulos cortos para que no se corten. */}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <Select className="min-w-0 truncate sm:w-44" aria-label="Proveedor" value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="">Proveedor</option>
            {providers.data?.rows.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <Select className="min-w-0 truncate sm:w-44" aria-label="Estado de la reserva" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Estado</option>
            {Object.entries(BOOKING_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </div>
        {filtered && (
          <Button small className="w-full sm:w-auto" onClick={() => { setExperience(''); setProvider(''); setStatus('') }}>
            <X className="size-4" aria-hidden /> Limpiar filtros
          </Button>
        )}
      </FilterBar>

      {q.loading && <Card pad={false}><Loading rows={6} /></Card>}
      {q.error && !d && <Card><ErrorState message={q.error.message} onRetry={q.reload} /></Card>}
      {q.error && d && <div className="mb-3"><Notice tone="warning">No se pudo actualizar: {q.error.message} Se muestran los últimos datos.</Notice></div>}

      {d && (
        <div className="space-y-5">
          {/* Lo más importante del periodo, de un vistazo */}
          <section aria-label="Cifras principales" className="waves waves-navy relative overflow-hidden rounded-[1.75rem] bg-navy-soft p-5 text-white shadow-card sm:p-7">
            <Mascot name="paracaidas" className="absolute right-3 top-3 w-24 opacity-90 sm:w-36" rotate={8} motion="sway" />
            <span className="ribbon ribbon-sun inline-flex items-center gap-1.5 !px-6 !py-1 text-sm"><TrendingUp className="size-4" aria-hidden /> {filtered ? 'Con los filtros puestos' : 'Todo el negocio'}</span>
            <p className="mt-3 text-xs font-extrabold uppercase tracking-wider text-cream/80">Valor de las reservas</p>
            <p className="font-brand text-4xl leading-tight tabular-nums drop-shadow-sm sm:text-6xl"><Count value={d.commercial.net_sales_cop} format={money} /></p>
            {/* Cada dato entero en su renglón: en el celular no se parte «brutas» de su cifra. */}
            <p className="mt-1 max-w-[calc(100%-5rem)] text-sm font-bold text-cream/85 sm:max-w-none">
              <span className="whitespace-nowrap">{num(d.commercial.confirmed)} confirmadas</span> · <span className="whitespace-nowrap">brutas {money(d.commercial.gross_sales_cop)}</span> · <span className="whitespace-nowrap">descuentos {money(d.commercial.discounts_cop)}</span>
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <a href="#/admin/pagos" title="Ver los pagos" className="group rounded-3xl bg-cream p-3.5 text-navy shadow-md transition duration-150 hover:-translate-y-0.5 active:translate-y-0.5">
                <p className="flex items-center gap-1.5 text-xs font-extrabold text-navy/75"><CircleDollarSign className="size-4 shrink-0 text-emerald-600" aria-hidden /> Dinero recibido <ArrowRight className="ml-auto size-4 transition group-hover:translate-x-0.5" aria-hidden /></p>
                <p className="mt-1 truncate font-brand text-2xl tabular-nums"><Count value={net} format={money} /></p>
                <p className="text-xs font-bold text-navy/65">pagos aprobados, menos reembolsos</p>
              </a>
              <a href="#/admin/reservas" title="Ver las reservas" className="group rounded-3xl bg-sand p-3.5 text-navy shadow-md transition duration-150 hover:-translate-y-0.5 active:translate-y-0.5">
                <p className="flex items-center gap-1.5 text-xs font-extrabold text-navy/75"><HandCoins className="size-4 shrink-0" aria-hidden /> Por cobrar <ArrowRight className="ml-auto size-4 transition group-hover:translate-x-0.5" aria-hidden /></p>
                <p className="mt-1 truncate font-brand text-2xl tabular-nums"><Count value={d.financial.balance_pending_cop} format={money} /></p>
                <p className="text-xs font-bold text-navy/65">clientes con anticipo pagado</p>
              </a>
              <div className="rounded-3xl bg-white/15 p-3.5 ring-2 ring-white/25">
                <p className="text-xs font-extrabold text-cream/85">Ya cobrado de estas reservas</p>
                <p className="mt-1 font-brand text-2xl tabular-nums"><Count value={collectedPct} format={(n) => `${n} %`} /></p>
                <Meter pct={collectedPct} />
                <p className="mt-1 text-xs font-bold text-cream/75">{money(d.financial.collected_on_these_bookings_cop)} de {money(d.commercial.net_sales_cop)}</p>
              </div>
            </div>
          </section>

          {alerts.length > 0 && (
            <section aria-label="Alertas">
              <h2 className="mb-2 flex items-center gap-2 px-1 font-brand text-lg text-navy"><AlertTriangle className="size-[18px] text-crab-strong" aria-hidden /> Requiere atención</h2>
              <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {alerts.map((a, i) => (
                  <li key={a.text} className={fillRow(i, alerts.length)}>
                    <button type="button" aria-expanded={a.to === 'sin-valor' ? missing : undefined} onClick={() => (a.to === 'sin-valor' ? setMissing((v) => !v) : go(a.to))} style={{ '--d': `${i * 0.05}s` } as CSSProperties} className={cx('rise-in group flex min-h-14 w-full items-center gap-3 rounded-3xl px-3 py-2 text-left text-sm font-extrabold transition duration-150 hover:-translate-y-0.5 active:translate-y-0.5', TONE[a.tone])}>
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/85 font-brand text-lg tabular-nums text-navy">{num(a.n)}</span>
                      <span className="min-w-0 flex-1 leading-snug">{a.text}</span>
                      <ArrowRight className={cx('size-4 shrink-0 transition', a.to === 'sin-valor' ? (missing ? 'rotate-90' : 'group-hover:rotate-90') : 'group-hover:translate-x-0.5')} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              {missing && d.alerts.provider_without_rule > 0 && <MissingValue onOpen={(id) => go('reservas', id)} />}
            </section>
          )}

          <section aria-labelledby="h-com">
            <h2 id="h-com" className="mb-2 px-1 font-brand text-lg text-navy">Reservas</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <Stat index={0} icon={Receipt} color="sea" label="Del periodo" value={<Count value={d.commercial.bookings_total} format={num} />} hint={`${num(d.commercial.bookings_new)} creadas en el rango`} href="#/admin/reservas" cta="Ver las reservas" />
              <Stat index={1} icon={CalendarCheck} color="palm" label="Confirmadas" value={<Count value={d.commercial.confirmed} format={num} />} hint={`${num(d.commercial.rescheduled)} reprogramadas`} />
              <Stat index={2} icon={Clock} color={d.commercial.pending ? 'sun' : 'white'} label="Pendientes" value={<Count value={d.commercial.pending} format={num} />} hint="sin pago confirmado" href="#/admin/seguimiento" cta="Ver las que están sin pagar" />
              <Stat index={3} icon={Ban} color="white" label="Canceladas" value={<Count value={d.commercial.cancelled} format={num} />} hint={`${num(d.commercial.abandoned)} vencidas sin pagar`} />
              <Stat index={4} icon={Users} color="bubble" label="Pasajeros" value={<Count value={d.commercial.passengers} format={num} />} />
              <Stat index={5} icon={Ticket} color="white" label="Ticket promedio" value={d.commercial.confirmed ? money(Math.round(d.commercial.net_sales_cop / d.commercial.confirmed)) : '—'} hint="por reserva confirmada" />
            </div>
          </section>

          <section aria-labelledby="h-fin">
            <h2 id="h-fin" className="mb-2 px-1 font-brand text-lg text-navy">Dinero y proveedores</h2>
            {/* Cinco cifras sin huecos: 2 + 2 + 1 a lo ancho en el celular, 3 + 2 en tableta y una sola fila en pantallas grandes. */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-6 xl:grid-cols-5 [&>div>*]:h-full">
              <div className="md:col-span-2 xl:col-span-1"><Stat index={0} icon={ShieldCheck} color={d.financial.unverified_n ? 'sun' : 'white'} label="Pagos por verificar" value={<Count value={d.financial.unverified_n} format={num} />} hint={money(d.financial.unverified_cop)} href="#/admin/pagos" cta="Ir a verificar pagos" /></div>
              <div className="md:col-span-2 xl:col-span-1"><Stat index={1} icon={Undo2} color="white" label="Reembolsos" value={money(d.financial.refunds_in_range_cop)} hint="registrados en el rango" /></div>
              <div className="md:col-span-2 xl:col-span-1"><Stat index={2} icon={Coins} color="white" label="Comisiones generadas" value={money(d.financial.commission_generated_cop)} /></div>
              <div className="md:col-span-3 xl:col-span-1"><Stat index={3} icon={FileCheck2} color="palm" label="Comisiones pagadas" value={money(d.financial.commission_paid_cop)} /></div>
              <div className="col-span-2 md:col-span-3 xl:col-span-1"><Stat index={4} icon={Wallet} color={d.financial.commission_pending_cop ? 'sea' : 'white'} label="Por liquidar" value={money(d.financial.commission_pending_cop)} hint={`${money(d.financial.commission_in_settlement_cop)} en liquidación`} href="#/admin/proveedores" cta="Ir a proveedores" /></div>
            </div>
            <p className="mt-2 px-1 text-xs font-semibold text-slate-600">Ventas ≠ recaudo: «Recibido» solo cuenta pagos aprobados, por la fecha del pago (un link de pago abierto no suma).</p>
          </section>

          <Panel title="Ventas y recaudo" icon={TrendingUp}>
            {d.series.length > 1 ? <DayChart key={`${period.from}|${period.to}`} series={d.series} /> : <Empty title="Elige un rango de más de un día para ver la tendencia." />}
          </Panel>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel title="Ventas por experiencia" action={<Hint>Toca una para filtrar</Hint>}>
              <RankList what="la experiencia" picked={experience} onPick={toggle(setExperience, experience)} items={d.by_experience.map((e) => ({ id: e.experience_id, label: expLabel(e.experience_id), value: e.sales_cop, sub: `${e.bookings} reservas · ${e.passengers} pasajeros`, pick: e.experience_id in EXPERIENCES }))} />
            </Panel>
            <Panel title="Ventas por proveedor" action={<Hint>Toca uno para filtrar</Hint>}>
              <RankList what="el proveedor" picked={provider} onPick={toggle(setProvider, provider)} items={d.by_provider.map((p) => ({ id: p.provider_id ?? '', label: p.provider_name, value: p.sales_cop, sub: `${p.bookings} reservas · comisión ${money(p.commission_cop)}`, pick: !!p.provider_id }))} />
            </Panel>
            <Panel title="Ventas por asesor">
              <RankList what="el asesor" items={d.by_advisor.map((a) => ({ id: a.advisor_id ?? 'web', label: a.advisor_name, value: a.sales_cop, sub: `${a.bookings} reservas` }))} />
            </Panel>
            <Panel title="Origen de las ventas">
              <RankList what="el origen" items={d.by_origin.map((o) => ({ id: o.origin, label: SOURCES[o.origin] ?? o.origin, value: o.sales_cop, sub: `${o.bookings} reservas` }))} />
            </Panel>
          </div>

          <Panel title="Próximas 48 horas" icon={Clock} pad={false} action={<a href="#/admin/operacion" className={LINK_BTN}>Ver operación <ArrowRight className="size-4" aria-hidden /></a>}>
            {d.alerts.upcoming.length === 0 ? (
              <Empty title="No hay actividades confirmadas en las próximas 48 horas." />
            ) : (
              <ul className="divide-y-2 divide-navy/5">
                {d.alerts.upcoming.map((u) => (
                  <li key={u.id}>
                    <button type="button" onClick={() => go('reservas', u.id)} className="group flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left transition-colors hover:bg-cream/60">
                      <span className="grid w-24 shrink-0 place-items-center rounded-2xl bg-sea-50 px-1 py-1.5 text-center text-navy ring-1 ring-sea/25">
                        <span className="block font-brand text-base leading-none first-letter:uppercase">{relativeDay(u.date)}</span>
                        <span className="mt-0.5 block text-[11px] font-extrabold leading-tight text-navy/70">{SLOT_TIME[u.experience_id]?.[u.slot_id]?.replace(/\s*\(.*\)$/, '') || shortDay(u.date)}</span>
                      </span>
                      <span className="min-w-0 flex-1 basis-40">
                        <b className="block break-words font-extrabold text-slate-900">{u.holder_name}</b>
                        <span className="block text-sm font-semibold text-deep">{EXPERIENCES[u.experience_id] ?? u.experience_id} · {u.pax} pax</span>
                        <span className="block text-xs font-semibold text-slate-500">{day(u.date)} · {u.provider_name ?? 'sin proveedor'}</span>
                      </span>
                      {/* En el celular el saldo y el estado van debajo del nombre, alineados con él (no debajo de la hora). */}
                      <span className="flex w-full flex-wrap items-center gap-2 pl-[6.75rem] sm:w-auto sm:pl-0">
                        {u.balance_due_cop > 0 && <span className="whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-1 text-xs font-extrabold tabular-nums text-amber-900 ring-1 ring-amber-300">Saldo {money(u.balance_due_cop)}</span>}
                        <StatusBadge dict={PAYMENT_STATUS} value={u.payment_status} />
                        <ArrowRight className="hidden size-4 shrink-0 text-navy/30 transition group-hover:translate-x-0.5 group-hover:text-navy sm:block" aria-hidden />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
    </>
  )
}

interface NoValueRow { id: string; date: string; holder_name: string; experience_id: string; plan_name: string | null; pax: number; provider_id: string | null; provider_name: string | null; booking_status: string }

/**
 * Las reservas que tienen proveedor pero quedaron sin valor a pagarle (el proveedor no tenía un valor vigente el día de la actividad).
 * Se arreglan una por una: se abre la reserva y se pone el valor a mano.
 */
function MissingValue({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useQuery<{ rows: NoValueRow[] }>('bookings', { commissionStatus: 'none', sales: 1, size: 50 })
  const rows = (q.data?.rows ?? []).filter((r) => r.provider_id && r.booking_status !== 'cancelled')
  return (
    <div className="mt-3 rounded-3xl bg-white p-3 shadow-card ring-2 ring-navy/10">
      <p className="px-1 text-sm font-bold text-navy">Estas reservas tienen proveedor pero no quedó calculado cuánto pagarle. <span className="font-semibold text-slate-600">Pasa cuando el valor del proveedor empezó a regir después del día de la actividad. Abre cada una y usa «Poner el valor a pagar».</span></p>
      {q.loading && <p className="px-1 py-3 text-sm font-semibold text-slate-500">Buscando…</p>}
      {q.error && <div className="mt-2"><Notice tone="danger">{q.error.message}</Notice></div>}
      {q.data && rows.length === 0 && <p className="px-1 py-3 text-sm font-semibold text-slate-500">No encontramos ninguna en este momento. Toca «Actualizar».</p>}
      <ul className="mt-2 divide-y-2 divide-navy/5">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)} className="group flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-2 py-2.5 text-left transition-colors hover:bg-cream/60">
              <span className="min-w-0 flex-1 basis-48">
                <b className="block break-words font-extrabold text-slate-900">{r.holder_name}</b>
                <span className="block text-sm font-semibold text-deep">{r.plan_name ?? EXPERIENCES[r.experience_id] ?? r.experience_id} · {r.pax} pax · {day(r.date)}</span>
              </span>
              <span className="rounded-full bg-lagoon/40 px-2.5 py-1 text-xs font-extrabold text-navy">{r.provider_name ?? 'Proveedor'}</span>
              <span className="inline-flex items-center gap-1 text-sm font-extrabold text-deep">Abrir <ArrowRight className="size-4 transition group-hover:translate-x-0.5" aria-hidden /></span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * La última tarjeta de una grilla de 1 / 2 / 3 columnas (celular / tableta / pantalla grande) ocupa lo que sobra de su fila: así no
 * queda un hueco al final cuando la cantidad no es múltiplo de las columnas.
 */
function fillRow(i: number, n: number): string | undefined {
  if (i !== n - 1) return undefined
  return cx(n % 2 === 1 && 'sm:col-span-2', n % 3 === 1 ? 'xl:col-span-3' : n % 3 === 2 ? 'xl:col-span-2' : 'xl:col-span-1')
}

const Hint = ({ children }: { children: string }) => <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-navy/70 ring-1 ring-navy/15">{children}</span>

/** Barra que se llena al aparecer (cuánto de lo vendido ya está cobrado). */
function Meter({ pct }: { pct: number }) {
  const grown = useMounted()
  return (
    <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-white/25" role="img" aria-label={`${pct} % cobrado`}>
      <div className="h-full rounded-full bg-palm transition-[width] duration-1000 ease-out" style={{ width: grown ? `${pct}%` : '0%' }} />
    </div>
  )
}
