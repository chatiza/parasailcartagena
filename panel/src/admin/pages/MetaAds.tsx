import { Fragment, useCallback, useMemo, useState } from 'react'
import { ChevronRight, Megaphone, RefreshCw, Scale } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery, useRefreshOn } from '../hooks'
import { ERRORS } from '../labels'
import { money, num, shortDay, stamp } from '../format'
import { adCodeOf } from '../../lib/adCodes'
import { Button, ChannelBadge, Empty, ErrorState, Loading, Notice } from '../ui'
import { productLabel } from '../availability/model'
import { isFuturePeriod, periodParams, type Period } from './ads/period'
import type { AdsSales } from './ads/types'
import { DECISION_LABEL, DEFAULT_RULES, decide, type Decision, type DecisionRules } from './ads/decision'
import { evolution } from './ads/evolution'
import EvolucionChart from './ads/EvolucionChart'
import ReglaModal from './ads/ReglaModal'
import { OrigenModal } from './ads/Ventas'
import { Panel, THEAD } from './ads/kit'

/* «Atribución» dentro de «Anuncios»: gasto y resultados de la cuenta publicitaria del periodo (solo lectura, vía GET /api/admin/meta-ads) y, con las
 * ventas del mismo periodo, el ROAS y el costo por reserva — de toda la cuenta y, por el celular del cliente en Superchat, de CADA anuncio
 * (GET /api/admin/ad-attribution). Cada fuente falla sola: si una falla, las demás siguen. */

interface MetaTotals {
  spend: number
  impressions: number
  reach: number
  clicks: number
  conversations: number
}
interface MetaAdRow {
  campaign_id: string
  campaign: string
  adset_id: string
  adset: string
  ad_id: string
  ad: string
  spend: number
  impressions: number
  clicks: number
  conversations: number
}
export interface MetaAdsData {
  month: string
  from: string
  to: string
  currency: string | null
  totals: MetaTotals
  ads: MetaAdRow[]
  truncated: boolean
  fetched_at: string
}
/** Meta día por día (GET /api/admin/meta-ads-daily): gasto diario por anuncio y alcance/frecuencia por campaña y conjunto. */
export interface ReachRow {
  id: string
  reach: number
  frequency: number
}
export interface MetaAdsDaily {
  from: string
  to: string
  days: string[]
  ads: { ad_id: string; ad: string; adset_id: string; campaign_id: string; spend: number[] }[]
  adsets: ReachRow[]
  campaigns: ReachRow[]
  truncated: boolean
  fetched_at: string
}
interface CodeRow {
  code: string
  leads: number
  sales: number
  revenue_cop: number
}
type Why = 'no_lead' | 'no_code' | 'late' | 'no_phone' | 'other'
/** Una venta por WhatsApp o llamada sin anuncio de origen, con lo necesario para buscarla en Superchat. */
export interface UnlinkedSale {
  id: string
  date: string
  channel: string
  net_cop: number
  name: string
  phone: string
  product: string
  reason: Why
}
export interface AdAttribution {
  month: string
  from: string
  to: string
  sales: { count: number; revenue_cop: number }
  /** Ventas de la web: ya se registran como «web», no se atribuyen a anuncios. */
  web: { count: number; revenue_cop: number }
  /** Ventas por WhatsApp y llamada: las que se atribuyen a un anuncio por el celular del cliente. */
  attributable: { count: number; revenue_cop: number }
  attributed: { count: number; revenue_cop: number }
  /** Por qué una venta por WhatsApp o llamada no tiene anuncio (las cuatro causas suman las que faltan). */
  unattributed: { no_phone: number; no_lead: number; no_code: number; late: number }
  /** Las 50 más recientes sin anuncio (solo con la actualización de la base «detalle»). */
  unattributed_sales?: UnlinkedSale[]
  /** Ventas que el administrador marcó como «otros» (no vienen de anuncios) y las más recientes de ellas, para poder deshacerlas (solo con la actualización «ventas otros»). */
  other?: { count: number; revenue_cop: number }
  other_sales?: UnlinkedSale[]
  /**
   * Ventas sin anuncio cuyo cliente tiene su «Origen del Lead» anotado en Superchat (Web 2, Instagram…): una fila por origen. No cuentan como
   * «otros» ni como «sin anuncio» (solo con la actualización de la base «origen del lead»).
   */
  by_origin?: { origin: string; sales: number; revenue_cop: number }[]
  /** `inferred`: clientes a los que el servidor les dedujo el código por el título del anuncio (solo con la actualización de la base «código por título»). */
  leads: { total: number; with_code: number; untagged?: number; inferred?: number }
  /** Títulos de anuncio con clientes del mes que aún no tienen código (a esos les falta su rama en el flujo de Superchat). */
  untagged_titles?: { title: string; leads: number }[]
  by_code: CodeRow[]
  sync: { leads_total: number; last_run_at: string | null; last_ok_at: string | null; last_ok: boolean | null; last_error: string | null; caught_up: boolean | null }
}
interface SyncResult {
  skipped?: 'busy'
  saved: number
  reviewed: number
  changed: number
  /** Clientes a los que en esta corrida se les dedujo el código por el título de su anuncio. */
  titled?: number
  /** La lectura de los anuncios de Meta (para deducir códigos por título): conteos o el código del fallo. */
  titles?: { ads: number; titles: number; ambiguous: number } | { error: string }
  done: boolean
}

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null)
const dec = (n: number, d = 2): string => n.toLocaleString('es-CO', { maximumFractionDigits: d })
const plural = (n: number, one: string, many: string): string => `${num(n)} ${n === 1 ? one : many}`

