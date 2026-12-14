import { ChevronRight, Filter, LogOut, Megaphone } from 'lucide-react'
import { useQuery, useRefreshOn } from '../../hooks'
import { useMounted } from '../../home/motion'
import { num } from '../../format'
import { Empty, ErrorState, Loading, Notice } from '../../ui'
import { FLOW, FUNNEL_PROVISIONAL, OUTSIDE, STAGE_COLOR, STAGE_DESC, STAGE_LABEL, type Stage } from '../../../lib/funnel'
import { periodParams, type Period } from './period'
import { originName, StageBadge } from './Leads'
import { dec, plural, ratio, type AdsLeads } from './types'
import { Panel, TFOOT, THEAD, TROW } from './kit'

const ALL: Stage[] = [...FLOW, ...OUTSIDE]

/** Funnel del periodo: los clientes que llegaron por etapa (fríos → en proceso → calientes → cierre), lo que queda fuera del flujo y el desglose por origen. */
export default function Funnel({ period, signal }: { period: Period; signal: number }) {
  const q = useQuery<AdsLeads>('ads-leads', periodParams(period), { refreshMs: 300_000 })
  useRefreshOn(signal, q.reload)
  const d = q.data
  const on = useMounted()
  if (q.loading) return <Panel pad={false}><Loading rows={4} /></Panel>
  if (q.error && !d) return <Panel><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>
  if (!d?.by_stage) return null
  if (d.total === 0) return <Panel><Empty title="No llegaron clientes en este periodo" hint="Prueba con un periodo más largo." /></Panel>

  const count = (s: Stage): number => d.by_stage.find((x) => x.stage === s)?.leads ?? 0
  const pct = (n: number): string => `${dec(ratio(n * 100, d.total) ?? 0, 0)} %`
  const origins = [...new Set(d.by_origin_stage.map((x) => x.origin))].sort((a, b) => (d.by_origin.find((o) => o.origin === b)?.leads ?? 0) - (d.by_origin.find((o) => o.origin === a)?.leads ?? 0) || a.localeCompare(b))
  const cell = (o: string, s: Stage): number => d.by_origin_stage.find((x) => x.origin === o && x.stage === s)?.leads ?? 0
  const unread = Math.max(d.total - d.stage_known, 0)
  const box = (s: Stage, i: number, flow: boolean) => (
    <li key={s} className="group relative rounded-3xl bg-white p-3.5 ring-2 ring-navy/10 transition duration-150 hover:-translate-y-0.5 hover:shadow-md hover:ring-navy/25">
      <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-navy/75">
        <span aria-hidden className="size-3 rounded-full ring-2 ring-navy/20" style={{ backgroundColor: STAGE_COLOR[s] }} />{STAGE_LABEL[s]}
      </p>
      <p className="mt-1 font-brand text-3xl leading-tight tabular-nums text-navy">{num(count(s))}</p>
      <p className="text-xs font-bold text-slate-600">{pct(count(s))} de los clientes</p>
      <div aria-hidden className="mt-2 h-2 overflow-hidden rounded-full bg-navy/10">
        <div className="h-full rounded-full transition-[width] duration-1000 ease-out" style={{ width: `${on ? Math.min(100, Math.max(count(s) > 0 ? 3 : 0, ratio(count(s) * 100, d.total) ?? 0)) : 0}%`, backgroundColor: STAGE_COLOR[s], transitionDelay: `${i * 90}ms` }} />
      </div>
      <p className="mt-2 text-xs text-slate-600">{STAGE_DESC[s]}</p>
      {flow && i < FLOW.length - 1 && <ChevronRight aria-hidden className="absolute -right-3.5 top-1/2 z-10 hidden size-6 -translate-y-1/2 rounded-full bg-sand p-0.5 text-navy ring-2 ring-navy/20 lg:block" />}
    </li>
  )
  return (
    <section aria-label="Funnel del periodo" className="space-y-3">
      {FUNNEL_PROVISIONAL && (
        <Notice tone="info">
          <b>Mapeo provisional.</b> La etapa sale de las etiquetas de la conversación en Superchat (con varias, gana la más avanzada) y se ajusta cuando se defina el funnel de etiquetas de Parasail Cartagena.
          «Cierre» no es una etiqueta: es tener una venta, así que cuadra con las ventas.
        </Notice>
      )}
      {unread > 0 && <Notice tone="info">A {plural(unread, 'cliente', 'clientes')} todavía no se les lee la etapa: cuentan como «otros» hasta la siguiente sincronización.</Notice>}
      <Panel title="El flujo" icon={Filter}>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Etapas del flujo">{FLOW.map((s, i) => box(s, i, true))}</ol>
        <p className="mt-3 text-sm text-slate-700">
          <b className="tabular-nums">{plural(d.closed.sales, 'venta', 'ventas')}</b> en el periodo (las mismas del Resumen):{' '}
          {plural(d.closed.from_period_leads, 'de un cliente que escribió en este periodo', 'de clientes que escribieron en este periodo')} ·{' '}
          {plural(d.closed.from_earlier_leads, 'de un cliente anterior', 'de clientes anteriores')} ·{' '}
          {plural(d.closed.without_lead, 'sin cliente en Superchat (web o llamada)', 'sin cliente en Superchat (web o llamada)')}.
        </p>
      </Panel>
      <Panel title="Fuera del flujo" icon={LogOut}>
        <ul className="grid gap-3 sm:grid-cols-3" aria-label="Fuera del flujo">{OUTSIDE.map((s, i) => box(s, i, false))}</ul>
      </Panel>
      <Panel title="Por origen" icon={Megaphone} pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <caption className="sr-only">Clientes por origen y etapa del funnel</caption>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className="px-3 py-2 text-left">Origen</th>
                {ALL.map((s) => <th key={s} scope="col" className="px-3 py-2 text-right">{STAGE_LABEL[s]}</th>)}
                <th scope="col" className="px-3 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {origins.map((o) => (
                <tr key={o} className={TROW}>
                  <th scope="row" className="px-3 py-2 text-left font-bold text-ink">{originName(o)}</th>
                  {ALL.map((s) => <td key={s} className="px-3 py-2 text-right tabular-nums">{cell(o, s) > 0 ? num(cell(o, s)) : <span className="text-slate-400">—</span>}</td>)}
                  <td className="px-3 py-2 text-right font-bold tabular-nums">{num(d.by_origin.find((x) => x.origin === o)?.leads ?? 0)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={TFOOT}>
                <th scope="row" className="px-3 py-2 text-left">Total</th>
                {ALL.map((s) => <td key={s} className="px-3 py-2 text-right tabular-nums">{num(count(s))}</td>)}
                <td className="px-3 py-2 text-right tabular-nums">{num(d.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
      <p className="text-xs text-slate-500"><StageBadge stage="cierre" /> ya compró (una venta del mismo celular, creada después de que escribió); lo demás sale de las etiquetas de Superchat.</p>
    </section>
  )
}
