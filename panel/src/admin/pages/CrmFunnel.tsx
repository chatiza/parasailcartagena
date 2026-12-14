import { ChevronRight, FileText, Megaphone, PhoneCall, ThumbsDown, Trophy, Users } from 'lucide-react'
import { useAdmin } from '../context'
import { money, num } from '../format'
import { useQuery } from '../hooks'
import { LOST_REASON } from '../labels'
import { Panel } from './ads/kit'
import { DataTable, Empty, ErrorState, Kpi, Loading, PageTitle, cx, type Col } from '../ui'

/**
 * Resumen → Embudo (solo administrador): del potencial a la venta en el periodo elegido arriba. El embudo de los potenciales que llegaron,
 * por qué se pierden, el desempeño de cada asesor (ventas, cotizaciones y su % de cierre, potenciales ganados y su tiempo de respuesta a
 * los «Sin pagar» de la web), las cotizaciones del periodo y lo que trae la venta cruzada automática. Todo sale de crm_funnel (la base).
 */

interface Advisor {
  advisor_id: string; name: string; sales: number; sales_cop: number; quotes: number; quotes_sent: number; quotes_sold: number
  quoted_cop: number; quotes_sold_cop: number; prospects_won: number; leads_contacted: number; response_minutes: number | null
  /** Potenciales abiertos HOY a su cargo y cuántos tienen el seguimiento atrasado (no dependen del periodo). */
  open_owned?: number; overdue?: number
}
export interface FunnelData {
  from: string; to: string
  prospects: { created: number; contacted: number; quoted: number; won: number; lost: number; open: number; days_to_win: number | null; lost_reasons: Record<string, number> }
  quotes: { created: number; sent: number; viewed: number; sold: number; cancelled: number; expired: number; open: number; value_cop: number; sold_cop: number }
  by_advisor: Advisor[]
  web_sales: { sales: number; sales_cop: number }
  leads: { created: number; contacted: number; paid: number; response_minutes: number | null }
  cross_sell: { campaigns: number; sent: number; delivered: number; replied: number; sales: number; sales_cop: number }
  /** Hoy: potenciales abiertos que nadie ha tomado y seguimientos atrasados de todo el equipo. */
  pending?: { unowned: number; overdue: number }
}

/** «35 %» (sin decimales); «—» si no hay base. */
export const pctOf = (part: number, whole: number): string => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : '—')

/** Minutos → «12 min», «2 h 5 min», «3 d 4 h». */
export function duration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—'
  const m = Math.max(0, Math.round(minutes))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`
}

const STAGES = [
  { key: 'created', label: 'Llegaron', hint: 'Potenciales nuevos (Superchat)' },
  { key: 'contacted', label: 'Contactados', hint: 'Seguimiento, plantilla, cotización o compra' },
  { key: 'quoted', label: 'Cotizados', hint: 'Con una cotización' },
  { key: 'won', label: 'Vendidos', hint: 'Compraron' },
] as const

function Stages({ p }: { p: FunnelData['prospects'] }) {
  const base = p.created
  return (
    <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Embudo de potenciales">
      {STAGES.map((s, i) => {
        const n = p[s.key]
        const prev = i === 0 ? n : p[STAGES[i - 1]!.key]
        return (
          <li key={s.key} className="relative rounded-2xl bg-sea-50 p-3 ring-1 ring-sea/30">
            <p className="text-xs font-extrabold text-navy/75">{s.label}</p>
            <p className="font-brand text-3xl leading-tight text-navy">{num(n)}</p>
            <p className="text-xs text-slate-600">{i === 0 ? s.hint : `${pctOf(n, base)} de los que llegaron · ${pctOf(n, prev)} del paso anterior`}</p>
            <div aria-hidden className="mt-2 h-2 overflow-hidden rounded-full bg-navy/10"><div className="h-full rounded-full bg-deep" style={{ width: base ? `${Math.round((n / base) * 100)}%` : '0%' }} /></div>
            {i < STAGES.length - 1 && <ChevronRight aria-hidden className="absolute -right-3.5 top-1/2 z-10 hidden size-6 -translate-y-1/2 rounded-full bg-sand p-0.5 text-navy ring-2 ring-navy/20 lg:block" />}
          </li>
        )
      })}
    </ol>
  )
}

function LostReasons({ reasons, total }: { reasons: Record<string, number>; total: number }) {
  const rows = Object.entries(reasons).sort((a, b) => b[1] - a[1])
  if (!rows.length) return <p className="text-sm text-slate-600">Ningún potencial se perdió en este periodo.</p>
  const max = Math.max(...rows.map(([, n]) => n))
  return (
    <ul className="space-y-2" aria-label="Motivos de pérdida">
      {rows.map(([k, n]) => (
        <li key={k}>
          <div className="flex items-center justify-between gap-2 text-sm"><span className="font-semibold text-ink">{LOST_REASON[k] ?? k}</span><span className="tabular-nums text-slate-600">{num(n)} · {pctOf(n, total)}</span></div>
          <div aria-hidden className="mt-1 h-2 overflow-hidden rounded-full bg-navy/10"><div className={cx('h-full rounded-full', k === 'sin_motivo' ? 'bg-slate-400' : 'bg-crab')} style={{ width: `${Math.round((n / max) * 100)}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}