interface Sum {
  spend: number
  conversations: number
}
/** Lo que se sabe de las ventas de un anuncio (o de un grupo de anuncios): clientes que llegaron, ventas y dinero. */
interface Attr {
  leads: number
  sales: number
  revenue: number
}
const ZERO_ATTR: Attr = { leads: 0, sales: 0, revenue: 0 }
const sumAttr = (list: (Attr | null)[]): Attr => list.reduce<Attr>((a, x) => (x ? { leads: a.leads + x.leads, sales: a.sales + x.sales, revenue: a.revenue + x.revenue } : a), ZERO_ATTR)

interface AdNode extends Sum {
  key: string
  name: string
  attr: Attr | null
  /** Anuncio (o grupo) de tráfico a Instagram (PC-TR): no busca ventas, así que su ROAS no aplica. */
  traffic?: boolean
  /** Días con gasto en el periodo (de Meta día por día); `null` si no se sabe. */
  days?: number | null
  reach?: number
  frequency?: number
}
interface CampaignNode extends AdNode {
  adsets: (AdNode & { ads: AdNode[] })[]
}
interface Tree {
  campaigns: CampaignNode[]
  /** Códigos con clientes o ventas que ya no aparecen entre los anuncios de Meta del mes. */
  orphans: { code: string; attr: Attr }[]
}

/** Días con gasto de un grupo de anuncios: los días en que gastó AL MENOS uno. `null` si no hay datos día por día. */
function activeDays(ids: string[], daily: Map<string, number[]> | null): number | null {
  if (!daily) return null
  const series = ids.map((id) => daily.get(id)).filter((s): s is number[] => !!s)
  if (!series.length) return 0
  let n = 0
  for (let i = 0; i < series[0]!.length; i++) if (series.some((s) => (s[i] ?? 0) > 0)) n++
  return n
}

/**
 * Campaña → conjunto → anuncio, cada nivel con su suma, del que más gastó al que menos. El código del nombre del anuncio de Meta («PC-AD112 | …»)
 * lo enlaza con las ventas; si dos anuncios llevaran el mismo código, las ventas se cuentan UNA sola vez (en el primero).
 */
function tree(rows: MetaAdRow[], byCode: Map<string, Attr> | null, daily: MetaAdsDaily | null): Tree {
  const used = new Set<string>()
  const spendByAd = daily ? new Map(daily.ads.map((a) => [a.ad_id || a.ad, a.spend])) : null
  const reachOf = (list: ReachRow[] | undefined, id: string) => list?.find((r) => r.id === id)
  const camps = new Map<string, { name: string; sets: Map<string, { name: string; ads: (AdNode & { adKey: string })[] }> }>()
  for (const r of rows) {
    const code = adCodeOf(r.ad)
    const attr = byCode && code && byCode.has(code) && !used.has(code) ? byCode.get(code)! : null
    if (code && attr) used.add(code)
    const ck = r.campaign_id || r.campaign
    const c = camps.get(ck) ?? { name: r.campaign, sets: new Map() }
    const sk = r.adset_id || r.adset
    const s = c.sets.get(sk) ?? { name: r.adset, ads: [] }
    const adKey = r.ad_id || r.ad
    s.ads.push({ key: adKey, adKey, name: r.ad, spend: r.spend, conversations: r.conversations, attr: byCode ? attr ?? ZERO_ATTR : null, traffic: !!code && code.startsWith('PC-TR'), days: activeDays([adKey], spendByAd) })
    c.sets.set(sk, s)
    camps.set(ck, c)
  }
  const total = (ads: (AdNode & { adKey: string })[]) => ({
    spend: ads.reduce((n, a) => n + a.spend, 0),
    conversations: ads.reduce((n, a) => n + a.conversations, 0),
    attr: byCode ? sumAttr(ads.map((a) => a.attr)) : null,
    traffic: ads.length > 0 && ads.every((a) => a.traffic),
    days: activeDays(ads.map((a) => a.adKey), spendByAd),
  })
  return {
    campaigns: [...camps.entries()]
      .map(([key, c]) => {
        const adsets = [...c.sets.entries()]
          .map(([sk, s]) => {
            const rr = reachOf(daily?.adsets, sk)
            return { key: sk, name: s.name, ...total(s.ads), reach: rr?.reach, frequency: rr?.frequency, ads: s.ads.sort((a, b) => b.spend - a.spend) }
          })
          .sort((a, b) => b.spend - a.spend)
        const rr = reachOf(daily?.campaigns, key)
        return { key, name: c.name, ...total(adsets.flatMap((s) => s.ads)), reach: rr?.reach, frequency: rr?.frequency, adsets }
      })
      .sort((a, b) => b.spend - a.spend),
    orphans: byCode ? [...byCode.entries()].filter(([code]) => !used.has(code)).map(([code, attr]) => ({ code, attr })).sort((a, b) => b.attr.revenue - a.attr.revenue) : [],
  }
}

