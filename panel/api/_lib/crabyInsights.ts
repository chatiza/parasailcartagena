import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema'
import { addDaysISO } from '../../src/lib/dates.js'
import { adCodeOf, experienceOfCode } from '../../src/lib/adCodes.js'
import { ApiError } from './http.js'
import { isIsoDate } from './admin/lists.js'
import { dashboard, listRows, monthReport, opsSummary, providerSummary, teamKpis } from './admin/handlers.js'
import { metaAds, metaAdsDaily } from './admin/meta-ads.js'
import { adAttribution, adsLeads, adsSummary } from './admin/attribution.js'
import { crmFunnel } from './admin/crmFunnel.js'
import { reviewsSummary } from './admin/reviews.js'
import { referralsBoard } from './admin/crmToday.js'
import { customerSegments } from './admin/customers.js'
import { campaignsOverview } from './admin/campaigns.js'
import { money } from './aiAssist.js'
import { todayInColombia } from './validate.js'
import { CHANGE_KINDS } from '../../src/admin/labels.js'
import { day, need, type CrabyCtx } from './craby.js'

/**
 * Copiloto · lo que muestra el resto del panel: anuncios de Meta con las ventas que se les atribuyen, leads de anuncios, el resumen del
 * negocio, el mes (metas y cierre), pagos, proveedores, embudo, postventa, referidos, campañas de WhatsApp, operación,
 * cotizaciones, novedades y grupos de clientes.
 *
 * Nada se consulta aparte: cada herramienta llama a la MISMA función que alimenta esa pantalla del panel, con la sesión de quien pregunta
 * (permisos y reglas de siempre). Las que en el panel son solo del administrador, a un asesor ni se le ofrecen. Todas son de solo lectura.
 */

type Row = Record<string, unknown>
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : 0)
const str = (v: unknown, n = 80): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')
const pct = (a: number, b: number, digits = 1): string => (b > 0 ? `${((a / b) * 100).toFixed(digits).replace('.', ',')} %` : '—')
const int = (n: number): string => Math.round(n).toLocaleString('es-CO')
const arr = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : [])
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {})
const params = (o: Record<string, string | number | undefined | null>): URLSearchParams => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  return p
}
const read = async <T = Row>(res: Promise<Response>): Promise<T> => (await (await res).json()) as T
const sum = (rows: Row[], k: string): number => rows.reduce((n, r) => n + num(r[k]), 0)
/** Un momento (timestamp) → su día en Colombia, AAAA-MM-DD. Un pago a las 7:36 p. m. del 21 es del 21, aunque en UTC ya sea el 22. */
const localDay = (ts: unknown): string => (typeof ts === 'string' && Number.isFinite(Date.parse(ts)) ? todayInColombia(Date.parse(ts)) : '')

/** Periodo pedido por el modelo: por defecto el mes en curso hasta hoy. `pastOnly`: no puede pasar de hoy (Meta y ventas). */
function period(c: CrabyCtx, from: unknown, to: unknown, opts: { maxDays?: number; pastOnly?: boolean } = {}): { from: string; to: string } {
  const max = opts.maxDays ?? 366
  const f = from === undefined || from === '' ? `${c.today.slice(0, 8)}01` : from
  need(typeof f === 'string' && isIsoDate(f), 'date_from debe ser una fecha AAAA-MM-DD.')
  const t = to === undefined || to === '' ? (f as string) > c.today ? (f as string) : c.today : to
  need(typeof t === 'string' && isIsoDate(t), 'date_to debe ser una fecha AAAA-MM-DD.')
  need((t as string) >= (f as string), 'date_to no puede ser antes de date_from.')
  if (opts.pastOnly) need((t as string) <= c.today, `Estos datos llegan hasta hoy (${c.today}): no hay futuros.`)
  need((t as string) <= addDaysISO(f as string, max), `El rango máximo es de ${max} días: consulta por partes.`)
  return { from: f as string, to: t as string }
}

function month(c: CrabyCtx, v: unknown): string {
  if (v === undefined || v === '') return c.today.slice(0, 7)
  need(typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v), 'month debe ser AAAA-MM (por ejemplo 2026-11).')
  return v as string
}

const DATES = {
  date_from: { type: 'string', description: 'Desde, AAAA-MM-DD (por defecto el 1.º del mes en curso).' },
  date_to: { type: 'string', description: 'Hasta, AAAA-MM-DD, incluido (por defecto hoy).' },
} as const

const label = (from: string, to: string) => (from === to ? day(from) : `del ${day(from)} al ${day(to)}`)

/* ============================== Anuncios ============================== */

interface MetaRow { campaign_id: string; campaign: string; adset_id: string; adset: string; ad_id: string; ad: string; spend: number; impressions: number; clicks: number; conversations: number }
interface MetaData { currency: string | null; totals: Row; ads: MetaRow[]; truncated: boolean }

const ORIGIN: Record<string, string> = { ad: 'anuncios', traffic: 'tráfico a Instagram', whatsapp: 'WhatsApp sin anuncio', call: 'llamada', web: 'web', other: 'otros' }
const STAGE: Record<string, string> = { frios: 'fríos', en_proceso: 'en proceso', calientes: 'calientes', cierre: 'cierre', rechazada: 'rechazada', basura: 'basura', otros: 'sin etapa' }

function metaError(e: unknown): string {
  const code = e instanceof ApiError ? e.code : ''
  if (code === 'meta_not_configured') return 'Meta Ads no está conectado al panel (faltan META_ACCESS_TOKEN y META_AD_ACCOUNT_ID en Vercel): no hay inversión ni métricas de Meta.'
  if (code === 'meta_token_invalid') return 'Meta rechazó la llave del panel (venció o perdió permisos): hay que renovar META_ACCESS_TOKEN. No hay métricas de Meta.'
  if (code === 'meta_rate_limited') return 'Meta pidió esperar (demasiadas consultas): intenta en unos minutos. No hay métricas de Meta ahora.'
  if (code === 'forbidden') return 'Solo el administrador ve los anuncios.'
  return 'Meta no respondió: no hay métricas de Meta ahora (no las inventes).'
}

/* ============================== Las herramientas ============================== */