export default function CrmFunnel() {
  const { period } = useAdmin()
  const res = useQuery<FunnelData>('crm-funnel', { from: period.from, to: period.to }, { refreshMs: 300_000 })
  const d = res.data
  const cols: Col<Advisor>[] = [
    { key: 'name', header: 'Asesor', mobile: 'title', render: (a) => <b className="font-extrabold text-navy">{a.name}</b> },
    { key: 'sales', header: 'Ventas', align: 'right', mobile: 'subtitle', render: (a) => <span className="tabular-nums">{num(a.sales)} · {money(a.sales_cop)}</span> },
    { key: 'quotes', header: 'Cotizaciones', align: 'right', render: (a) => <span className="tabular-nums">{num(a.quotes)} · {num(a.quotes_sold)} {a.quotes_sold === 1 ? 'vendida' : 'vendidas'}</span> },
    { key: 'close', header: '% cierre', align: 'right', render: (a) => <b className="tabular-nums">{pctOf(a.quotes_sold, a.quotes)}</b> },
    { key: 'qcop', header: 'Cotizado → vendido', align: 'right', wrap: true, render: (a) => <span className="tabular-nums">{money(a.quoted_cop)} → {money(a.quotes_sold_cop)}</span> },
    { key: 'won', header: 'Ganados', align: 'right', render: (a) => <span className="tabular-nums" title="Potenciales ganados con su venta">{num(a.prospects_won)}</span> },
    { key: 'resp', header: 'Respuesta web', align: 'right', render: (a) => (a.leads_contacted ? <span className="tabular-nums">{duration(a.response_minutes)} <span className="text-xs text-slate-500">({num(a.leads_contacted)})</span></span> : '—') },
    {
      key: 'owned', header: 'A cargo hoy', align: 'right', render: (a) => (a.open_owned ? (
        <span className="tabular-nums">{num(a.open_owned)}{a.overdue ? <b className="ml-1 text-crab-strong">· {num(a.overdue)} {a.overdue === 1 ? 'atrasado' : 'atrasados'}</b> : null}</span>
      ) : '—'),
    },
  ]
  const nothing = d && d.prospects.created === 0 && d.quotes.created === 0 && d.by_advisor.length === 0 && d.leads.created === 0 && d.cross_sell.sent === 0
  return (
    <>
      <PageTitle title="Embudo y asesores" sub="Del potencial a la venta en el periodo elegido arriba: quién vende, cuánto cierra y por qué se pierden." />
      {res.loading && !d && <Loading rows={6} />}
      {res.error && !d && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {nothing && <Empty title="No hubo movimiento en este periodo" hint="Prueba con un periodo más largo." />}
      {d && !nothing && (
        <div className="space-y-4">
          <Panel title="Embudo de potenciales" icon={Trophy}>
            <div className="space-y-3">
              <Stages p={d.prospects} />
              <p className="text-sm text-slate-700">
                <b>{num(d.prospects.open)}</b> siguen abiertos · <b>{num(d.prospects.lost)}</b> se perdieron
                {d.prospects.days_to_win !== null && <> · un potencial tarda <b>{duration(d.prospects.days_to_win * 1440)}</b> en venderse (mediana)</>}
              </p>
              <p className="text-xs text-slate-500">Cuenta los potenciales que llegaron en el periodo y cómo van hoy.</p>
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Por qué se pierden" icon={ThumbsDown}>
              <LostReasons reasons={d.prospects.lost_reasons} total={d.prospects.lost} />
              <p className="mt-2 text-xs text-slate-500">El asesor elige el motivo al marcar «Perdido» en Potenciales.</p>
            </Panel>
            <Panel title="Cotizaciones del periodo" icon={FileText}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Kpi label="Creadas" value={num(d.quotes.created)} hint={money(d.quotes.value_cop)} />
                <Kpi label="Enviadas" value={num(d.quotes.sent)} hint={pctOf(d.quotes.sent, d.quotes.created)} />
                <Kpi label="El cliente la abrió" value={num(d.quotes.viewed)} hint={pctOf(d.quotes.viewed, d.quotes.sent)} />
                <Kpi label="Vendidas" value={num(d.quotes.sold)} hint={`${pctOf(d.quotes.sold, d.quotes.created)} · ${money(d.quotes.sold_cop)}`} tone="success" />
                <Kpi label="Vencidas sin pagar" value={num(d.quotes.expired)} tone={d.quotes.expired ? 'warning' : undefined} />
                <Kpi label="Anuladas" value={num(d.quotes.cancelled)} />
              </div>
            </Panel>
          </div>

          <Panel title="Por asesor" icon={Users} pad={false}>
            {d.by_advisor.length ? <DataTable cols={cols} rows={d.by_advisor.map((a) => ({ ...a, id: a.advisor_id }))} /> : <p className="p-4 text-sm text-slate-600">Ningún asesor vendió ni cotizó en este periodo.</p>}
            <p className="border-t-2 border-navy/10 px-4 py-2.5 text-xs text-slate-600">
              Ventas: la misma regla del Resumen (reservas confirmadas, por fecha de venta). «% cierre»: cotizaciones vendidas de las que creó. «Ganados»: potenciales que compraron con su venta.
              {d.web_sales.sales > 0 && <> Además, la web vendió sola <b>{num(d.web_sales.sales)}</b> ({money(d.web_sales.sales_cop)}).</>}
              {' '}«Respuesta web»: cuánto tardó en contactar a quien dejó sus datos en la web sin pagar (mediana; entre paréntesis, a cuántos).
              {' '}«A cargo hoy»: potenciales abiertos que atiende y cuántos tienen el seguimiento atrasado.
            </p>
            {d.pending && (d.pending.unowned > 0 || d.pending.overdue > 0) && (
              <p className="border-t-2 border-navy/10 px-4 py-2.5 text-sm text-ink">
                Hoy: <b>{num(d.pending.unowned)}</b> {d.pending.unowned === 1 ? 'potencial abierto que nadie ha tomado' : 'potenciales abiertos que nadie ha tomado'} · <b>{num(d.pending.overdue)}</b> {d.pending.overdue === 1 ? 'seguimiento atrasado' : 'seguimientos atrasados'}.{' '}
                <a href="#/admin/hoy" className="font-extrabold text-deep underline">Ver «Hoy»</a>
              </p>
            )}
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="«Sin pagar» de la web" icon={PhoneCall}>
              <div className="grid grid-cols-2 gap-2">
                <Kpi label="Dejaron sus datos" value={num(d.leads.created)} />
                <Kpi label="Contactados" value={num(d.leads.contacted)} hint={pctOf(d.leads.contacted, d.leads.created)} />
                <Kpi label="Pagaron" value={num(d.leads.paid)} hint={pctOf(d.leads.paid, d.leads.created)} tone="success" />
                <Kpi label="Tiempo de respuesta" value={duration(d.leads.response_minutes)} hint="Mediana del equipo" />
              </div>
            </Panel>
            <Panel title="Venta cruzada automática" icon={Megaphone} action={<a href="#/admin/campanas/automatica" className="text-sm font-extrabold text-deep underline">Configurar</a>}>
              {d.cross_sell.campaigns === 0 ? (
                <p className="text-sm text-slate-600">No salió en este periodo. Se enciende en Campañas → Automática.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Kpi label="Mensajes enviados" value={num(d.cross_sell.sent)} hint={`${num(d.cross_sell.campaigns)} días`} />
                  <Kpi label="Respondieron" value={num(d.cross_sell.replied)} hint={pctOf(d.cross_sell.replied, d.cross_sell.delivered || d.cross_sell.sent)} />
                  <Kpi label="Ventas después del envío" value={num(d.cross_sell.sales)} hint="Mismo celular, hasta 30 días" tone="success" />
                  <Kpi label="Valor vendido" value={money(d.cross_sell.sales_cop)} tone="success" />
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}
    </>
  )
}