export default function MetaAdsBlock({ period, signal }: { period: Period; signal: number }) {
  const params = periodParams(period)
  const future = isFuturePeriod(period)
  const q = useQuery<MetaAdsData>(future ? null : 'meta-ads', params, { refreshMs: 300_000 })
  const aq = useQuery<AdAttribution>(future ? null : 'ad-attribution', params, { refreshMs: 300_000 })
  // Día por día (gráfica, días activos, alcance y frecuencia) y las ventas con su código (revenue diario de la gráfica). Si fallan, la tabla sigue.
  const dq = useQuery<MetaAdsDaily>(future ? null : 'meta-ads-daily', params, { refreshMs: 300_000 })
  const vq = useQuery<AdsSales>(future ? null : 'ads-sales', params, { refreshMs: 300_000 })
  // La regla de decisión guardada (la misma del reporte diario); se cambia aquí con «Cambiar regla». Si no se puede leer, la de siempre.
  const rq = useQuery<DecisionRules>(future ? null : 'ads-report/rules')
  const rules = validRules(rq.data) ? rq.data : DEFAULT_RULES
  useRefreshOn(signal, q.reload)
  useRefreshOn(signal, aq.reload)
  useRefreshOn(signal, dq.reload)
  useRefreshOn(signal, vq.reload)
  const [ruleOpen, setRuleOpen] = useState(false)
  const closeRule = useCallback(() => setRuleOpen(false), [])
  const [synced, setSynced] = useState<SyncResult | null>(null)
  const sync = useAction(async () => {
    setSynced(await api.post<SyncResult>('leads-sync/run'))
    aq.reload()
  })
  // Marcar una venta como «otros» (no viene de un anuncio) o deshacerlo: la venta no cambia en Reservas, solo cómo se cuenta aquí.
  const mark = useAction(async (id: string, on: boolean) => {
    await api.rpc(on ? 'ads_mark_sale' : 'ads_unmark_sale', { p_booking: id })
    aq.reload()
  })
  // Asignar a mano el anuncio de origen de una venta sin anuncio (el mismo diálogo de «Ventas»).
  const [assigning, setAssigning] = useState<UnlinkedSale | null>(null)
  const d = q.data
  const a = aq.data
  const daily = dq.data && Array.isArray(dq.data.days) && Array.isArray(dq.data.ads) ? dq.data : null
  const byCode = useMemo(() => (a ? new Map(a.by_code.map((c) => [c.code, { leads: c.leads, sales: c.sales, revenue: c.revenue_cop }])) : null), [a])
  const nodes = useMemo(() => tree(d?.ads ?? [], byCode, daily), [d, byCode, daily])
  const evo = useMemo(() => (daily && vq.data ? evolution(daily.days, daily.ads, vq.data.rows) : []), [daily, vq.data])
  // Qué filas están desplegadas. Al entrar: la campaña que más gastó, abierta en sus conjuntos.
  const [open, setOpen] = useState<Set<string> | null>(null)
  const expanded = open ?? new Set(nodes.campaigns.slice(0, 1).map((c) => `c:${c.key}`))
  const toggle = (id: string) => setOpen(() => {
    const next = new Set(expanded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const expandAll = () => setOpen(new Set(nodes.campaigns.flatMap((c) => [`c:${c.key}`, ...c.adsets.map((s) => `s:${c.key}:${s.key}`)])))
  // Un mes por venir no tiene gasto: no se pide a Meta ni se muestra nada.
  if (future) return null

  const title = 'Atribución por anuncio'
  if (q.loading) return <Panel title={title} icon={Megaphone} pad={false}><Loading rows={3} /></Panel>
  if (q.error && !d) {
    // Meta sin conectar no es una falla: es un paso pendiente (las llaves se ponen en Vercel).
    if (q.error.code === 'meta_not_configured') {
      return (
        <Panel title={title} icon={Megaphone}>
          <Notice tone="info">
            <b>Falta conectar Meta.</b> En Vercel (el proyecto del panel → <i>Settings</i> → <i>Environment Variables</i>) agrega <code>META_ACCESS_TOKEN</code> (una llave de solo lectura de anuncios, permiso <code>ads_read</code>) y <code>META_AD_ACCOUNT_ID</code> (el <code>act_…</code> de tu cuenta publicitaria), márcalas como <i>Sensitive</i> y vuelve a desplegar.
          </Notice>
        </Panel>
      )
    }
    return <Panel title={title} icon={Megaphone}><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>
  }
  if (!d) return null

  const cur = d.currency
  const cop = !cur || cur === 'COP'
  const fmt = (n: number): string => (cop ? money(Math.round(n)) : new Intl.NumberFormat('es-CO', { style: 'currency', currency: cur ?? 'COP' }).format(n))
  const empty = d.totals.spend === 0 && d.ads.length === 0
  // Las ventas de la web ya se registran como «web»: no se atribuyen a anuncios ni cuentan como «sin anuncio identificado».
  const missingSales = a ? { count: a.attributable.count - a.attributed.count, revenue: a.attributable.revenue_cop - a.attributed.revenue_cop } : null
  const coverage = a ? ratio(a.attributed.count * 100, a.attributable.count) : null
  const untaggedLeads = a?.leads.untagged ?? 0
  const byOriginCount = (a?.by_origin ?? []).reduce((n, o) => n + o.sales, 0)
  const inferredLeads = a?.leads.inferred ?? 0
  const why = a
    ? ([
        [a.unattributed.no_lead, 'sin ningún cliente de Superchat con ese celular'],
        [a.unattributed.no_code, 'con cliente, pero sin origen de anuncio'],
        [a.unattributed.late, 'con un cliente que escribió después de la venta'],
        [a.unattributed.no_phone, 'sin un celular válido'],
      ] as [number, string][]).filter(([n]) => n > 0)
    : []
  const rowProps = { fmt, cop, withSales: !!a, withDecision: cop && !!a, rules }
  const evoNote = [
    vq.data && vq.data.total > vq.data.rows.length ? `El revenue diario usa las ${num(vq.data.rows.length)} ventas más recientes de ${num(vq.data.total)}: elige un periodo más corto para verlo completo.` : '',
    daily?.truncated ? 'Meta devolvió demasiadas filas: los anuncios con menos gasto pueden faltar en la gráfica.' : '',
  ].filter(Boolean).join(' ')

  return (
    <Panel title={title} icon={Megaphone}>
      {ruleOpen && <ReglaModal rules={rules} onClose={closeRule} onSaved={rq.reload} />}
      {empty ? (
        <Empty title="Meta no registra gasto en este periodo" hint={`Del ${shortDay(d.from)} al ${shortDay(d.to)}.`} />
      ) : (
        <div className="space-y-4">
          {!cop && <Notice tone="warning">La cuenta de Meta está en <b>{cur}</b> y las ventas en pesos: el ROAS, el costo por venta y la decisión no se calculan para no mezclar monedas.</Notice>}

          {/* ---- Gráfica: evolución por código ---- */}
          {cop && evo.length > 0 && <EvolucionChart days={daily!.days} series={evo} note={evoNote || undefined} />}
          {cop && dq.error && !daily && dq.error.code !== 'meta_not_configured' && (
            <Notice tone="warning">No se pudo traer de Meta el gasto día por día (gráfica, días activos y alcance): {dq.error.message} <button type="button" className="font-bold underline" onClick={dq.reload}>Reintentar</button></Notice>
          )}

          {/* ---- Tabla desplegable: campaña → conjunto → anuncio, con la decisión de cada una ---- */}
          {nodes.campaigns.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="min-w-0 flex-1 basis-80 text-xs font-medium text-slate-600">
                  Decisión: <b className="text-emerald-700">Escalar</b> con ROAS desde {dec(rules.scale)}x · <b className="text-amber-700">Optimizar</b> desde {dec(rules.optimize)}x · <b className="text-rose-700">Pausar</b> por debajo. Antes de {money(rules.minSpend)} de gasto o {rules.minDays} días con gasto: <b>Esperar</b>.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button small onClick={() => setRuleOpen(true)}><Scale className="size-4" aria-hidden /> Cambiar regla</Button>
                  <Button small variant="ghost" onClick={expandAll}>Desplegar todo</Button>
                  <Button small variant="ghost" onClick={() => setOpen(new Set())}>Contraer todo</Button>
                </div>
              </div>
              <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10">
                <table className="w-full min-w-[56rem] text-sm">
                  <caption className="sr-only">Gasto, conversaciones, ventas y decisión por campaña, conjunto y anuncio</caption>
                  <thead className={THEAD}>
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left">Campaña / conjunto / anuncio</th>
                      <th scope="col" className="px-2 py-2 text-right">Gasto</th>
                      <th scope="col" className="px-2 py-2 text-right">Conv.</th>
                      {a && (
                        <>
                          <th scope="col" className="px-2 py-2 text-right">Leads</th>
                          <th scope="col" className="px-2 py-2 text-right">Ventas</th>
                          <th scope="col" className="px-2 py-2 text-right">Revenue</th>
                          <th scope="col" className="px-2 py-2 text-right"><abbr title="Costo por venta: gasto ÷ ventas" className="no-underline">CAC</abbr></th>
                          <th scope="col" className="px-2 py-2 text-right">ROAS</th>
                        </>
                      )}
                      {rowProps.withDecision && <th scope="col" className="px-2 py-2 text-right">Decisión</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {nodes.campaigns.map((c) => {
                      const cid = `c:${c.key}`
                      const cOpen = expanded.has(cid)
                      return (
                        <Fragment key={c.key}>
                          <Row node={c} {...rowProps} level={0} expanded={cOpen} onToggle={() => toggle(cid)} />
                          {cOpen && c.adsets.map((s) => {
                            const sid = `s:${c.key}:${s.key}`
                            const sOpen = expanded.has(sid)
                            return (
                              <Fragment key={s.key}>
                                <Row node={s} {...rowProps} level={1} expanded={sOpen} onToggle={() => toggle(sid)} />
                                {sOpen && s.ads.map((ad) => <Row key={ad.key} node={ad} {...rowProps} level={2} />)}
                              </Fragment>
                            )
                          })}
                        </Fragment>
                      )
                    })}
                    {a && nodes.orphans.map((o) => (
                      <Row key={o.code} node={{ key: o.code, name: `${o.code} (ya no aparece en Meta este mes)`, spend: 0, conversations: 0, attr: o.attr }} {...rowProps} level={0} muted />
                    ))}
                    {a && (a.by_origin ?? []).map((o) => (
                      <Row key={`origin:${o.origin}`} node={{ key: `origin:${o.origin}`, name: `${o.origin} (origen anotado en Superchat)`, spend: 0, conversations: 0, attr: { leads: 0, sales: o.sales, revenue: o.revenue_cop } }} {...rowProps} level={0} muted noLeads />
                    ))}
                    {a && missingSales && missingSales.count > 0 && (
                      <Row node={{ key: 'none', name: 'Sin anuncio identificado', spend: 0, conversations: 0, attr: { leads: Math.max(a.leads.total - a.leads.with_code, 0), sales: missingSales.count, revenue: missingSales.revenue } }} {...rowProps} level={0} muted />
                    )}
                    {a && a.other && a.other.count > 0 && (
                      <Row node={{ key: 'other', name: 'Otros (no vienen de anuncios)', spend: 0, conversations: 0, attr: { leads: 0, sales: a.other.count, revenue: a.other.revenue_cop } }} {...rowProps} level={0} muted noLeads />
                    )}
                    {a && a.web.count > 0 && (
                      <Row node={{ key: 'web', name: 'Ventas de la web', spend: 0, conversations: 0, attr: { leads: 0, sales: a.web.count, revenue: a.web.revenue_cop } }} {...rowProps} level={0} muted noLeads />
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {d.truncated && <p className="text-xs text-amber-700">Se muestran solo los 200 anuncios que más gastaron.</p>}

          {/* ---- De qué anuncio vino cada venta (clientes de Superchat enlazados por celular) ---- */}
          <div className="space-y-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
            {a && a.attributable.count > 0 && coverage !== null && (
              <p className="text-sm text-slate-700">
                <b className="tabular-nums text-ink">{num(a.attributed.count)} de {plural(a.attributable.count, 'venta', 'ventas')}</b> por WhatsApp y llamada del mes tienen anuncio de origen ({Math.round(coverage)} %).
                {a.web.count > 0 && <> Además, {plural(a.web.count, 'venta', 'ventas')} de la web (ya registradas como web).</>}
                {byOriginCount > 0 && <> {plural(byOriginCount, 'venta viene', 'ventas vienen')} de otro origen anotado en Superchat ({(a.by_origin ?? []).map((o) => o.origin).join(', ')}).</>}
                {a.other && a.other.count > 0 && <> Y {plural(a.other.count, 'venta marcada', 'ventas marcadas')} como otros (no vienen de anuncios).</>}
              </p>
            )}
            {a && missingSales && missingSales.count > 0 && why.length > 0 && (
              <p className="text-xs text-slate-600">
                <b className="text-slate-700">Sin anuncio ({num(missingSales.count)}):</b> {why.map(([n, text]) => `${num(n)} ${text}`).join(' · ')}.
              </p>
            )}
            {a && missingSales && missingSales.count > 0 && a.unattributed_sales && a.unattributed_sales.length > 0 && (
              <UnlinkedSales sales={a.unattributed_sales} total={missingSales.count} onMark={(id) => void mark.run(id, true)} onAssign={setAssigning} busy={mark.busy} />
            )}
            {a && a.other && a.other.count > 0 && a.other_sales && a.other_sales.length > 0 && (
              <OtherSales sales={a.other_sales} total={a.other.count} onUndo={(id) => void mark.run(id, false)} busy={mark.busy} />
            )}
            {mark.error && <Notice tone="danger">{ERRORS[mark.error] ?? mark.error}</Notice>}
            {assigning && a && (
              <OrigenModal
                sale={{ id: assigning.id, day: assigning.date, channel: assigning.channel, name: assigning.name, product: assigning.product, people: 0, net_cop: assigning.net_cop, code: null, other: false, manual: false, lead_code: null }}
                codes={a.by_code.map((c) => c.code)}
                onClose={() => setAssigning(null)}
                onSaved={() => { setAssigning(null); aq.reload(); vq.reload() }}
                onChanged={() => { aq.reload(); vq.reload() }}
              />
            )}
            {a && inferredLeads > 0 && (
              <p className="text-xs text-slate-600">
                <b className="text-slate-700">{plural(inferredLeads, 'cliente se asignó', 'clientes se asignaron')} a su anuncio por el título</b> (el flujo de Superchat no escribió su código; el título de cada anuncio es único en Meta). Si el equipo anota el código, ese manda.
              </p>
            )}
            {a && untaggedLeads > 0 && a.untagged_titles && a.untagged_titles.length > 0 && (
              <Notice tone="warning">
                <b>{plural(untaggedLeads, 'cliente entró', 'clientes entraron')} por un anuncio y todavía no {untaggedLeads === 1 ? 'tiene' : 'tienen'} código</b>: a su anuncio le falta la rama en el flujo de Superchat o el título no coincide con el de Meta. {a.untagged_titles.map((t) => `«${t.title}» (${num(t.leads)})`).join(' · ')}
                {a.untagged_titles.reduce((n, t) => n + t.leads, 0) < untaggedLeads ? ' · y otros' : ''}.
              </Notice>
            )}
            {a && a.sync.caught_up === false && (
              <Notice tone="warning">La sincronización con Superchat todavía se está poniendo al día: faltan clientes por traer, así que algunas ventas aún no encuentran su cliente. Pulsa «Sincronizar ahora» hasta que no falten.</Notice>
            )}
            {aq.error && !a && (
              aq.error.code === 'migration_pending'
                ? <Notice tone="info">Falta aplicar una actualización de la base de datos para ver las ventas por anuncio.</Notice>
                : <Notice tone="warning">No se pudieron cargar las ventas por anuncio: {aq.error.message} <button type="button" className="font-bold underline" onClick={aq.reload}>Reintentar</button></Notice>
            )}
            {a && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600">
                {a.sync.last_ok_at
                  ? <span>Clientes de Superchat al día: actualizado {stamp(a.sync.last_ok_at)} · {plural(a.sync.leads_total, 'cliente', 'clientes')} en total.</span>
                  : <span>Todavía no se han traído clientes de Superchat: pulsa «Sincronizar ahora».</span>}
                {a.sync.last_ok === false && (
                  <span className="font-semibold text-amber-700">
                    La última sincronización falló{a.sync.last_error ? `: ${ERRORS[a.sync.last_error] ?? a.sync.last_error}` : ''}
                  </span>
                )}
                <Button small onClick={() => { setSynced(null); void sync.run() }} busy={sync.busy}>
                  <RefreshCw className="size-4" aria-hidden /> Sincronizar ahora
                </Button>
              </div>
            )}
            {sync.error && <Notice tone="danger">{sync.error}</Notice>}
            {synced && (
              <p role="status" className="text-xs font-semibold text-deep">
                {synced.skipped === 'busy' ? 'Ya había una sincronización en marcha: espera un minuto y vuelve a mirar.' : `Listo: ${plural(synced.saved, 'cliente guardado', 'clientes guardados')} · ${num(synced.reviewed)} revisados · ${plural(synced.changed, 'cambio', 'cambios')}${synced.titled ? ` · ${plural(synced.titled, 'asignado por título', 'asignados por título')}` : ''}${synced.done ? '' : ' (faltan más: vuelve a pulsar)'}.`}
              </p>
            )}
            {synced && synced.titles && 'error' in synced.titles && synced.titles.error !== 'migration_pending' && (
              <p className="text-xs text-amber-700">No se pudieron leer los anuncios de Meta para deducir códigos por título: {ERRORS[synced.titles.error] ?? synced.titles.error}</p>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Gasto y conversaciones vienen de Meta (solo lectura, actualizado {stamp(d.fetched_at)}). Cada lead de pauta llega a Superchat con el anuncio por el que entró (su flujo automático escribe el «Origen del Lead»), y la venta se enlaza con él por el celular del cliente: la primera vez que escribió con un código se lleva lo que compró después. Las ventas de la web ya se registran como web.
          </p>
        </div>
      )}
    </Panel>
  )
}

const validRules = (r: unknown): r is DecisionRules => {
  const x = r as Partial<DecisionRules> | null | undefined
  return !!x && [x.scale, x.optimize, x.minSpend, x.minDays].every((v) => typeof v === 'number' && Number.isFinite(v)) && x.scale! > x.optimize!
}

const DECISION_TONE: Record<Decision, string> = {
  escalar: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  optimizar: 'bg-amber-50 text-amber-800 ring-amber-200',
  pausar: 'bg-rose-50 text-rose-800 ring-rose-200',
  esperar: 'bg-slate-100 text-slate-600 ring-slate-200',
  trafico: 'bg-sky-50 text-sky-800 ring-sky-200',
}
const ROAS_TONE: Partial<Record<Decision, string>> = { escalar: 'text-emerald-700', optimizar: 'text-amber-700', pausar: 'text-rose-700' }

const INDENT = ['pl-3', 'pl-7', 'pl-12'] as const
function Row({ node, fmt, cop, withSales, withDecision, rules, level, muted, noLeads, expanded, onToggle }: { node: AdNode; fmt: (n: number) => string; cop: boolean; withSales: boolean; withDecision: boolean; rules: DecisionRules; level: 0 | 1 | 2; muted?: boolean; noLeads?: boolean; expanded?: boolean; onToggle?: () => void }) {
  const at = node.attr
  // Sin gasto (fila «Sin anuncio identificado», un código que ya no está en Meta) no hay con qué dividir: «—», no «$ 0».
  const cac = cop && at && node.spend > 0 ? ratio(node.spend, at.sales) : null
  // Un anuncio de tráfico no busca ventas: su ROAS no aplica («—», no «0×»).
  const roas = cop && at && !node.traffic ? ratio(at.revenue, node.spend) : null
  const verdict = withDecision && at && !muted ? decide({ spend: node.spend, sales: at.sales, revenue: at.revenue, days: node.days ?? null, traffic: node.traffic }, rules) : null
  const facts = [
    node.days !== null && node.days !== undefined && node.spend > 0 ? plural(node.days, 'día', 'días') : null,
    node.frequency ? `frecuencia ${dec(node.frequency)}` : null,
    node.reach ? `alcance ${num(node.reach)}` : null,
  ].filter(Boolean)
  return (
    <tr className={muted ? 'border-t border-navy/10 bg-cream/40 font-semibold text-slate-600' : level === 0 ? 'border-t-2 border-navy/10 bg-white font-bold text-navy transition-colors hover:bg-sea-50/60' : level === 1 ? 'border-t border-navy/5 font-semibold text-slate-800 transition-colors hover:bg-sea-50/60' : 'border-t border-navy/5 text-slate-700 transition-colors hover:bg-sea-50/60'}>
      <th scope="row" aria-label={node.name} className={`min-w-[15rem] py-2 pr-2 text-left font-[inherit] ${INDENT[level]}`}>
        {onToggle ? (
          <button type="button" onClick={onToggle} aria-expanded={!!expanded} className="inline-flex items-start gap-1.5 rounded text-left hover:text-deep">
            <ChevronRight className={`mt-0.5 size-4 shrink-0 text-slate-500 transition-transform ${expanded ? 'rotate-90' : ''}`} aria-hidden />
            <span className="break-words">{node.name}</span>
          </button>
        ) : (
          <span className="break-words">{node.name}</span>
        )}
        {facts.length > 0 && <span className={`block text-xs font-normal text-slate-500 ${onToggle ? 'pl-5.5' : ''}`}>{facts.join(' · ')}</span>}
      </th>
      <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{node.spend > 0 ? fmt(node.spend) : '—'}</td>
      <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-500">{node.spend > 0 || node.conversations > 0 ? num(node.conversations) : '—'}</td>
      {withSales && (
        <>
          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{at && !noLeads ? num(at.leads) : '—'}</td>
          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{at ? num(at.sales) : '—'}</td>
          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{at ? money(at.revenue) : '—'}</td>
          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{cac === null ? '—' : fmt(cac)}</td>
          <td className={`whitespace-nowrap px-2 py-2 text-right tabular-nums ${verdict ? ROAS_TONE[verdict.decision] ?? '' : ''}`} title={node.traffic ? 'Anuncio de tráfico a Instagram: no busca ventas' : undefined}>{roas === null ? '—' : `${dec(roas)}×`}</td>
        </>
      )}
      {withDecision && (
        <td className="whitespace-nowrap px-2 py-2 text-right">
          {verdict ? (
            <span title={verdict.why} className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ring-1 ring-inset ${DECISION_TONE[verdict.decision]}`}>{DECISION_LABEL[verdict.decision]}</span>
          ) : '—'}
        </td>
      )}
    </tr>
  )
}

const WHY_TEXT: Record<Why, string> = {
  no_lead: 'Sin cliente de Superchat con ese celular',
  no_code: 'Cliente sin origen de anuncio',
  late: 'El cliente escribió después de la venta',
  no_phone: 'Celular no válido',
  other: 'Marcada como «otros»',
}

/** «Ver cuáles»: las ventas por WhatsApp o llamada que no se pudieron enlazar con un anuncio, con su causa, para buscarlas en Superchat. */
function UnlinkedSales({ sales, total, onMark, onAssign, busy }: { sales: UnlinkedSale[]; total: number; onMark: (id: string) => void; onAssign: (sale: UnlinkedSale) => void; busy: boolean }) {
  return (
    <details className="rounded-lg bg-white/70 text-xs text-slate-600 ring-1 ring-sea/15">
      <summary className="cursor-pointer select-none px-3 py-2 font-bold text-deep">Ver cuáles ventas son ({num(total)})</summary>
      <div className="space-y-2 px-3 pb-3">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-xs">
            <caption className="sr-only">Ventas por WhatsApp y llamada sin anuncio de origen</caption>
            <thead className="text-left font-bold text-slate-600">
              <tr>
                <th scope="col" className="py-1 pr-3">Fecha</th>
                <th scope="col" className="py-1 pr-3">Cliente</th>
                <th scope="col" className="py-1 pr-3">Celular</th>
                <th scope="col" className="py-1 pr-3">Producto</th>
                <th scope="col" className="py-1 pr-3">Canal</th>
                <th scope="col" className="py-1 pr-3 text-right">Valor</th>
                <th scope="col" className="py-1 pr-3">Por qué</th>
                <th scope="col" className="py-1"><span className="sr-only">Acción</span></th>
              </tr>
            </thead>
            <tbody>
              {sales.map((v) => (
                <tr key={v.id} className="border-t border-slate-100 align-top text-slate-700">
                  <td className="whitespace-nowrap py-1.5 pr-3">{shortDay(v.date)}</td>
                  <td className="py-1.5 pr-3"><span className="break-words">{v.name}</span></td>
                  <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">{v.phone}</td>
                  <td className="py-1.5 pr-3">{productLabel(v.product)}</td>
                  <td className="py-1.5 pr-3"><ChannelBadge value={v.channel} /></td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums">{money(v.net_cop)}</td>
                  <td className="py-1.5 pr-3">{WHY_TEXT[v.reason] ?? v.reason}</td>
                  <td className="flex gap-1.5 whitespace-nowrap py-1.5">
                    <Button small onClick={() => onAssign(v)} aria-label={`Asignar anuncio (${v.name}, ${shortDay(v.date)})`}>Asignar anuncio</Button>
                    <Button small onClick={() => onMark(v.id)} busy={busy} aria-label={`Marcar como otros la venta del ${shortDay(v.date)} de ${v.name}`}>Marcar como otros</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > sales.length && <p>Se muestran las {num(sales.length)} más recientes de {num(total)}.</p>}
        <p>Búscalos en Superchat por el celular. «Sin cliente» suele ser que escribió desde otro número, que la venta fue por llamada o que el cliente es anterior a donde empieza la sincronización.</p>
        <p>Si una venta no puede venir de un anuncio (por ejemplo, se hizo antes de que empezara el gasto en Meta), márcala como «otros»: deja de contarse como «sin anuncio». La venta no cambia en Reservas y se puede deshacer.</p>
        <p>Si sabes por qué anuncio llegó el cliente (por ejemplo, escribió desde otro número), usa «Asignar anuncio»: la venta pasa a contar para ese anuncio. Se deshace en «Ventas» con «Automático».</p>
      </div>
    </details>
  )
}

/** «Otros»: las ventas que el administrador marcó como «no vienen de anuncios», con «Deshacer» por si fue un error. */
function OtherSales({ sales, total, onUndo, busy }: { sales: UnlinkedSale[]; total: number; onUndo: (id: string) => void; busy: boolean }) {
  return (
    <details className="rounded-lg bg-white/70 text-xs text-slate-600 ring-1 ring-sea/15">
      <summary className="cursor-pointer select-none px-3 py-2 font-bold text-deep">Ver las marcadas como otros ({num(total)})</summary>
      <div className="space-y-2 px-3 pb-3">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-xs">
            <caption className="sr-only">Ventas marcadas como otros (no vienen de anuncios)</caption>
            <thead className="text-left font-bold text-slate-600">
              <tr>
                <th scope="col" className="py-1 pr-3">Fecha</th>
                <th scope="col" className="py-1 pr-3">Cliente</th>
                <th scope="col" className="py-1 pr-3">Producto</th>
                <th scope="col" className="py-1 pr-3">Canal</th>
                <th scope="col" className="py-1 pr-3 text-right">Valor</th>
                <th scope="col" className="py-1"><span className="sr-only">Acción</span></th>
              </tr>
            </thead>
            <tbody>
              {sales.map((v) => (
                <tr key={v.id} className="border-t border-slate-100 align-top text-slate-700">
                  <td className="whitespace-nowrap py-1.5 pr-3">{shortDay(v.date)}</td>
                  <td className="py-1.5 pr-3"><span className="break-words">{v.name}</span></td>
                  <td className="py-1.5 pr-3">{productLabel(v.product)}</td>
                  <td className="py-1.5 pr-3"><ChannelBadge value={v.channel} /></td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums">{money(v.net_cop)}</td>
                  <td className="whitespace-nowrap py-1.5">
                    <Button small onClick={() => onUndo(v.id)} busy={busy} aria-label={`Deshacer: la venta del ${shortDay(v.date)} de ${v.name} vuelve a contarse como sin anuncio`}>Deshacer</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > sales.length && <p>Se muestran las {num(sales.length)} más recientes de {num(total)}.</p>}
      </div>
    </details>
  )
}