export function buildInsightTools(c: CrabyCtx) {
  const s = c.session
  const admin = s.me.role === 'admin'
  const fmtMoney = (n: number, cur: string | null) => (!cur || cur === 'COP' ? money(n) : `${cur} ${n.toLocaleString('es-CO', { maximumFractionDigits: 2 })}`)

  const adsPerformance = betaTool({
    name: 'get_ads_performance',
    description:
      'Anuncios de Meta (Facebook e Instagram) de un periodo, lo mismo que «Anuncios» del panel: inversión, impresiones, clics, CTR, CPM, ' +
      'conversaciones de WhatsApp iniciadas y costo por conversación, agrupado por campaña, conjunto o anuncio; y las ventas que el panel le ' +
      'atribuye a cada anuncio por su código (PC-AD…), con ingresos, costo por venta y ROAS. También las ventas del periodo por origen. ' +
      'Por defecto, el mes en curso. Para «ayer» o «la semana pasada» pasa las fechas exactas.',
    inputSchema: {
      type: 'object',
      properties: {
        ...DATES,
        group_by: { type: 'string', enum: ['campaign', 'adset', 'ad'], description: 'Nivel: campaña (por defecto), conjunto o anuncio.' },
        daily: { type: 'boolean', description: 'Además, la inversión y las ventas día por día (máximo 31 días).' },
      },
      additionalProperties: false,
    },
    run: (input) => c.run('get_ads_performance', input, async () => {
      const r = period(c, input.date_from, input.date_to, { maxDays: 400, pastOnly: true })
      const by = input.group_by === 'adset' || input.group_by === 'ad' ? input.group_by : 'campaign'
      need(!input.daily || r.to <= addDaysISO(r.from, 30), 'El detalle por día es de máximo 31 días.')
      const p = params({ from: r.from, to: r.to })
      const [meta, attr, summary, daily] = await Promise.allSettled([
        read<MetaData>(metaAds(s, p)),
        read(adAttribution(s, p)),
        read(adsSummary(s, p)),
        input.daily ? read<{ days: string[]; ads: { spend: number[] }[] }>(metaAdsDaily(s, p)) : Promise.resolve(null),
      ])
      const out = [`Anuncios ${label(r.from, r.to)}:`]
      const codes = new Map<string, { leads: number; sales: number; revenue: number }>()
      if (attr.status === 'fulfilled') for (const x of arr(attr.value.by_code)) codes.set(str(x.code, 20), { leads: num(x.leads), sales: num(x.sales), revenue: num(x.revenue_cop) })
      let cur: string | null = null
      if (meta.status === 'fulfilled') {
        const m = meta.value
        cur = m.currency
        const tot = obj(m.totals)
        const spend = num(tot.spend)
        const fromAds = summary.status === 'fulfilled' ? obj(summary.value.from_ads) : {}
        const roas = cur === 'COP' && spend > 0 && num(fromAds.revenue_cop) ? ` · ROAS ${(num(fromAds.revenue_cop) / spend).toFixed(2).replace('.', ',')}` : ''
        out.push(
          `Meta: inversión ${fmtMoney(spend, cur)} · ${int(num(tot.impressions))} impresiones · alcance ${int(num(tot.reach))} · ${int(num(tot.clicks))} clics (CTR ${pct(num(tot.clicks), num(tot.impressions), 2)}) · ` +
          `CPM ${fmtMoney(num(tot.impressions) ? (spend / num(tot.impressions)) * 1000 : 0, cur)} · ${int(num(tot.conversations))} conversaciones (${num(tot.conversations) ? fmtMoney(spend / num(tot.conversations), cur) : '—'} c/u)${roas}.`,
        )
        if (cur && cur !== 'COP') out.push(`(La cuenta de Meta está en ${cur}; las ventas del panel están en COP: no se calcula ROAS mezclando monedas.)`)
        const groups = new Map<string, { name: string; parent: string; spend: number; impressions: number; clicks: number; conversations: number; codes: Set<string> }>()
        for (const a of m.ads ?? []) {
          const key = by === 'ad' ? a.ad_id : by === 'adset' ? a.adset_id : a.campaign_id
          const g = groups.get(key) ?? { name: by === 'ad' ? a.ad : by === 'adset' ? a.adset : a.campaign, parent: by === 'ad' ? `${a.campaign} › ${a.adset}` : by === 'adset' ? a.campaign : '', spend: 0, impressions: 0, clicks: 0, conversations: 0, codes: new Set<string>() }
          g.spend += num(a.spend)
          g.impressions += num(a.impressions)
          g.clicks += num(a.clicks)
          g.conversations += num(a.conversations)
          const code = adCodeOf(a.ad)
          if (code) g.codes.add(code)
          groups.set(key, g)
        }
        const rows = [...groups.values()].sort((a, b) => b.spend - a.spend)
        out.push(`Por ${by === 'ad' ? 'anuncio' : by === 'adset' ? 'conjunto' : 'campaña'} (de mayor a menor inversión):`)
        for (const g of rows.slice(0, 25)) {
          const att = [...g.codes].reduce((t, k) => {
            const v = codes.get(k)
            return v ? { sales: t.sales + v.sales, revenue: t.revenue + v.revenue, leads: t.leads + v.leads } : t
          }, { sales: 0, revenue: 0, leads: 0 })
          const sold = g.codes.size
            ? ` · ${att.leads} leads con código, ${att.sales} ventas atribuidas por ${money(att.revenue)}${att.sales ? ` (costo por venta ${fmtMoney(g.spend / att.sales, cur)})` : ''}${cur === 'COP' && g.spend > 0 && att.revenue ? `, ROAS ${(att.revenue / g.spend).toFixed(2).replace('.', ',')}` : ''}`
            : ' · sin código PC-AD en el nombre (no se le pueden atribuir ventas)'
          out.push(`- ${str(g.name, 70)}${g.parent ? ` (${str(g.parent, 70)})` : ''}${by === 'ad' && g.codes.size ? ` [${[...g.codes].join(', ')}${experienceOfCode([...g.codes][0]) ? `, ${experienceOfCode([...g.codes][0])}` : ''}]` : ''}: ` +
            `${fmtMoney(g.spend, cur)} · ${int(g.impressions)} impr · CTR ${pct(g.clicks, g.impressions, 2)} · ${int(g.conversations)} conv (${g.conversations ? fmtMoney(g.spend / g.conversations, cur) : '—'} c/u)${sold}`)
        }
        if (rows.length > 25) out.push(`… y ${rows.length - 25} más con menos inversión.`)
        if (m.truncated) out.push('(Meta devolvió demasiadas filas: el detalle puede estar incompleto.)')
        const seen = new Set(rows.flatMap((g) => [...g.codes]))
        const orphan = [...codes.entries()].filter(([k, v]) => !seen.has(k) && v.sales > 0)
        if (orphan.length) out.push(`Ventas atribuidas a códigos sin inversión en este periodo (anuncios apagados o renombrados): ${orphan.map(([k, v]) => `${k} ${v.sales} ventas ${money(v.revenue)}`).join('; ')}.`)
      } else {
        out.push(metaError(meta.reason))
        if (codes.size) out.push('Ventas atribuidas por código de anuncio (del panel):', ...[...codes.entries()].sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 20).map(([k, v]) => `- ${k}: ${v.leads} leads, ${v.sales} ventas, ${money(v.revenue)}`))
      }
      if (summary.status === 'fulfilled') {
        const v = summary.value
        const sales = obj(v.sales)
        const fromAds = obj(v.from_ads)
        out.push(`Ventas del panel en el periodo (por fecha de venta): ${int(num(sales.count))} por ${money(num(sales.revenue_cop))}; de anuncios ${int(num(fromAds.count))} por ${money(num(fromAds.revenue_cop))} (${pct(num(fromAds.revenue_cop), num(sales.revenue_cop), 0)} de los ingresos).`)
        const origins = arr(v.by_origin).filter((o) => num(o.sales))
        if (origins.length) out.push(`Por origen: ${origins.map((o) => `${ORIGIN[str(o.origin, 20)] ?? str(o.origin, 20)} ${num(o.sales)} (${money(num(o.revenue_cop))})`).join(' · ')}.`)
      }
      if (attr.status === 'fulfilled') {
        const a = attr.value
        const un = obj(a.unattributed)
        const att = obj(a.attributable)
        const ok = obj(a.attributed)
        if (num(att.count)) out.push(`Atribución: ${num(ok.count)} de ${num(att.count)} ventas atribuibles tienen anuncio (${pct(num(ok.count), num(att.count), 0)}); sin atribuir: ${num(un.no_lead)} sin lead en Superchat, ${num(un.no_code)} sin código, ${num(un.no_phone)} sin celular, ${num(un.late)} tardías.`)
        // Ventas que no vienen de anuncios pero tienen su «Origen del Lead» anotado en Superchat (Web 2, Instagram…).
        const byOrigin = arr(a.by_origin).filter((o) => num(o.sales))
        if (byOrigin.length) out.push(`Ventas sin anuncio con origen anotado en Superchat: ${byOrigin.map((o) => `${str(o.origin, 60)} ${num(o.sales)} (${money(num(o.revenue_cop))})`).join(' · ')}.`)
      }
      if (daily.status === 'fulfilled' && daily.value) {
        const d = daily.value
        const salesByDay = new Map(summary.status === 'fulfilled' ? arr(summary.value.by_day).map((x) => [str(x.day, 10), x] as const) : [])
        out.push('Día por día (inversión en Meta · ventas del panel):')
        d.days.forEach((dd, i) => {
          const spend = d.ads.reduce((n, a) => n + num(a.spend[i]), 0)
          const sd = salesByDay.get(dd)
          out.push(`- ${day(dd)}: ${fmtMoney(spend, cur)} · ${num(sd?.sales)} ventas ${money(num(sd?.revenue_cop))}`)
        })
      } else if (daily.status === 'rejected') out.push(`(Sin detalle por día: ${metaError(daily.reason)})`)
      return out.join('\n')
    }),
  })

  const adsLeadsTool = betaTool({
    name: 'get_ads_leads',
    description:
      'Clientes potenciales que llegaron por WhatsApp en un periodo (sincronizados de Superchat): cuántos por día y por código de anuncio ' +
      '(PC-AD…, Web u Otro), en qué etapa van (fríos, en proceso, calientes, cierre, rechazada, basura) y cuántas ventas salieron de ellos.',
    inputSchema: { type: 'object', properties: { ...DATES }, additionalProperties: false },
    run: (input) => c.run('get_ads_leads', input, async () => {
      const r = period(c, input.date_from, input.date_to, { maxDays: 400, pastOnly: true })
      const d = await read(adsLeads(s, params({ from: r.from, to: r.to })))
      const closed = obj(d.closed)
      const byOrigin = arr(d.by_origin).sort((a, b) => num(b.leads) - num(a.leads))
      const os = arr(d.by_origin_stage)
      const hot = (o: string) => os.filter((x) => x.origin === o && (x.stage === 'calientes' || x.stage === 'cierre')).reduce((n, x) => n + num(x.leads), 0)
      const days = arr(d.by_day)
      return [
        `Leads ${label(r.from, r.to)}: ${num(d.total)} (${num(d.with_code)} con código de anuncio; etapa conocida en ${num(d.stage_known)}).`,
        `Por etapa: ${arr(d.by_stage).map((x) => `${STAGE[str(x.stage, 20)] ?? str(x.stage, 20)} ${num(x.leads)}`).join(' · ') || 'sin datos'}.`,
        'Por origen (de más a menos leads):',
        ...byOrigin.slice(0, 15).map((o) => `- ${str(o.origin, 30)}: ${num(o.leads)} leads, ${hot(str(o.origin, 30))} calientes o en cierre`),
        `Ventas cerradas en el periodo: ${num(closed.sales)} (${num(closed.from_period_leads)} de leads de este periodo, ${num(closed.from_earlier_leads)} de leads anteriores, ${num(closed.without_lead)} sin lead).`,
        days.length && days.length <= 31 ? `Por día: ${days.map((x) => `${str(x.day, 10).slice(5)} ${num(x.leads)}`).join(', ')}.` : '',
      ].filter(Boolean).join('\n')
    }),
  })

  /* ---------------------------- Negocio ---------------------------- */

  const business = betaTool({
    name: 'get_business_report',
    description:
      'Resumen del negocio de un periodo (lo mismo que «Resumen» del panel): reservas nuevas, confirmadas, pendientes, canceladas y ' +
      'reprogramadas, pasajeros, ventas brutas, descuentos y netas; lo recibido, reembolsos, saldo por cobrar, pagos por verificar y comisiones; ' +
      'por producto, proveedor, asesor y origen; y las alertas del panel. basis: created = por fecha de venta (por defecto), activity = por fecha de la actividad.',
    inputSchema: {
      type: 'object',
      properties: { ...DATES, basis: { type: 'string', enum: ['created', 'activity'], description: 'Por fecha de venta (created) o de la actividad (activity).' } },
      additionalProperties: false,
    },
    run: (input) => c.run('get_business_report', input, async () => {
      const r = period(c, input.date_from, input.date_to, { maxDays: 400 })
      const basis = input.basis === 'activity' ? 'activity' : 'created'
      const d = await read(dashboard(s, params({ from: r.from, to: r.to, basis })))
      const k = obj(d.commercial)
      const f = obj(d.financial)
      const a = obj(d.alerts)
      return [
        `Negocio ${label(r.from, r.to)} (${basis === 'created' ? 'por fecha de venta' : 'por fecha de la actividad'}):`,
        `Reservas: ${num(k.bookings_total)} (${num(k.bookings_new)} nuevas) · confirmadas ${num(k.confirmed)} · pendientes de pago ${num(k.pending)} · canceladas ${num(k.cancelled)} · abandonadas ${num(k.abandoned)} · reprogramadas ${num(k.rescheduled)} · ${num(k.passengers)} pasajeros.`,
        `Ventas: brutas ${money(num(k.gross_sales_cop))}, descuentos ${money(num(k.discounts_cop))}, netas ${money(num(k.net_sales_cop))}.`,
        `Dinero: recibido en el periodo ${money(num(f.received_in_range_cop))}, reembolsos ${money(num(f.refunds_in_range_cop))}, cobrado de estas reservas ${money(num(f.collected_on_these_bookings_cop))}, saldo por cobrar ${money(num(f.balance_pending_cop))}, ` +
          `${num(f.unverified_n)} pagos por verificar (${money(num(f.unverified_cop))}).`,
        `Comisiones de proveedores: generadas ${money(num(f.commission_generated_cop))}, pagadas ${money(num(f.commission_paid_cop))}, en liquidación ${money(num(f.commission_in_settlement_cop))}, pendientes ${money(num(f.commission_pending_cop))}.`,
        `Por producto: ${arr(d.by_experience).sort((x, y) => num(y.sales_cop) - num(x.sales_cop)).slice(0, 10).map((x) => `${str(x.experience_id, 30) || 'otro'} ${num(x.bookings)} reservas, ${num(x.passengers)} pax, ${money(num(x.sales_cop))}`).join(' · ') || 'sin ventas'}.`,
        `Por asesor: ${arr(d.by_advisor).sort((x, y) => num(y.sales_cop) - num(x.sales_cop)).slice(0, 10).map((x) => `${str(x.advisor_name, 40) || 'web / sin asesor'} ${num(x.bookings)} (${money(num(x.sales_cop))})`).join(' · ') || '—'}.`,
        `Por proveedor: ${arr(d.by_provider).sort((x, y) => num(y.sales_cop) - num(x.sales_cop)).slice(0, 10).map((x) => `${str(x.provider_name, 40) || 'sin proveedor'} ${num(x.bookings)} (${money(num(x.sales_cop))}, comisión ${money(num(x.commission_cop))})`).join(' · ') || '—'}.`,
        `Por origen: ${arr(d.by_origin).map((x) => `${str(x.origin, 30) || 'otro'} ${num(x.bookings)} (${money(num(x.sales_cop))})`).join(' · ') || '—'}.`,
        `Alertas: ${num(a.pending_changes)} novedades por aprobar · ${num(a.pending_verification)} pagos por verificar · ${num(a.attendance_pending_past)} asistencias sin marcar de días pasados · ` +
          `${num(a.pending_payment_links)} enlaces de pago sin pagar · ${num(a.confirmed_without_provider)} confirmadas sin proveedor · ${num(a.provider_without_rule)} proveedores sin regla de comisión · ${num(a.integration_errors)} errores de integración.`,
      ].join('\n')
    }),
  })

  const monthTool = betaTool({
    name: 'get_month_overview',
    description:
      'Un mes completo: ventas del equipo frente a la meta y frente al mismo punto del mes anterior, por asesor y por día (Metas); y el cierre ' +
      'del mes: actividades, asistencia, no llegaron, cancelaciones, reprogramaciones, dinero recibido (por nosotros y por proveedores), ' +
      'reembolsos, comisiones y lo que falta revisar antes de cerrarlo. Por defecto, el mes en curso.',
    inputSchema: { type: 'object', properties: { month: { type: 'string', description: 'AAAA-MM (por defecto el mes en curso).' } }, additionalProperties: false },
    run: (input) => c.run('get_month_overview', input, async () => {
      const m = month(c, input.month)
      const [kpi, close] = await Promise.all([read(teamKpis(s, params({ month: m }))), read(monthReport(s, params({ period: m }), 'month_report'))])
      const team = obj(kpi.team)
      const prev = obj(kpi.previous)
      const goal = kpi.goal ? obj(kpi.goal) : null
      const t = obj(close.totals)
      const b = obj(close.blockers)
      const w = obj(close.warnings)
      const daily = arr(kpi.daily).filter((x) => num(x.sales_cop) || num(x.bookings))
      return [
        `Mes ${m} (día ${num(kpi.days_elapsed)} de ${num(kpi.days_in_month)}${kpi.is_future ? ', mes futuro' : ''}):`,
        `Ventas del equipo: ${money(num(team.sales_cop))} en ${num(team.bookings)} reservas (${num(team.passengers)} pax)${goal ? `; meta ${money(num(goal.sales_cop))} (${pct(num(team.sales_cop), num(goal.sales_cop), 0)})` : '; sin meta del mes'}. ` +
          `Mes anterior al mismo punto${prev.until ? ` (hasta ${day(prev.until)})` : ''}: ${money(num(prev.sales_cop))} en ${num(prev.bookings)} reservas (${num(prev.sales_cop) ? `${num(team.sales_cop) >= num(prev.sales_cop) ? '+' : ''}${pct(num(team.sales_cop) - num(prev.sales_cop), num(prev.sales_cop), 0)}` : '—'}).`,
        `Por asesor: ${arr(kpi.by_advisor).map((x) => `${str(x.name, 40)} ${money(num(x.sales_cop))} (${num(x.bookings)})`).join(' · ') || '—'}.`,
        daily.length ? `Por día: ${daily.slice(-31).map((x) => `${str(x.day, 10).slice(8)}: ${money(num(x.sales_cop))}`).join(', ')}.` : '',
        `Cierre: ventas creadas ${num(t.sales_created_n)} por ${money(num(t.sales_created_cop))} · actividades ${num(t.activities_n)} (${num(t.activities_pax)} pax), llegaron ${num(t.attended_n)}, no llegaron ${num(t.no_show_n)}, canceladas ${num(t.cancellations_n)}, reprogramadas ${num(t.reschedules_n)}.`,
        `Dinero del mes: entró ${money(num(t.cash_in_cop))} (a nosotros ${money(num(t.cash_in_us_cop))}, a proveedores ${money(num(t.cash_in_provider_cop))}), reembolsos ${money(num(t.cash_refunds_cop))}, neto ${money(num(t.cash_net_cop))}; saldo por cobrar ${money(num(t.balance_pending_cop))}; ` +
          `comisiones generadas ${money(num(t.commissions_generated_cop))}, pendientes ${money(num(t.commissions_pending_cop))}, pagadas ${money(num(t.commissions_paid_cop))}.`,
        `Por producto: ${arr(close.by_experience).map((x) => `${str(x.experience_id, 30) || 'otro'} ${num(x.sales_n)} ventas (${money(num(x.sales_cop))}), ${num(x.activities_n)} actividades`).join(' · ') || '—'}.`,
        `Antes de cerrar falta: ${num(b.payments_pending_verification)} pagos por verificar, ${num(b.changes_pending_approval)} novedades por aprobar` +
          `; avisos: ${num(w.attendance_pending)} asistencias sin marcar, ${num(w.sales_without_provider)} ventas sin proveedor, ${num(w.overpaid)} pagadas de más, ${num(w.online_amount_differs)} pagos en línea con monto distinto, ${num(w.integration_errors_open)} errores de integración.`,
      ].filter(Boolean).join('\n')
    }),
  })

  const PAY_ST: Record<string, string> = { approved: 'aprobado', pending_verification: 'por verificar', rejected: 'rechazado', initiated: 'iniciado', expired: 'vencido' }
  const PAY_KIND: Record<string, string> = { online: 'en línea (Bold)', manual: 'manual', refund: 'reembolso' }
  const payments = betaTool({
    name: 'get_payments',
    description:
      'Pagos registrados (Pagos del panel): en línea (Bold), manuales y reembolsos, con estado, monto, medio, quién lo recibió (nosotros o el ' +
      'proveedor), quién lo reportó y de qué reserva, con el id de cada pago (para verify_payment o set_payment_received_by). Para «pagos por verificar» usa ' +
      'status=pending_verification. Fechas por cuándo ocurrió el pago (hora de Colombia).',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['approved', 'pending_verification', 'rejected', 'initiated', 'expired'] },
        kind: { type: 'string', enum: ['online', 'manual', 'refund'] },
        ...DATES,
      },
      additionalProperties: false,
    },
    run: (input) => c.run('get_payments', input, async () => {
      const r = input.date_from || input.date_to ? period(c, input.date_from, input.date_to, { maxDays: 400 }) : null
      need(!input.status || PAY_ST[input.status as string], 'status no válido.')
      need(!input.kind || PAY_KIND[input.kind as string], 'kind no válido.')
      const res = await listRows(s, 'payments', params({ status: input.status as string, kind: input.kind as string, from: r?.from, to: r?.to, size: 50, sort: 'occurred.desc' }))
      if (!res.rows.length) return 'No hay pagos con esos filtros.'
      const total = sum(res.rows, 'amount_cop')
      return [
        `${res.total} pagos${input.status ? ` ${PAY_ST[input.status as string]}` : ''}${input.kind ? ` (${PAY_KIND[input.kind as string]})` : ''}${r ? ` ${label(r.from, r.to)}` : ''}; los ${res.rows.length} más recientes suman ${money(total)}:`,
        ...res.rows.map((p) => {
          const bk = obj(p.booking)
          return `- id ${str(p.id, 40)} · ${day(localDay(p.occurred_at))} · ${money(num(p.amount_cop))} · ${PAY_KIND[str(p.kind, 20)] ?? str(p.kind, 20)} · ${PAY_ST[str(p.status, 30)] ?? str(p.status, 30)}${p.method ? ` · ${str(p.method, 20)}` : ''}` +
            `${p.received_by === 'provider' ? ' · lo recibió el proveedor' : p.received_by === 'owner' ? ' · lo recibió el dueño de la embarcación' : ''} · ${str(bk.holder_name, 50) || 'sin reserva'}${bk.experience_id ? ` (${str(bk.experience_id, 20)} ${day(bk.date).split(' (')[0]})` : ''}` +
            `${p.reported_by_name ? ` · reportó ${str(p.reported_by_name, 30)}` : ''}${p.booking_id ? ` · reserva ${str(p.booking_id, 40)}` : ''}${p.note ? ` · nota: ${str(p.note, 80)}` : ''}`
        }),
      ].join('\n')
    }),
  })

  const providers = betaTool({
    name: 'get_providers_balance',
    description:
      'Proveedores en un periodo (por fecha de la actividad): reservas, pasajeros, ventas, comisión generada, pagada y pendiente, ajustes, lo ' +
      'liquidado, lo que el proveedor cobró directamente y el saldo neto que se debe HOY (a favor o en contra).',
    inputSchema: { type: 'object', properties: { ...DATES }, additionalProperties: false },
    run: (input) => c.run('get_providers_balance', input, async () => {
      const r = period(c, input.date_from, input.date_to, { maxDays: 400 })
      const rows = arr(await read<unknown>(providerSummary(s, params({ from: r.from, to: r.to })))).filter((x) => num(x.bookings) || num(x.net_owed_now_cop))
      if (!rows.length) return `Ningún proveedor tuvo actividades ${label(r.from, r.to)}.`
      return [
        `Proveedores ${label(r.from, r.to)} (por fecha de la actividad):`,
        ...rows.sort((a, b) => num(b.sales_cop) - num(a.sales_cop)).map((x) =>
          `- ${str(x.name, 50)}${x.active === false ? ' (inactivo)' : ''}: ${num(x.bookings)} reservas, ${num(x.passengers)} pax, ventas ${money(num(x.sales_cop))} · comisión generada ${money(num(x.commission_generated_cop))}, ` +
          `pagada ${money(num(x.commission_paid_cop))}, pendiente ${money(num(x.commission_pending_cop))} · cobró directo ${money(num(x.provider_collected_cop))} · saldo neto hoy ${money(num(x.net_owed_now_cop))}`),
      ].join('\n')
    }),
  })

  /* ---------------------------- CRM ---------------------------- */

  const funnel = betaTool({
    name: 'get_sales_funnel',
    description:
      'Embudo comercial de un periodo: potenciales (creados, contactados, cotizados, ganados, perdidos y por qué, días para ganar), ' +
      'cotizaciones (creadas, enviadas, vistas, vendidas, vencidas, valor), reservas web sin pagar y su tiempo de respuesta, venta cruzada, y ' +
      'el desempeño de cada asesor (ventas, cotizaciones, conversión, tiempo de respuesta, pendientes).',
    inputSchema: { type: 'object', properties: { ...DATES }, additionalProperties: false },
    run: (input) => c.run('get_sales_funnel', input, async () => {
      const r = period(c, input.date_from, input.date_to, { maxDays: 400 })
      const d = await read(crmFunnel(s, params({ from: r.from, to: r.to })))
      const pr = obj(d.prospects)
      const q = obj(d.quotes)
      const l = obj(d.leads)
      const w = obj(d.web_sales)
      const x = obj(d.cross_sell)
      const pend = obj(d.pending)
      const lost = Object.entries(obj(pr.lost_reasons)).map(([k, v]) => `${k} ${num(v)}`).join(', ')
      return [
        `Embudo ${label(r.from, r.to)}:`,
        `Potenciales: ${num(pr.created)} creados → ${num(pr.contacted)} contactados → ${num(pr.quoted)} cotizados → ${num(pr.won)} ganados (${pct(num(pr.won), num(pr.created), 0)}); ${num(pr.lost)} perdidos${lost ? ` (${lost})` : ''}; ${num(pr.open)} abiertos; ${pr.days_to_win !== null && pr.days_to_win !== undefined ? `${num(pr.days_to_win)} días en promedio para ganar` : ''}.`,
        `Cotizaciones: ${num(q.created)} creadas (${money(num(q.value_cop))}), ${num(q.sent)} enviadas, ${num(q.viewed)} vistas, ${num(q.sold)} vendidas (${money(num(q.sold_cop))}, ${pct(num(q.sold), num(q.created), 0)}), ${num(q.expired)} vencidas, ${num(q.cancelled)} anuladas, ${num(q.open)} abiertas.`,
        `Reservas web sin pagar: ${num(l.created)} → ${num(l.contacted)} contactadas → ${num(l.paid)} pagaron; respuesta promedio ${l.response_minutes ? `${num(l.response_minutes)} min` : '—'}. Ventas web: ${num(w.sales)} (${money(num(w.sales_cop))}).`,
        `Venta cruzada automática: ${num(x.sent)} enviadas, ${num(x.replied)} respondieron, ${num(x.sales)} ventas (${money(num(x.sales_cop))}).`,
        `Ahora mismo: ${num(pend.unowned)} potenciales sin dueño y ${num(pend.overdue)} con seguimiento atrasado.`,
        'Por asesor:',
        ...arr(d.by_advisor).map((a) => `- ${str(a.name, 40)}: ${num(a.sales)} ventas (${money(num(a.sales_cop))}) · ${num(a.quotes)} cotizaciones, ${num(a.quotes_sent)} enviadas, ${num(a.quotes_sold)} vendidas · ${num(a.prospects_won)} potenciales ganados · ` +
          `${num(a.leads_contacted)} leads contactados${a.response_minutes ? ` (responde en ${num(a.response_minutes)} min)` : ''} · ${num(a.open_owned)} abiertos, ${num(a.overdue)} atrasados`),
      ].join('\n')
    }),
  })

  const reviews = betaTool({
    name: 'get_reviews',
    description:
      'Postventa: encuestas enviadas, abiertas y respondidas en un periodo, calificación promedio y distribución de 1 a 5 estrellas, por plan y por ' +
      'proveedor, cuántos dejaron reseña en Google, los últimos comentarios y las calificaciones bajas que siguen sin resolver (con su id, para resolve_review).',
    inputSchema: { type: 'object', properties: { ...DATES }, additionalProperties: false },
    run: (input) => c.run('get_reviews', input, async () => {
      const r = period(c, input.date_from, input.date_to, { maxDays: 400 })
      const d = await read(reviewsSummary(s, params({ from: r.from, to: r.to })))
      const k = obj(d.kpis)
      const dist = obj(d.distribution)
      return [
        `Postventa ${label(r.from, r.to)}: ${num(k.sent)} encuestas enviadas (${num(k.failed)} fallaron), ${num(k.opened)} abiertas, ${num(k.answered)} respondidas (${pct(num(k.answered), num(k.sent), 0)}); promedio ${k.avg ? num(k.avg).toFixed(2).replace('.', ',') : '—'} ★; ${num(k.google)} fueron a Google; ${num(k.low)} bajas.`,
        `Estrellas: ${[5, 4, 3, 2, 1].map((n) => `${n}★ ${num(dist[String(n)])}`).join(' · ')}.`,
        `Por plan: ${arr(d.by_plan).map((x) => `${str(x.plan, 40)} ${num(x.avg).toFixed(1).replace('.', ',')}★ (${num(x.answers)})`).join(' · ') || '—'}.`,
        `Por proveedor: ${arr(d.by_provider).map((x) => `${str(x.provider, 40)} ${num(x.avg).toFixed(1).replace('.', ',')}★ (${num(x.answers)})`).join(' · ') || '—'}.`,
        arr(d.pending).length ? 'Calificaciones bajas sin resolver:' : '',
        ...arr(d.pending).slice(0, 10).map((x) => `- id ${str(x.id, 40)} · ${num(x.rating)}★ ${str(x.name, 40)} (${str(x.plans, 60)}${x.visit_date ? `, ${day(x.visit_date).split(' (')[0]}` : ''}${x.advisor ? `, asesor ${str(x.advisor, 30)}` : ''}): «${str(x.comment, 200)}»`),
        arr(d.comments).length ? 'Últimos comentarios:' : '',
        ...arr(d.comments).slice(0, 8).map((x) => `- ${num(x.rating)}★ ${str(x.name, 40)} (${str(x.plans, 60)}): «${str(x.comment, 200)}»`),
      ].filter(Boolean).join('\n')
    }),
  })

  const referrals = betaTool({
    name: 'get_referrals',
    description: 'Programa de referidos: si está encendido y sus condiciones, códigos activos, amigos que compraron, ventas que trajeron, recompensas por pagar y pagadas, y los mejores referidores.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (input) => c.run('get_referrals', input, async () => {
      const d = await read(referralsBoard(s))
      const st = obj(d.settings)
      const t = obj(d.totals)
      const top = arr(d.codes).filter((x) => num(x.friends)).sort((a, b) => num(b.sold_cop) - num(a.sold_cop)).slice(0, 10)
      const toPay = arr(d.referrals).filter((x) => x.status === 'earned').slice(0, 10)
      return [
        `Referidos ${st.enabled ? 'encendidos' : 'APAGADOS'}: el amigo tiene ${num(st.friend_percent)} % de descuento y quien refiere gana ${money(num(st.reward_cop))}.`,
        `${num(t.codes)} códigos (${num(t.codes_review)} por revisar) · ${num(t.friends)} amigos compraron · ventas ${money(num(t.sold_cop))} · ${num(t.pending)} pendientes de su viaje · ${num(t.to_pay)} recompensas por pagar (${money(num(t.to_pay_cop))}) · pagado ${money(num(t.paid_cop))} · ${num(t.open_quotes)} cotizaciones abiertas con código.`,
        top.length ? 'Mejores referidores:' : '',
        ...top.map((x) => `- ${str(x.name, 40)} (${str(x.code, 20)}): ${num(x.friends)} amigos, ${money(num(x.sold_cop))}, por pagar ${money(num(x.to_pay_cop))}`),
        toPay.length ? 'Por pagar:' : '',
        ...toPay.map((x) => `- ${str(x.referrer, 40)} por ${str(x.friend, 40)} (${str(x.plans, 50)}): ${money(num(x.reward_cop))}`),
      ].filter(Boolean).join('\n')
    }),
  })

  const campaigns = betaTool({
    name: 'get_whatsapp_campaigns',
    description:
      'Campañas masivas de WhatsApp (Campañas del panel): cada campaña con su plantilla, estado y resultados (enviados, entregados, leídos, ' +
      'respondieron, clics, fallidos), los topes de envío y lo usado hoy y en el mes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (input) => c.run('get_whatsapp_campaigns', input, async () => {
      const d = await read(campaignsOverview(s))
      const st = obj(d.settings)
      const u = obj(d.usage)
      const list = arr(d.campaigns).slice(0, 12)
      return [
        `Campañas ${st.enabled ? 'encendidas' : 'apagadas'} · tope ${num(st.daily_cap)} al día y ${num(st.monthly_cap)} al mes · usado hoy ${num(u.today)}, este mes ${num(u.month)} (${num(u.month_delivered)} entregados).`,
        list.length ? 'Campañas (las más recientes):' : 'No hay campañas.',
        ...list.map((x) => {
          const k = obj(x.stats)
          return `- ${str(x.name, 60)} · ${str(x.status, 20)} · plantilla ${str(x.template_name, 40)} · ${num(k.total || x.total)} contactos: ${num(k.sent)} enviados, ${num(k.delivered)} entregados (${pct(num(k.delivered), num(k.sent), 0)}), ` +
            `${num(k.read)} leídos, ${num(k.replied)} respondieron (${pct(num(k.replied), num(k.delivered), 1)}), ${num(k.clicked)} clics, ${num(k.failed)} fallidos${x.started_at ? ` · empezó ${str(x.started_at, 10)}` : ''}${x.paused_reason ? ` · pausada: ${str(x.paused_reason, 60)}` : ''}`
        }),
      ].join('\n')
    }),
  })

  /* ---------------------------- Para todos (administrador y asesores) ---------------------------- */

  const ops = betaTool({
    name: 'get_operations_summary',
    description:
      'La operación de hoy y los próximos 7 días (lo mismo que «Operación» del panel): reservas y pasajeros, asistencias sin marcar de días ' +
      'pasados, reservas con novedades pendientes y lo que falta por cobrar (con las reservas que deben saldo, empezando por las más próximas).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (input) => c.run('get_operations_summary', input, async () => {
      const d = await read(opsSummary(s))
      const owing = arr(d.to_collect)
      for (const b of owing.slice(0, 15)) {
        const id = str(b.id, 40)
        c.card({ kind: 'reserva', id, title: `${str(b.holder_name, 60) || 'Sin nombre'} · ${str(b.plan_name, 50) || str(b.experience_id, 30)}`, subtitle: `${day(b.date).split(' (')[0]} · ${num(b.pax)} pers`, badge: `Saldo ${money(num(b.balance_due_cop))}`, tone: num(b.paid_cop) ? 'warn' : 'danger', href: c.bookingHref(id) })
      }
      return [
        `Hoy ${day(c.today)}: ${num(d.today_n)} reservas, ${num(d.today_pax)} pasajeros. Próximos 7 días: ${num(d.next7_n)} reservas, ${num(d.next7_pax)} pasajeros.`,
        `${num(d.attendance_pending_past)} asistencias sin marcar de días pasados · ${num(d.with_pending_changes)} reservas con novedades pendientes.`,
        d.to_collect_n !== null && d.to_collect_n !== undefined ? `Por cobrar: ${num(d.to_collect_n)} reservas, ${money(num(d.to_collect_cop))} (de hoy: ${money(num(d.today_to_collect_cop))}).` : '',
        owing.length ? 'Las que deben saldo (las más próximas primero):' : '',
        ...owing.slice(0, 15).map((b) => `- id ${str(b.id, 40)} · ${day(b.date)}${b.start_time ? ` ${str(b.start_time, 5)}` : ''} · ${str(b.plan_name, 50) || str(b.experience_id, 30)} · ${str(b.holder_name, 50)}${b.holder_phone ? ` · cel ${str(b.holder_phone, 20)}` : ''} · ` +
          `${num(b.pax)} pers · saldo ${money(num(b.balance_due_cop))} de ${money(num(b.payable_cop))}${b.provider_name ? ` · ${str(b.provider_name, 30)}` : ''}`),
      ].filter(Boolean).join('\n')
    }),
  })

  const QST: Record<string, string> = { open: 'abiertas', expired: 'vencidas sin vender', paid: 'pagadas en línea sin confirmar', sold: 'vendidas', cancelled: 'anuladas' }
  const quotes = betaTool({
    name: 'list_quotes',
    description:
      'Lista de cotizaciones por estado: open (vigentes), expired (vencidas sin vender), paid (el cliente pagó en línea y falta confirmar), ' +
      `sold o cancelled. Con número, cliente, total, vigencia, si la envió y cuántas veces la vio el cliente.${admin ? ' mine=true: solo las tuyas.' : ' Son las que ves en el panel.'}`,
    inputSchema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['open', 'expired', 'paid', 'sold', 'cancelled'] }, mine: { type: 'boolean' } },
      required: ['status'],
      additionalProperties: false,
    },
    run: (input) => c.run('list_quotes', input, async () => {
      need(QST[input.status as string], 'status debe ser open, expired, paid, sold o cancelled.')
      const res = await listRows(s, 'quotes', params({ status: input.status as string, mine: input.mine ? '1' : undefined, size: 25, sort: input.status === 'open' ? 'valid_until.asc' : 'created_at.desc' }))
      if (!res.rows.length) return `No hay cotizaciones ${QST[input.status as string]}.`
      return [
        `${res.total} cotizaciones ${QST[input.status as string]} (muestro ${res.rows.length}, total ${money(sum(res.rows, 'total_cop'))}):`,
        ...res.rows.map((q) => {
          const id = str(q.id, 40)
          const code = `COT-${String(num(q.number)).padStart(4, '0')}`
          c.card({ kind: 'cotizacion', id, title: `${code} · ${str(q.first_name, 40)} ${str(q.last_name, 40)}`.trim(), subtitle: `${money(num(q.total_cop))} · ${QST[input.status as string]}`, tone: input.status === 'expired' ? 'warn' : 'info', href: `#/admin/cotizaciones/${id}` })
          const items = arr(q.items).map((i) => `${str(i.name, 40)}${i.date ? ` ${day(i.date).split(' (')[0]}` : ''}`).slice(0, 3).join(', ')
          return `- id ${id} · ${code} · ${str(q.first_name, 40)} ${str(q.last_name, 40)} · ${money(num(q.total_cop))} · vence ${day(q.valid_until)} · ${q.sent_at ? 'enviada' : 'sin enviar'}` +
            `${num(q.views) ? ` · la vio ${num(q.views)} veces (última ${str(q.last_viewed_at, 16).replace('T', ' ')})` : ' · no la ha abierto'}${items ? ` · ${items}` : ''}${q.created_by_name ? ` · de ${str(q.created_by_name, 30)}` : ''}`
        }),
      ].join('\n')
    }),
  })

  const CHG: Record<string, string> = { pending: 'por aprobar', approved: 'aprobadas', rejected: 'rechazadas' }
  const changes = betaTool({
    name: 'get_pending_changes',
    description: 'Novedades de reservas (reprogramaciones, cambios de producto o cancelaciones reportadas), con el id de cada una (para decide_change): por defecto las que esperan aprobación del administrador.',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['pending', 'approved', 'rejected'] } }, additionalProperties: false },
    run: (input) => c.run('get_pending_changes', input, async () => {
      const st = input.status === 'approved' || input.status === 'rejected' ? input.status : 'pending'
      const res = await listRows(s, 'changes', params({ status: st, size: 30 }))
      if (!res.rows.length) return `No hay novedades ${CHG[st]}.`
      return [
        `${res.total} novedades ${CHG[st]}:`,
        ...res.rows.map((x) => `- id ${str(x.id, 40)} · ${str(x.holder_name, 50)} · ${str(x.experience_id, 20)} ${day(x.booking_date).split(' (')[0]} · ${CHANGE_KINDS[str(x.kind, 40)] ?? str(x.kind, 30)}` +
          `${x.new_date ? ` · nueva fecha ${day(x.new_date)}` : ''}${x.new_start_time ? ` ${str(x.new_start_time, 5)}` : ''}${x.new_experience_id ? ` · nuevo producto ${str(x.new_experience_id, 20)}` : ''}` +
          ` · motivo: ${str(x.reason, 120)} · reportada ${day(localDay(x.reported_at))}${x.reported_by_name ? ` por ${str(x.reported_by_name, 30)}` : ''} · reserva ${str(x.booking_id, 40)}`),
      ].join('\n')
    }),
  })

  const SEG: Record<string, string> = {
    en_isla: 'están en Cartagena ahora', en_isla_sin_plan: 'están en Cartagena sin nada comprado para estos días', llegan_sin_comprar: 'llegan pronto y aún no compran',
    cotizacion_vencida: 'tienen una cotización vencida sin vender', recompra: 'ya compraron y pueden volver a comprar', sin_compra: 'nunca han comprado',
  }
  const segments = betaTool({
    name: 'get_customer_segments',
    description: 'Cuántos clientes hay en cada grupo del directorio (en Cartagena ahora, en Cartagena sin plan, llegan sin comprar, cotización vencida, para recompra, sin compra): para saber a quién venderle hoy.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (input) => c.run('get_customer_segments', input, async () => {
      const d = await read(customerSegments(s))
      const k = obj(d.counts)
      const lines = Object.keys(SEG).filter((x) => num(k[x])).map((x) => `- ${num(k[x])} ${SEG[x]}`)
      return lines.length ? ['Grupos de clientes (Clientes → grupos; para ver quiénes, búscalos en el panel):', ...lines].join('\n') : 'No hay clientes en esos grupos ahora.'
    }),
  })

  const all = [ops, quotes, changes, segments]
  return admin ? [adsPerformance, adsLeadsTool, business, monthTool, payments, providers, funnel, reviews, referrals, campaigns, ...all] : all
}
