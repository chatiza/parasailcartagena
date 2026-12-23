import { adCodeOf } from '../../src/lib/adCodes.js'
import { decide, type Decision, type DecisionRules } from '../../src/lib/adDecision.js'
import { ApiError } from './http.js'
import { loadBudgetAndPrev, loadDaily, metaConfig } from './admin/meta-ads.js'
import { serviceFetch } from './admin/supabase.js'
import { sendTemplate, uploadFile } from './superchat.js'
import { shortDate } from './whatsapp-notify.js'
import { renderPdf } from './ads-report-pdf.js'

/**
 * Reporte diario de «Anuncios» por WhatsApp, con la marca Parasail Cartagena: un PDF de 3 páginas
 * — 1) la portada: el titular del día (`reportStory`), la pista hacia la meta, el resultado de ayer, las jugadas de hoy (`plays`: qué
 * escalar, optimizar y pausar), el ROAS del mes, el presupuesto de Meta y la caja de cada día; 2) cómo va el mes frente al anterior, de dónde
 * salen las ventas (con la decisión de cada origen) y las ventas por experiencia; 3) los leads y el embudo.
 * «Caja» = lo vendido por fecha de venta (como en el resto de «Anuncios»). Va con la plantilla de Superchat (documento + `{{1}}` = fecha).
 *
 * Flujo: base (`ads_daily_report_data`, sin nombres ni celulares) + Meta (opcional: si falla, el reporte sale sin gasto y lo dice) →
 * cálculos (`computeReport`, puro y probado) → PDF (`renderPdf`) → se sube a Superchat (`/files`) → plantilla a cada número.
 */

/* ------------------------------------------------------------------ Tipos ------------------------------------------------------------------ */

export interface ReportData {
  day: string
  month_from: string
  days_in_month: number
  day_n: number
  goal_cop: number | null
  sales: { month_count: number; month_revenue: number; month_people: number; day_count: number; day_revenue: number; from_month_leads: number; by_day: { day: string; sales: number; revenue: number }[] }
  prev: { month_from: string; days: number; revenue_same_day: number; revenue_total: number; leads_total: number; by_day: { day: string; revenue: number }[] }
  leads: { month: number; day: number; qualified_month: number; qualified_day: number; by_day: { day: string; leads: number }[]; stages: { stage: string; month: number; day: number }[] }
  ranking: { origin: string; leads: number; qualified: number; sales: number; revenue: number }[]
  by_experience: { experience: string; sales: number; revenue: number; people: number }[]
}

/** Lo que se sabe de Meta para el reporte. */
export interface ReportMeta {
  spendDay: number
  spendMonth: number
  /** Gasto del mes por código y días con gasto. */
  byCode: Map<string, { spend: number; days: number }>
  /** Presupuesto diario activo hoy (todas las campañas). `null` si no se pudo leer. */
  dailyBudget: number | null
  /** Gasto total del mes anterior (para «el mes pasado cerró en …x»). `null` si no se pudo leer. */
  prevSpend: number | null
}

export interface ReportSettings {
  enabled: boolean
  send_hour: number
  template_id: string
  rule_scale: number
  rule_optimize: number
  rule_min_spend: number
  rule_min_days: number
  last_sent_on: string | null
  last_result: unknown
}

export const rulesOf = (s: Pick<ReportSettings, 'rule_scale' | 'rule_optimize' | 'rule_min_spend' | 'rule_min_days'>): DecisionRules => ({
  scale: Number(s.rule_scale),
  optimize: Number(s.rule_optimize),
  minSpend: Number(s.rule_min_spend),
  minDays: Number(s.rule_min_days),
})

/* ------------------------------------------------------------------ Datos ------------------------------------------------------------------ */

/** Ayer en Colombia (el reporte de la mañana es del día anterior completo). */
export const yesterdayInColombia = (now = Date.now()): string => new Date(now - 5 * 3600_000 - 86_400_000).toISOString().slice(0, 10)

export async function readSettings(): Promise<ReportSettings> {
  const res = await serviceFetch('/rest/v1/ads_report_settings?select=enabled,send_hour,template_id,rule_scale,rule_optimize,rule_min_spend,rule_min_days,last_sent_on,last_result&limit=1')
  if (res.status === 404) throw new ApiError(503, 'migration_pending')
  if (!res.ok) throw new ApiError(502, 'storage_error')
  const row = ((await res.json()) as ReportSettings[])[0]
  if (!row) throw new ApiError(503, 'migration_pending')
  return row
}

