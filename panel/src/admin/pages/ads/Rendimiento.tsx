import { Compass, Sparkles } from 'lucide-react'
import { useQuery, useRefreshOn } from '../../hooks'
import { money, num } from '../../format'
import { adCodeOf, experienceOfCode } from '../../../lib/adCodes'
import { ErrorState, Loading, Notice } from '../../ui'
import type { MetaAdsData } from '../MetaAds'
import { periodParams, type Period } from './period'
import { dec, EXPERIENCES, experienceName, plural, ratio, type AdsSummary } from './types'
import { Panel, Stat, THEAD, TROW } from './kit'
import { tabHref } from './tabs'

/**
 * Resumen del periodo: el ROAS «de ventas» (todo lo vendido ÷ lo gastado en la campaña de ventas) y el de la cuenta (÷ todo el gasto, con tráfico),
 * el gasto, lo vendido, el ticket y una fila por experiencia. Lo vendido sale de NUESTRAS reservas (todas, también las de la web); el gasto, de Meta.
 */
export default function Rendimiento({ period, signal }: { period: Period; signal: number }) {
  const params = periodParams(period)
  const sq = useQuery<AdsSummary>('ads-summary', params, { refreshMs: 300_000 })
  const mq = useQuery<MetaAdsData>('meta-ads', params, { refreshMs: 300_000 })
  useRefreshOn(signal, sq.reload)
  useRefreshOn(signal, mq.reload)
  const s = sq.data
  const m = mq.data

  if (sq.loading || (mq.loading && !m && !mq.error)) return <Panel pad={false}><Loading rows={3} /></Panel>
  if (sq.error && !s) return <Panel><ErrorState message={sq.error.message} onRetry={sq.reload} /></Panel>
  if (!s?.sales) return null

  const metaOff = mq.error?.code === 'meta_not_configured'
  const cop = !m || !m.currency || m.currency === 'COP'
  const traffic = (name: string): boolean => (adCodeOf(name) ?? '').startsWith('PC-TR')
  const ads = m?.ads ?? []
  const spendTraffic = ads.filter((a) => traffic(a.ad)).reduce((n, a) => n + a.spend, 0)
  const spendTotal = m?.totals.spend ?? 0
  const spendSales = Math.max(spendTotal - spendTraffic, 0)
  const revenue = s.sales.revenue_cop
  const roasSales = m && cop ? ratio(revenue, spendSales) : null
  const roasAccount = m && cop ? ratio(revenue, spendTotal) : null
  const ticket = s.sales.count > 0 ? Math.round(revenue / s.sales.count) : null
  const rows = EXPERIENCES.map((e) => {
    const mine = ads.filter((a) => experienceOfCode(adCodeOf(a.ad)) === e)
    const entry = s.by_entry.find((x) => x.entry === e)
    const spend = m ? mine.reduce((n, a) => n + a.spend, 0) : null
    const conv = m ? mine.reduce((n, a) => n + a.conversations, 0) : null
    const sales = entry?.sales ?? 0
    return {
      e, spend, conv, leads: entry?.leads ?? 0, sales, revenue: entry?.revenue_cop ?? 0,
      perConv: spend !== null && conv ? ratio(spend, conv) : null,
      cac: cop && spend && sales > 0 ? spend / sales : null,
      roas: cop && spend && sales > 0 ? (entry?.revenue_cop ?? 0) / spend : null,
    }
  })
  const fmt = (n: number): string => (cop ? money(Math.round(n)) : `${dec(n, 0)} ${m?.currency ?? ''}`)

  return (
    <section aria-label="Rendimiento de los anuncios" className="space-y-3">
      {metaOff && <Notice tone="info"><b>Falta conectar Meta.</b> Por ahora se ven las ventas; el gasto y el ROAS aparecen al conectarla (los pasos están en «Atribución»).</Notice>}
      {mq.error && !m && !metaOff && <Notice tone="warning">No se pudo leer el gasto de Meta: {mq.error.message} <button type="button" className="font-bold underline" onClick={mq.reload}>Reintentar</button></Notice>}
      {m && !cop && <Notice tone="warning">La cuenta de Meta está en <b>{m.currency}</b> y las ventas en pesos: el ROAS y el CAC no se calculan para no mezclar monedas.</Notice>}
      {/* En un mes, el ticket promedio ya está en los indicadores del mes (abajo): no se repite. */}
      <div className={`grid grid-cols-2 gap-3 ${period.kind === 'range' ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        <Stat index={0} color="sun" href={tabHref('atribucion')} cta="Ver la atribución por anuncio" label="ROAS de ventas" value={roasSales === null ? '—' : `${dec(roasSales)}×`} hint={roasAccount === null ? 'Lo vendido ÷ gasto de la campaña de ventas' : `ROAS de la cuenta ${dec(roasAccount)}× (con tráfico)`} />
        <Stat index={1} color="bubble" href={tabHref('atribucion')} cta="Ver en qué se gastó" label="Gasto (Meta)" value={m ? fmt(spendTotal) : '—'} hint={m ? `Ventas ${fmt(spendSales)} · Tráfico ${fmt(spendTraffic)}` : undefined} />
        <Stat index={2} color="palm" href={tabHref('informe')} cta="Ver de dónde salen las ventas" label="Revenue (ventas)" value={money(revenue)} hint={`${money(s.from_ads.revenue_cop)} de anuncios`} />
        <Stat index={3} color="sea" href={tabHref('ventas')} cta="Ver las ventas una por una" label="Ventas" value={num(s.sales.count)} hint={`${num(s.from_ads.count)} de anuncios`} />
        {period.kind === 'range' && <Stat index={4} label="Ticket promedio" value={ticket === null ? '—' : money(ticket)} hint="Por reserva vendida" />}
      </div>
      {roasSales !== null && roasSales > 0 && (
        <p className="flex items-center gap-2 rounded-2xl bg-sand/40 px-3.5 py-2 text-sm font-semibold text-navy ring-2 ring-navy/10">
          <Sparkles className="size-4 shrink-0 text-crab-strong" aria-hidden />
          <span>Por cada <b>$1</b> en la campaña de ventas entraron <b className="font-brand text-base tabular-nums">${dec(roasSales, roasSales >= 10 ? 0 : 1)}</b> en ventas.</span>
        </p>
      )}
      <Panel title="Por experiencia" icon={Compass} pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <caption className="sr-only">Gasto, conversaciones, clientes, ventas y ROAS por experiencia</caption>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className="px-3 py-2 text-left">Experiencia</th>
                <th scope="col" className="px-3 py-2 text-right">Gasto</th>
                <th scope="col" className="px-3 py-2 text-right">Conv.</th>
                <th scope="col" className="px-3 py-2 text-right">$/conv.</th>
                <th scope="col" className="px-3 py-2 text-right">Leads</th>
                <th scope="col" className="px-3 py-2 text-right">Ventas</th>
                <th scope="col" className="px-3 py-2 text-right">Revenue</th>
                <th scope="col" className="px-3 py-2 text-right">CAC</th>
                <th scope="col" className="px-3 py-2 text-right">ROAS</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.e} className={TROW}>
                  <th scope="row" className="px-3 py-2 text-left font-bold text-ink">{experienceName(r.e)}</th>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{r.spend === null ? '—' : fmt(r.spend)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.conv === null ? '—' : num(r.conv)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{r.perConv === null ? '—' : fmt(r.perConv)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{num(r.leads)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{num(r.sales)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(r.revenue)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{r.cac === null ? '—' : fmt(r.cac)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums">{r.roas === null ? '—' : `${dec(r.roas)}×`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <details className="text-xs text-slate-600">
        <summary className="cursor-pointer select-none font-extrabold text-navy/70 hover:text-navy">¿Cómo se calcula?</summary>
        <p className="mt-1">
          Lo vendido son todas las reservas del periodo (también las de la web) por su valor neto; «de anuncios» son las que se enlazan con un anuncio de venta por el celular del cliente en Superchat.
          El ROAS de ventas divide todo lo vendido entre el gasto de la campaña de ventas; el de la cuenta, entre todo el gasto (con tráfico). En «Por experiencia», los clientes, ventas y revenue cuentan para el anuncio por el que entró el cliente
          ({plural(s.from_ads.count, 'venta', 'ventas')} de anuncios en el periodo); el CAC es el gasto ÷ ventas.
        </p>
      </details>
    </section>
  )
}
