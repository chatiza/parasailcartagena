import { Megaphone, Receipt, Ticket, Users } from 'lucide-react'
import { useQuery, useRefreshOn } from '../../hooks'
import { money, num, shortDay } from '../../format'
import { BarList, Empty, ErrorState, LineChart, Loading } from '../../ui'
import { periodParams, type Period } from './period'
import { dec, EXPERIENCES, experienceName, ORIGIN_NAME, plural, ratio, type AdsSummary } from './types'
import { Panel, Stat, THEAD, TROW } from './kit'

/** Informe del periodo: ventas por origen, por experiencia, por personas y por día, y la matriz de venta cruzada. No lleva datos personales. */
export default function Informe({ period, signal }: { period: Period; signal: number }) {
  const q = useQuery<AdsSummary>('ads-summary', periodParams(period), { refreshMs: 300_000 })
  useRefreshOn(signal, q.reload)
  const s = q.data
  if (q.loading) return <Panel pad={false}><Loading rows={4} /></Panel>
  if (q.error && !s) return <Panel><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>
  if (!s) return null
  if (s.sales.count === 0) return <Panel><Empty title="No hay ventas en este periodo" hint="Prueba con un periodo más largo." /></Panel>

  const people = s.sales.adults + s.sales.children + s.sales.infants
  const origins = s.by_origin.filter((o) => o.sales > 0)
  const hasOther = s.cross.some((c) => !(EXPERIENCES as readonly string[]).includes(c.bought))
  const bought: string[] = hasOther ? [...EXPERIENCES, 'otro'] : [...EXPERIENCES]
  // «Otros planes» junta todo lo que no es una de las tres experiencias (productos propios de venta manual).
  const known = (e: string): string => ((EXPERIENCES as readonly string[]).includes(e) ? e : 'otro')
  const byExp = new Map<string, { sales: number; revenue: number; people: number }>()
  for (const x of s.by_experience) {
    const k = known(x.experience)
    const cur = byExp.get(k) ?? { sales: 0, revenue: 0, people: 0 }
    byExp.set(k, { sales: cur.sales + x.sales, revenue: cur.revenue + x.revenue_cop, people: cur.people + x.people })
  }
  const cell = (entry: string, b: string) => s.cross.filter((c) => c.entry === entry && known(c.bought) === b).reduce((a, c) => ({ sales: a.sales + c.sales, revenue: a.revenue + c.revenue_cop }), { sales: 0, revenue: 0 })
  const days = s.by_day
  return (
    <section aria-label="Informe del periodo" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat index={0} color="sea" icon={Receipt} label="Ventas" value={num(s.sales.count)} hint={money(s.sales.revenue_cop)} />
        <Stat index={1} color="sun" icon={Megaphone} label="De anuncios" value={num(s.from_ads.count)} hint={money(s.from_ads.revenue_cop)} />
        <Stat index={2} color="bubble" icon={Users} label="Personas" value={num(people)} hint={`${plural(s.sales.adults, 'adulto', 'adultos')} · ${plural(s.sales.children, 'niño', 'niños')} · ${plural(s.sales.infants, 'infante', 'infantes')}`} />
        <Stat index={3} color="palm" icon={Ticket} label="Ticket promedio" value={money(Math.round(s.sales.revenue_cop / s.sales.count))} hint="Por reserva vendida" />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Ventas por origen">
          <BarList items={origins.map((o) => ({ label: ORIGIN_NAME[o.origin], value: o.revenue_cop, sub: plural(o.sales, 'venta', 'ventas') }))} format={money} />
        </Panel>
        <Panel title="Ventas por experiencia comprada">
          <BarList items={[...byExp.entries()].sort((a, b) => b[1].revenue - a[1].revenue).map(([e, v]) => ({ label: experienceName(e), value: v.revenue, sub: `${plural(v.sales, 'venta', 'ventas')} · ${plural(v.people, 'persona', 'personas')}` }))} format={money} />
        </Panel>
      </div>
      <Panel title="Por experiencia de entrada" pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <caption className="sr-only">Clientes, ventas y conversión según el anuncio por el que entró el cliente</caption>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className="px-3 py-2 text-left">Entró por</th>
                <th scope="col" className="px-3 py-2 text-right">Clientes</th>
                <th scope="col" className="px-3 py-2 text-right">Ventas</th>
                <th scope="col" className="px-3 py-2 text-right">Revenue</th>
                <th scope="col" className="px-3 py-2 text-right">Conversión</th>
              </tr>
            </thead>
            <tbody>
              {EXPERIENCES.map((e) => {
                const x = s.by_entry.find((y) => y.entry === e)
                const conv = x ? ratio(x.sales * 100, x.leads) : null
                return (
                  <tr key={e} className={TROW}>
                    <th scope="row" className="px-3 py-2 text-left font-bold text-ink">{experienceName(e)}</th>
                    <td className="px-3 py-2 text-right tabular-nums">{num(x?.leads ?? 0)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(x?.sales ?? 0)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(x?.revenue_cop ?? 0)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{conv === null ? '—' : `${dec(conv, 0)} %`}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Venta cruzada">
        <p className="mb-2 text-xs font-medium text-slate-600">Qué compraron según el anuncio por el que entraron (ventas y valor). Fuera de la diagonal es venta cruzada.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <caption className="sr-only">Ventas por experiencia de entrada y experiencia comprada</caption>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className="px-3 py-2 text-left">Entró por ↓ / Compró →</th>
                {bought.map((b) => <th key={b} scope="col" className="px-3 py-2 text-right">{experienceName(b)}</th>)}
              </tr>
            </thead>
            <tbody>
              {EXPERIENCES.map((e) => (
                <tr key={e} className={TROW}>
                  <th scope="row" className="px-3 py-2 text-left font-bold text-ink">{experienceName(e)}</th>
                  {bought.map((b) => {
                    const c = cell(e, b)
                    return (
                      <td key={b} className={`px-3 py-2 text-right tabular-nums ${e === b ? 'bg-sand/40 font-bold text-navy' : ''}`}>
                        {c.sales > 0 ? <>{num(c.sales)}<span className="block text-xs font-normal text-slate-500">{money(c.revenue)}</span></> : <span className="text-slate-400">—</span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Ventas por día">
        {days.length >= 2 ? <LineChart points={days.map((d) => shortDay(d.day))} series={[{ name: 'Ventas', color: '#015ca2', values: days.map((d) => d.revenue_cop) }]} format={money} /> : <p className="py-6 text-center text-sm font-medium text-slate-600">La gráfica aparece cuando el periodo tiene ventas en dos días o más.</p>}
      </Panel>
    </section>
  )
}