export async function activeRecipients(): Promise<string[]> {
  const res = await serviceFetch('/rest/v1/ads_report_recipients?select=phone&active=eq.true&order=created_at.asc')
  if (!res.ok) throw new ApiError(502, 'storage_error')
  return ((await res.json()) as { phone: string }[]).map((r) => r.phone)
}

/** Datos de la base con la llave de servicio (la tarea programada no tiene usuario). */
export async function systemReportData(day: string): Promise<ReportData> {
  const res = await serviceFetch('/rest/v1/rpc/ads_daily_report_data', { method: 'POST', body: JSON.stringify({ p_day: day }) })
  if (res.status === 404) throw new ApiError(503, 'migration_pending')
  if (!res.ok) throw new ApiError(502, 'storage_error')
  return (await res.json()) as ReportData
}

const lastDayOfMonth = (monthFrom: string): string => {
  const [y, m] = monthFrom.split('-').map(Number)
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10)
}

/** Gasto de Meta del mes hasta `day` (por código y días), el presupuesto diario activo y el gasto del mes anterior. Si Meta falla: `null` + motivo. */
export async function reportMeta(d: Pick<ReportData, 'month_from' | 'day' | 'prev'>): Promise<{ meta: ReportMeta | null; error: string | null }> {
  try {
    const { token, account } = metaConfig()
    const [daily, extra] = await Promise.all([
      loadDaily(account, token, d.month_from, d.day),
      // El presupuesto y el mes anterior son un extra: si fallan, el reporte sigue con lo demás.
      loadBudgetAndPrev(account, token, d.prev.month_from, lastDayOfMonth(d.prev.month_from)).catch(() => null),
    ])
    const last = daily.days.length - 1
    const byCode = new Map<string, { spend: number; days: number }>()
    const daysByCode = new Map<string, Set<number>>()
    let spendDay = 0
    let spendMonth = 0
    for (const a of daily.ads) {
      const total = a.spend.reduce((n, v) => n + v, 0)
      spendMonth += total
      spendDay += a.spend[last] ?? 0
      const code = adCodeOf(a.ad)
      if (!code) continue
      const cur = byCode.get(code) ?? { spend: 0, days: 0 }
      cur.spend += total
      byCode.set(code, cur)
      const set = daysByCode.get(code) ?? new Set<number>()
      a.spend.forEach((v, i) => v > 0 && set.add(i))
      daysByCode.set(code, set)
    }
    for (const [code, set] of daysByCode) byCode.get(code)!.days = set.size
    return { meta: { spendDay, spendMonth, byCode, dailyBudget: extra?.dailyBudget ?? null, prevSpend: extra?.prevSpend ?? null }, error: null }
  } catch (e) {
    return { meta: null, error: e instanceof ApiError ? e.code : 'meta_error' }
  }
}

/**
 * Ventas perdidas por el operador (el asesor la cerró bien; el operador no la reportó a tiempo y se agotó el cupo), del mes hasta `day`, por
 * fecha de la venta (igual que las ventas del reporte). Solo operador, valor y personas: sin nombres de clientes. Si la base falla o aún no
 * tiene la tabla, `null` y el reporte sale sin esa franja.
 */
export interface OperatorLosses {
  month: { count: number; revenue: number; people: number }
  day: { count: number; revenue: number }
  byProvider: { name: string; count: number; revenue: number }[]
}

export async function reportOperatorLosses(d: Pick<ReportData, 'month_from' | 'day'>): Promise<OperatorLosses | null> {
  try {
    const res = await serviceFetch(`/rest/v1/operator_losses?select=sale_date,provider_name,value_cop,pax&sale_date=gte.${d.month_from}&sale_date=lte.${d.day}`)
    if (!res.ok) return null
    const rows = (await res.json()) as { sale_date: string; provider_name: string; value_cop: number; pax: number }[]
    const by = new Map<string, { count: number; revenue: number }>()
    for (const r of rows) {
      const cur = by.get(r.provider_name) ?? { count: 0, revenue: 0 }
      cur.count++
      cur.revenue += r.value_cop
      by.set(r.provider_name, cur)
    }
    const today = rows.filter((r) => r.sale_date === d.day)
    return {
      month: { count: rows.length, revenue: rows.reduce((n, r) => n + r.value_cop, 0), people: rows.reduce((n, r) => n + r.pax, 0) },
      day: { count: today.length, revenue: today.reduce((n, r) => n + r.value_cop, 0) },
      byProvider: [...by].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)),
    }
  } catch {
    return null
  }
}

