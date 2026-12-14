import { Compass, FileText } from 'lucide-react'
import { CHANNEL_LABEL, CHANNEL_SHORT } from '../../../lib/channel'
import { useQuery, useRefreshOn } from '../../hooks'
import { money, num } from '../../format'
import { Empty, ErrorState, Loading, Notice } from '../../ui'
import { periodParams, type Period } from './period'
import { dec, plural, ratio } from './types'
import { Panel, TFOOT, THEAD, TROW } from './kit'

export interface AdsChannels {
  from: string
  to: string
  total: { sales: number; revenue_cop: number }
  by_channel: { channel: string; sales: number; revenue_cop: number }[]
  by_landing: { landing: string; sales: number; revenue_cop: number }[]
  truncated?: boolean
}

const SIN_RASTREO = 'sin_rastreo'
export const channelTitle = (c: string): string =>
  c === SIN_RASTREO ? 'Sin rastreo (venta anterior al rastreo de canales)' : ((CHANNEL_LABEL as Record<string, string>)[c] ?? c)
const short = (c: string): string => (c === SIN_RASTREO ? '—' : (CHANNEL_SHORT[c] ?? c))

/** «Canales web»: las ventas de la web del periodo según el canal por el que llegó el cliente y la página por la que entró. */
export default function Canales({ period, signal }: { period: Period; signal: number }) {
  const q = useQuery<AdsChannels>('ads-channels', periodParams(period), { refreshMs: 300_000 })
  useRefreshOn(signal, q.reload)
  const d = q.data
  if (q.loading) return <Panel pad={false}><Loading rows={5} /></Panel>
  if (q.error && !d) return <Panel><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>
  if (!d?.by_channel) return null
  if (d.total.sales === 0) return <Panel><Empty title="No hubo ventas en la web en este periodo" hint="Prueba con un periodo más largo." /></Panel>

  const untracked = d.by_channel.find((c) => c.channel === SIN_RASTREO)?.sales ?? 0
  const share = (n: number): string => `${dec(ratio(n * 100, d.total.revenue_cop) ?? 0, 0)} %`
  return (
    <section aria-label="Ventas web por canal" className="space-y-3">
      {untracked > 0 && (
        <Notice tone="info">
          {plural(untracked, 'venta es', 'ventas son')} de antes de rastrear el canal y no traía UTM ni clic de anuncio: sale como «Sin rastreo».
        </Notice>
      )}
      {d.truncated && <Notice tone="warning">El periodo tiene demasiadas ventas: se muestran las 20.000 más recientes. Elige un periodo más corto.</Notice>}
      <Panel title="Ventas web por canal" icon={Compass} pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <caption className="sr-only">Ventas de la web del periodo por canal de llegada</caption>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className="px-3 py-2 text-left">Canal</th>
                <th scope="col" className="px-3 py-2 text-right">Ventas</th>
                <th scope="col" className="px-3 py-2 text-right">Valor</th>
                <th scope="col" className="px-3 py-2 text-right">% del valor</th>
                <th scope="col" className="px-3 py-2 text-right">Ticket promedio</th>
              </tr>
            </thead>
            <tbody>
              {d.by_channel.map((c) => (
                <tr key={c.channel} className={TROW}>
                  <th scope="row" className="px-3 py-2 text-left font-semibold">
                    <span className="mr-2 inline-flex min-w-12 justify-center rounded-full bg-sky-50 px-2 py-0.5 text-xs font-bold text-deep ring-1 ring-inset ring-sea/40">{short(c.channel)}</span>
                    {channelTitle(c.channel)}
                  </th>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(c.sales)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(c.revenue_cop)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{share(c.revenue_cop)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(Math.round(c.revenue_cop / c.sales))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className={TFOOT}>
              <tr>
                <th scope="row" className="px-3 py-2 text-left">Total web</th>
                <td className="px-3 py-2 text-right tabular-nums">{num(d.total.sales)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(d.total.revenue_cop)}</td>
                <td className="px-3 py-2 text-right tabular-nums">100 %</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(Math.round(d.total.revenue_cop / d.total.sales))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
      {d.by_landing.length > 0 && (
        <Panel title="Página de entrada" icon={FileText} pad={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-sm">
              <caption className="sr-only">Ventas de la web por la página por la que entró el cliente</caption>
              <thead className={THEAD}>
                <tr>
                  <th scope="col" className="px-3 py-2 text-left">Página</th>
                  <th scope="col" className="px-3 py-2 text-right">Ventas</th>
                  <th scope="col" className="px-3 py-2 text-right">Valor</th>
                </tr>
              </thead>
              <tbody>
                {d.by_landing.map((l) => (
                  <tr key={l.landing} className={TROW}>
                    <th scope="row" className="px-3 py-2 text-left font-mono text-xs font-semibold">{l.landing === '/' ? '/ (inicio)' : l.landing}</th>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(l.sales)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(l.revenue_cop)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <p className="text-xs text-slate-600">
        Solo ventas de la web confirmadas, reprogramadas o realizadas, por la fecha en que se hicieron. Las ventas por WhatsApp y llamada siguen en «Ventas» y «Atribución».
      </p>
    </section>
  )
}
