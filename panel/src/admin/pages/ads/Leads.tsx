import { BadgeCheck, Megaphone, MessageCircle, MessageCircleQuestion } from 'lucide-react'
import { useQuery, useRefreshOn } from '../../hooks'
import { num, shortDay, stamp } from '../../format'
import { Empty, ErrorState, LineChart, Loading, BarList, Notice } from '../../ui'
import { STAGE_COLOR, STAGE_LABEL } from '../../../lib/funnel'
import { periodParams, type Period } from './period'
import { dec, plural, ratio, type AdsLeads } from './types'
import { Panel, Stat, THEAD, TROW } from './kit'

/** Nombre de un origen: el código del anuncio, «Web» u «Otro» (sin anuncio identificado). */
export const originName = (o: string): string => (o === 'Otro' ? 'Otro (sin anuncio)' : o)

/** Una etapa con su color (punto + texto: el color nunca es lo único que la distingue). */
export function StageBadge({ stage }: { stage: keyof typeof STAGE_LABEL }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-bold text-slate-700">
      <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: STAGE_COLOR[stage] }} />
      {STAGE_LABEL[stage]}
    </span>
  )
}

/** Leads del periodo: qué clientes entran, de dónde (anuncio) y en qué etapa están. Sin nombres, mensajes ni etiquetas. */
export default function Leads({ period, signal }: { period: Period; signal: number }) {
  const q = useQuery<AdsLeads>('ads-leads', periodParams(period), { refreshMs: 300_000 })
  useRefreshOn(signal, q.reload)
  const d = q.data
  if (q.loading) return <Panel pad={false}><Loading rows={4} /></Panel>
  if (q.error && !d) return <Panel><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>
  if (!d?.by_stage) return null
  if (d.total === 0) return <Panel><Empty title="No llegaron clientes en este periodo" hint="Prueba con un periodo más largo." /></Panel>

  const stage = (s: string): number => d.by_stage.find((x) => x.stage === s)?.leads ?? 0
  const pctOf = (n: number): string => `${dec(ratio(n * 100, d.total) ?? 0, 0)} %`
  const unread = Math.max(d.total - d.stage_known, 0)
  return (
    <section aria-label="Leads del periodo" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat index={0} color="sea" icon={MessageCircle} label="Clientes que escribieron" value={num(d.total)} hint="Por la línea de WhatsApp de Parasail Cartagena" />
        <Stat index={1} color="sun" icon={Megaphone} label="De anuncios" value={num(d.with_code)} hint={`${pctOf(d.with_code)} traen el código de su anuncio`} />
        <Stat index={2} icon={MessageCircleQuestion} label="Sin código de anuncio" value={num(d.total - d.with_code)} hint="Web, orgánicos o sin identificar" />
        <Stat index={3} color="palm" icon={BadgeCheck} label="Ya compraron" value={num(stage('cierre'))} hint={`${pctOf(stage('cierre'))} de los clientes del periodo`} />
      </div>
      {unread > 0 && <Notice tone="info">A {plural(unread, 'cliente', 'clientes')} todavía no se les lee la etapa en Superchat: cuentan como «otros» hasta la siguiente sincronización.</Notice>}
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Clientes por día">
          {d.by_day.length >= 2 ? (
            <LineChart
              points={d.by_day.map((x) => shortDay(x.day))}
              series={[{ name: 'Clientes', color: '#015ca2', values: d.by_day.map((x) => x.leads) }, { name: 'Con anuncio', color: '#f7c304', values: d.by_day.map((x) => x.with_code) }]}
              format={(n) => num(Math.round(n))}
            />
          ) : (
            <p className="py-6 text-center text-sm font-medium text-slate-600">La gráfica aparece cuando el periodo tiene clientes en dos días o más.</p>
          )}
        </Panel>
        <Panel title="Por etapa">
          <ul className="space-y-2" aria-label="Clientes por etapa">
            {d.by_stage.map((s) => (
              <li key={s.stage} className="text-sm">
                <div className="flex items-baseline justify-between gap-2"><StageBadge stage={s.stage} /><span className="tabular-nums text-slate-700"><b className="text-ink">{num(s.leads)}</b> · {pctOf(s.leads)}</span></div>
                <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-navy/10"><div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.round(ratio(s.leads * 100, d.total) ?? 0))}%`, backgroundColor: STAGE_COLOR[s.stage] }} /></div>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Por origen">
          <div role="group" aria-label="Clientes por origen">
            <BarList items={d.by_origin.map((o) => ({ label: originName(o.origin), value: o.leads, sub: `${pctOf(o.leads)} de los clientes` }))} format={(n) => num(n)} />
          </div>
        </Panel>
        <Panel title="Los más recientes" pad={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] text-sm">
              <caption className="sr-only">Los clientes más recientes del periodo</caption>
              <thead className={THEAD}>
                <tr>
                  <th scope="col" className="px-3 py-2 text-left">Escribió</th>
                  <th scope="col" className="px-3 py-2 text-left">Origen</th>
                  <th scope="col" className="px-3 py-2 text-left">Etapa</th>
                  <th scope="col" className="px-3 py-2 text-right">Celular</th>
                </tr>
              </thead>
              <tbody>
                {d.recent.map((r, i) => (
                  <tr key={`${r.arrived_at}-${i}`} className={TROW}>
                    <td className="whitespace-nowrap px-3 py-2">{stamp(r.arrived_at)}</td>
                    <td className="px-3 py-2">{originName(r.origin)}</td>
                    <td className="px-3 py-2"><StageBadge stage={r.stage} /></td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{r.phone_tail ? `…${r.phone_tail}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </section>
  )
}