/**
 * Ventas con operador alternativo (el habitual no tenía cupos y se vendió con otro), del mes hasta `day`, por fecha de la venta (igual que
 * las ventas del reporte). Siguen contando como ventas; aquí se ve cuántas, el valor, lo que se le paga al operador y la utilidad. Sin
 * nombres de clientes. Si la base falla o aún no tiene la columna, `null` y el PDF sale sin esa franja.
 */
export interface AlternativeSales {
  month: { count: number; revenue: number; cost: number; margin: number }
  day: { count: number; revenue: number }
  byOperator: { name: string; count: number; revenue: number }[]
}

/** «2026-11-28T03:10:00Z» → «2026-11-27» (fecha en Colombia, UTC−5 sin horario de verano). */
const bogotaDay = (ts: string): string => new Date(Date.parse(ts) - 5 * 3_600_000).toISOString().slice(0, 10)

export async function reportAlternative(d: Pick<ReportData, 'month_from' | 'day'>): Promise<AlternativeSales | null> {
  try {
    const next = new Date(Date.parse(`${d.day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    const res = await serviceFetch(`/rest/v1/admin_bookings?select=created_at,payable_cop,commission_cop,operator_name&fulfillment=eq.alternative&is_sale=is.true&created_at=gte.${d.month_from}T05:00:00Z&created_at=lt.${next}T05:00:00Z`)
    if (!res.ok) return null
    const rows = ((await res.json()) as { created_at: string; payable_cop: number | null; commission_cop: number | null; operator_name: string | null }[])
      .filter((r) => bogotaDay(r.created_at) <= d.day)
    const by = new Map<string, { count: number; revenue: number }>()
    for (const r of rows) {
      const name = r.operator_name ?? 'Sin operador'
      const cur = by.get(name) ?? { count: 0, revenue: 0 }
      cur.count++
      cur.revenue += r.payable_cop ?? 0
      by.set(name, cur)
    }
    const revenue = rows.reduce((n, r) => n + (r.payable_cop ?? 0), 0)
    const cost = rows.reduce((n, r) => n + (r.commission_cop ?? 0), 0)
    const today = rows.filter((r) => bogotaDay(r.created_at) === d.day)
    return {
      month: { count: rows.length, revenue, cost, margin: revenue - cost },
      day: { count: today.length, revenue: today.reduce((n, r) => n + (r.payable_cop ?? 0), 0) },
      byOperator: [...by].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)),
    }
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ Cálculos ------------------------------------------------------------------ */

export const EXPERIENCE_NAME: Record<string, string> = { parasail: 'Parasail', otro: 'Otros planes' }
const expName = (id: string): string => EXPERIENCE_NAME[id] ?? (id.charAt(0).toUpperCase() + id.slice(1)).replace(/[-_]+/g, ' ')
/** «PC-AD131» → «AD131»; los demás orígenes con su nombre del reporte. */
export const originLabel = (o: string): string => (o.startsWith('PC-') ? o.slice(3) : o === 'WhatsApp' ? 'WhatsApp directo' : o)

const ratio = (a: number, b: number | null | undefined): number | null => (b && b > 0 ? a / b : null)

export interface OriginRow {
  label: string
  revenue: number
  sales: number
  leads: number
  /** % de leads cualificados (en proceso, calientes o cierre). */
  qualified: number | null
  roas: number | null
  decision: Decision | null
}

export interface Report {
  day: string
  monthFrom: string
  prevMonthFrom: string
  dayN: number
  daysInMonth: number
  daysLeft: number
  metaError: string | null
  rules: DecisionRules
  month: {
    revenue: number
    sales: number
    people: number
    goal: number | null
    pct: number | null
    pace: number
    missing: number | null
    projection: number | null
    vsPrev: number | null
    ticket: number | null
    roas: number | null
    decision: Decision | null
    prevRoas: number | null
    avgPerDay: number
    neededPerDay: number | null
  }
  yesterday: { revenue: number; sales: number; ticket: number | null; leads: number; convPct: number | null; qualPct: number | null; spend: number | null; budgetPct: number | null; roas: number | null }
  budget: { daily: number | null; spent: number | null; remaining: number | null; roasNeeded: number | null }
  dailyRevenue: { day: string; revenue: number }[]
  cumulative: number[]
  prevCumulative: number[]
  origins: OriginRow[]
  others: { count: number; revenue: number; sales: number; leads: number } | null
  total: OriginRow
  experiences: { name: string; revenue: number; sales: number; people: number; ticket: number | null; share: number }[]
  leads: {
    month: number
    perDay: number
    prevPerDay: number | null
    qualifiedPct: number | null
    qualified: number
    closePct: number | null
    byDay: { day: string; leads: number }[]
    funnel: { key: string; label: string; month: number; day: number; share: number | null; advanced: number | null }[]
    outside: { key: string; label: string; month: number; day: number; share: number | null }[]
    inFunnel: number
    outFunnel: number
  }
  fromMonthLeads: number
  /** «Jugadas de hoy»: los anuncios de venta con gasto propio según su decisión, del que más gastó al que menos. */
  plays: { scale: Play[]; optimize: Play[]; pause: Play[] }
  /** Ventas perdidas por el operador en el mes (`null` = no se pudo leer: el PDF no muestra la franja). */
  operatorLosses: OperatorLosses | null
  /** Ventas con operador alternativo en el mes (`null` = no se pudo leer: el PDF no muestra la franja). */
  alternative: AlternativeSales | null
}

/** Un anuncio con su decisión, para las «jugadas de hoy». */
export interface Play {
  label: string
  roas: number
  spend: number
  sales: number
}

/** Máximo de orígenes con nombre propio en la tabla; los demás van en «Otros N». */
const MAX_ORIGINS = 12

/** Todos los números del reporte. Puro: sin red ni reloj. */
export function computeReport(d: ReportData, meta: ReportMeta | null, rules: DecisionRules, metaError: string | null, operatorLosses: OperatorLosses | null = null, alternative: AlternativeSales | null = null): Report {
  const dayN = d.day_n
  const dim = d.days_in_month
  const daysLeft = Math.max(dim - dayN, 0)
  const rev = d.sales.month_revenue
  const goal = d.goal_cop && d.goal_cop > 0 ? d.goal_cop : null
  const missing = goal === null ? null : Math.max(goal - rev, 0)
  const spendMonth = meta?.spendMonth ?? null
  const monthRoas = spendMonth !== null ? ratio(rev, spendMonth) : null
  const monthDecision = spendMonth !== null ? decide({ spend: spendMonth, sales: d.sales.month_count, revenue: rev, days: dayN }, rules)?.decision ?? null : null
  const remaining = meta?.dailyBudget != null ? meta.dailyBudget * daysLeft : null

  // Orígenes: de mayor a menor caja; con nombre propio los que vendieron (hasta 12), el resto agrupado.
  const rowOf = (o: ReportData['ranking'][number]): OriginRow => {
    const isCode = o.origin.startsWith('PC-')
    const m = isCode && meta ? meta.byCode.get(o.origin) : undefined
    const traffic = o.origin.startsWith('PC-TR')
    const roas = m && m.spend > 0 && !traffic ? o.revenue / m.spend : null
    return {
      label: originLabel(o.origin),
      revenue: o.revenue,
      sales: o.sales,
      leads: o.leads,
      qualified: ratio(o.qualified * 100, o.leads),
      roas,
      decision: m && m.spend > 0 ? decide({ spend: m.spend, sales: o.sales, revenue: o.revenue, days: m.days, traffic }, rules)?.decision ?? null : null,
    }
  }
  const sorted = [...d.ranking].sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || a.origin.localeCompare(b.origin))
  const named = sorted.filter((o) => o.sales > 0).slice(0, MAX_ORIGINS)
  const rest = sorted.filter((o) => !named.includes(o))
  const others = rest.length ? { count: rest.length, revenue: rest.reduce((n, o) => n + o.revenue, 0), sales: rest.reduce((n, o) => n + o.sales, 0), leads: rest.reduce((n, o) => n + o.leads, 0) } : null

  // Jugadas de hoy: TODOS los anuncios de venta con gasto en el mes (también los que no vendieron, que son los que hay que pausar).
  const plays: Report['plays'] = { scale: [], optimize: [], pause: [] }
  for (const [code, m] of [...(meta?.byCode ?? [])].sort((a, b) => b[1].spend - a[1].spend)) {
    if (code.startsWith('PC-TR') || !(m.spend > 0)) continue
    const o = d.ranking.find((x) => x.origin === code)
    const verdict = decide({ spend: m.spend, sales: o?.sales ?? 0, revenue: o?.revenue ?? 0, days: m.days }, rules)?.decision
    const list = verdict === 'escalar' ? plays.scale : verdict === 'optimizar' ? plays.optimize : verdict === 'pausar' ? plays.pause : null
    list?.push({ label: originLabel(code), roas: (o?.revenue ?? 0) / m.spend, spend: m.spend, sales: o?.sales ?? 0 })
  }

  const cum = (xs: number[]): number[] => xs.reduce<number[]>((acc, v) => [...acc, (acc.at(-1) ?? 0) + v], [])
  const stage = (k: string) => d.leads.stages.find((s) => s.stage === k) ?? { stage: k, month: 0, day: 0 }
  const FUNNEL: [string, string][] = [['frios', 'Fríos'], ['en_proceso', 'En proceso'], ['calientes', 'Calientes'], ['cierre', 'Cierre']]
  const OUTSIDE: [string, string][] = [['basura', 'Basura'], ['rechazada', 'Rechazada'], ['otros', 'Sin etiqueta']]
  const funnelCounts = FUNNEL.map(([k]) => stage(k).month)
  const totalExp = d.by_experience.reduce((n, x) => n + x.revenue, 0)

  return {
    day: d.day,
    monthFrom: d.month_from,
    prevMonthFrom: d.prev.month_from,
    dayN,
    daysInMonth: dim,
    daysLeft,
    metaError,
    rules,
    month: {
      revenue: rev,
      sales: d.sales.month_count,
      people: d.sales.month_people,
      goal,
      pct: goal === null ? null : rev / goal,
      pace: dayN / dim,
      missing,
      projection: dayN > 0 ? (rev / dayN) * dim : null,
      vsPrev: d.prev.revenue_same_day > 0 ? rev / d.prev.revenue_same_day - 1 : null,
      ticket: ratio(rev, d.sales.month_count),
      roas: monthRoas,
      decision: monthDecision,
      prevRoas: meta?.prevSpend ? ratio(d.prev.revenue_total, meta.prevSpend) : null,
      avgPerDay: dayN > 0 ? rev / dayN : 0,
      neededPerDay: missing !== null && daysLeft > 0 ? missing / daysLeft : null,
    },
    yesterday: {
      revenue: d.sales.day_revenue,
      sales: d.sales.day_count,
      ticket: ratio(d.sales.day_revenue, d.sales.day_count),
      leads: d.leads.day,
      convPct: ratio(d.sales.day_count * 100, d.leads.day),
      qualPct: ratio(d.leads.qualified_day * 100, d.leads.day),
      spend: meta ? meta.spendDay : null,
      budgetPct: meta ? ratio(meta.spendDay * 100, meta.dailyBudget) : null,
      roas: meta ? ratio(d.sales.day_revenue, meta.spendDay) : null,
    },
    budget: { daily: meta?.dailyBudget ?? null, spent: spendMonth, remaining, roasNeeded: missing !== null && remaining ? missing / remaining : null },
    dailyRevenue: d.sales.by_day.map((x) => ({ day: x.day, revenue: x.revenue })),
    cumulative: cum(d.sales.by_day.map((x) => x.revenue)),
    prevCumulative: cum(d.prev.by_day.map((x) => x.revenue)),
    origins: named.map(rowOf),
    others,
    total: {
      label: 'Total del mes',
      revenue: rev,
      sales: d.sales.month_count,
      leads: d.leads.month,
      qualified: ratio(d.leads.qualified_month * 100, d.leads.month),
      roas: monthRoas,
      decision: monthDecision,
    },
    experiences: d.by_experience.map((x) => ({ name: expName(x.experience), revenue: x.revenue, sales: x.sales, people: x.people, ticket: ratio(x.revenue, x.sales), share: totalExp > 0 ? x.revenue / totalExp : 0 })),
    leads: {
      month: d.leads.month,
      perDay: dayN > 0 ? d.leads.month / dayN : 0,
      prevPerDay: d.prev.days > 0 && d.prev.leads_total > 0 ? d.prev.leads_total / d.prev.days : null,
      qualifiedPct: ratio(d.leads.qualified_month * 100, d.leads.month),
      qualified: d.leads.qualified_month,
      closePct: ratio(d.sales.month_count * 100, d.leads.month),
      byDay: d.leads.by_day,
      // Avanzó = de los que llegaron a esa etapa, cuántos siguieron adelante.
      funnel: FUNNEL.map(([k, label], i) => {
        const from = funnelCounts.slice(i).reduce((n, v) => n + v, 0)
        const ahead = funnelCounts.slice(i + 1).reduce((n, v) => n + v, 0)
        return { key: k, label, month: stage(k).month, day: stage(k).day, share: ratio(stage(k).month * 100, d.leads.month), advanced: i < FUNNEL.length - 1 ? ratio(ahead * 100, from) : null }
      }),
      outside: OUTSIDE.map(([k, label]) => ({ key: k, label, month: stage(k).month, day: stage(k).day, share: ratio(stage(k).month * 100, d.leads.month) })),
      inFunnel: funnelCounts.reduce((n, v) => n + v, 0),
      outFunnel: OUTSIDE.reduce((n, [k]) => n + stage(k).month, 0),
    },
    fromMonthLeads: d.sales.from_month_leads,
    plays,
    operatorLosses,
    alternative,
  }
}

/* ------------------------------------------------------------------ El titular ------------------------------------------------------------------ */

/** Cómo va el mes frente al ritmo parejo de la meta: decide el tono del titular. */
export type Mood = 'fiesta' | 'bien' | 'cerca' | 'remar' | 'calma'

export interface Story {
  mood: Mood
  /** El titular de la portada («Parasail Cartagena dice»). */
  title: string
  /** Una o dos frases con lo de ayer y lo que toca hacer. */
  lines: string[]
}

const cop = (n: number): string => `$${Math.round(n).toLocaleString('es-CO')}`
const times = (n: number): string => `${n.toLocaleString('es-CO', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}x`
const count = (n: number, one: string, many: string): string => `${n.toLocaleString('es-CO')} ${n === 1 ? one : many}`

/** Margen bajo el ritmo parejo que todavía cuenta como «pegados al ritmo». */
const NEAR_PACE = 0.85

/**
 * El titular del día, en palabras: cómo va el mes frente al ritmo de la meta, qué pasó ayer y qué toca. Puro: solo lee el reporte.
 * Es lo primero que se lee en WhatsApp, así que dice la conclusión en vez de repetir la tabla.
 */
export function reportStory(r: Report): Story {
  const m = r.month
  const y = r.yesterday
  let mood: Mood = 'calma'
  let title = y.sales > 0 ? `Ayer cerramos ${count(y.sales, 'venta', 'ventas')}` : 'Ayer no hubo ventas'
  if (m.goal !== null && m.pct !== null) {
    if (m.pct >= 1) [mood, title] = ['fiesta', '¡Meta del mes cumplida!']
    else if (m.pct >= m.pace) [mood, title] = ['bien', '¡Vamos por encima del ritmo!']
    else if (m.pct >= m.pace * NEAR_PACE) [mood, title] = ['cerca', 'Vamos pegados al ritmo']
    else [mood, title] = ['remar', 'Toca remar más fuerte']
  }
  const roas = y.roas !== null ? `, con ROAS ${times(y.roas)}` : ''
  const lines: string[] = []
  if (m.goal === null) {
    const first = y.sales > 0 ? `Entraron ${cop(y.revenue)}${roas}. ` : y.leads > 0 ? `Llegaron ${count(y.leads, 'lead', 'leads')}. ` : ''
    lines.push(`${first}Este mes no tiene meta: fíjala en Anuncios para ver el ritmo.`)
  } else if (y.sales > 0) {
    lines.push(`Ayer entraron ${cop(y.revenue)} en ${count(y.sales, 'venta', 'ventas')}${roas}.`)
  } else {
    lines.push(`Ayer no entraron ventas${y.leads > 0 ? ` y llegaron ${count(y.leads, 'lead', 'leads')}` : ''}.`)
  }
  if (m.goal !== null && m.missing !== null) {
    if (m.missing === 0) lines.push(`Ya van ${cop(m.revenue - m.goal)} por encima de la meta.`)
    else if (m.neededPerDay !== null) lines.push(`Para la meta toca vender ${cop(m.neededPerDay)} ${r.daysLeft === 1 ? 'en el día que queda' : `al día en los ${r.daysLeft} días que quedan`}.`)
    else lines.push(`Faltaron ${cop(m.missing)} para la meta.`)
  }
  return { mood, title, lines }
}

/* ------------------------------------------------------------------ Envío ------------------------------------------------------------------ */

export interface SendOutcome {
  day: string
  at: string
  file: { ok: boolean; reason?: string }
  sent: { to: string; ok: boolean; reason?: string; status?: number; detail?: string }[]
  meta_error: string | null
}

const tail = (phone: string): string => `…${phone.slice(-4)}`

/** El PDF de un día, listo para enviar o descargar. */
export async function buildReportPdf(data: ReportData, rules: DecisionRules): Promise<{ pdf: Uint8Array; metaError: string | null }> {
  const [{ meta, error }, losses, alternative] = await Promise.all([reportMeta(data), reportOperatorLosses(data), reportAlternative(data)])
  return { pdf: await renderPdf(computeReport(data, meta, rules, error, losses, alternative)), metaError: error }
}

/** Arma el PDF del día y lo envía a `to` con la plantilla. Nunca lanza por un número: cada uno dice si salió. */
export async function sendReport(input: { day: string; to: string[]; settings: ReportSettings; data: ReportData }): Promise<SendOutcome> {
  const { pdf, metaError } = await buildReportPdf(input.data, rulesOf(input.settings))
  const at = new Date().toISOString()
  const up = await uploadFile({ bytes: pdf, filename: `Reporte-Parasail-${input.day}.pdf`, mimeType: 'application/pdf' })
  if (!up.ok) {
    return { day: input.day, at, file: { ok: false, reason: up.reason }, sent: input.to.map((t) => ({ to: tail(t), ok: false, reason: 'file_upload_failed' })), meta_error: metaError }
  }
  const sent: SendOutcome['sent'] = []
  for (const to of input.to) {
    const r = await sendTemplate({ to, templateId: input.settings.template_id, variables: [shortDate(input.day)], fileId: up.id })
    sent.push({ to: tail(to), ok: r.ok, ...(r.reason ? { reason: r.reason } : {}), ...(r.status ? { status: r.status } : {}), ...(!r.ok && r.detail ? { detail: r.detail.slice(0, 200) } : {}) })
  }
  return { day: input.day, at, file: { ok: true }, sent, meta_error: metaError }
}

/** Guarda el resultado del último envío (lo muestra el panel). */
export async function saveResult(outcome: SendOutcome): Promise<void> {
  await serviceFetch('/rest/v1/ads_report_settings?singleton=eq.true', { method: 'PATCH', body: JSON.stringify({ last_result: outcome }), headers: { prefer: 'return=minimal' } }).catch(() => undefined)
}

/**
 * Toma el turno de hoy (una sola vez por día aunque la tarea corra varias veces o en paralelo): marca `last_sent_on = hoy` solo si aún no
 * lo estaba. `true` si este proceso se quedó con el envío.
 */
export async function claimToday(today: string): Promise<boolean> {
  const res = await serviceFetch(`/rest/v1/ads_report_settings?singleton=eq.true&or=(last_sent_on.is.null,last_sent_on.lt.${today})`, {
    method: 'PATCH',
    body: JSON.stringify({ last_sent_on: today }),
    headers: { prefer: 'return=representation' },
  })
  if (!res.ok) throw new ApiError(502, 'storage_error')
  return ((await res.json()) as unknown[]).length > 0
}
