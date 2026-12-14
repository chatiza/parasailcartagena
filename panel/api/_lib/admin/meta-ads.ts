import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { parsePeriod } from './period.js'
import { requireRole, type Session } from './session.js'

/**
 * «Anuncios de Meta» («Anuncios»): gasto y resultados de la cuenta publicitaria, SOLO LECTURA, de un mes.
 *
 * Meta Marketing API · /insights. Los campos y la acción de «resultado» son los que ya se verificaron en la cuenta de Parasail Cartagena:
 * una campaña de ventas con conjuntos CONVERSATIONS → WHATSAPP cuenta como resultado `onsite_conversion.messaging_conversation_started_7d`
 * (conversaciones de WhatsApp iniciadas). `date_start`/`date_stop` van en la zona de la cuenta (America/Bogota).
 *
 * Seguridad: la llave (META_ACCESS_TOKEN) solo vive en el servidor y viaja SIEMPRE en la cabecera Authorization (nunca en la URL ni en
 * un log); solo el administrador entra; y las páginas siguientes que Meta indica solo se siguen si son de graph.facebook.com (para no
 * mandar la llave a otro sitio). Al navegador no llega ningún mensaje de Meta, solo un código estable.
 */

export const GRAPH = 'https://graph.facebook.com'
export const VERSION = 'v21.0'
/** Resultado de una campaña de mensajes: conversación iniciada (ventana de 7 días). */
export const RESULT_ACTION = 'onsite_conversion.messaging_conversation_started_7d'
const TTL_MS = 120_000
const MAX_PAGES = 10
const MAX_ADS = 200

export interface MetaTotals {
  spend: number
  impressions: number
  reach: number
  clicks: number
  conversations: number
}
export interface MetaAdRow {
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
  /** Moneda de la cuenta (COP, USD…); null si Meta no devolvió ninguna fila (mes sin gasto). */
  currency: string | null
  totals: MetaTotals
  ads: MetaAdRow[]
  truncated: boolean
  fetched_at: string
}

interface Action {
  action_type?: string
  value?: string
}
interface InsightRow {
  campaign_id?: string
  campaign_name?: string
  adset_id?: string
  adset_name?: string
  ad_id?: string
  ad_name?: string
  spend?: string
  impressions?: string
  reach?: string
  clicks?: string
  actions?: Action[]
  account_currency?: string
}
interface MetaPage<T = InsightRow> {
  data?: T[]
  paging?: { next?: string }
  error?: { message?: string; code?: number; error_subcode?: number }
}

const num = (v: unknown): number => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}
const conversations = (r: InsightRow): number => num((r.actions ?? []).find((a) => a.action_type === RESULT_ACTION)?.value)

/** Llave y cuenta publicitaria; «act_123…» o solo los dígitos. Sin ellas (o mal escritas) la pantalla pide conectarlas. */
export function metaConfig(): { token: string; account: string } {
  const token = env.metaAccessToken()
  const raw = env.metaAdAccountId()
  const account = raw && (/^act_\d{5,20}$/.test(raw) ? raw : /^\d{5,20}$/.test(raw) ? `act_${raw}` : undefined)
  if (!token || /\s/.test(token) || !account) throw new ApiError(503, 'meta_not_configured')
  return { token, account }
}

/** Quita la llave (y cualquier cosa con forma de token de Meta) de un texto antes de escribirlo en el log. */
const redact = (text: string, token: string): string => text.split(token).join('[llave]').replace(/EAA[A-Za-z0-9_-]{8,}/g, '[llave]').replace(/access_token=[^&\s"]+/gi, 'access_token=[llave]')

/** Errores de Meta → código estable (el mensaje de Meta solo va al log del servidor, sin la llave). */
function metaFailure(status: number, e: MetaPage['error'], token: string): ApiError {
  const code = e?.code
  console.error('[meta-ads] error de Meta', status, code, e?.error_subcode, redact(String(e?.message ?? ''), token).slice(0, 200))
  if (code === 190 || code === 102 || code === 10 || code === 200) return new ApiError(502, 'meta_token_invalid')
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code !== undefined && code >= 80000 && code < 80100)) return new ApiError(429, 'meta_rate_limited')
  return new ApiError(502, 'meta_error')
}

export async function metaPage<T = InsightRow>(url: string, token: string): Promise<MetaPage<T>> {
  let res: Response
  try {
    res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25_000) })
  } catch (e) {
    console.error('[meta-ads] sin respuesta de Meta', e instanceof Error ? e.name : 'error')
    throw new ApiError(502, 'meta_error')
  }
  const body = (await res.json().catch(() => null)) as MetaPage<T> | null
  if (!res.ok || !body || body.error) throw metaFailure(res.status, body?.error, token)
  return body
}

async function allRows(first: string, token: string): Promise<{ rows: InsightRow[]; more: boolean }> {
  const rows: InsightRow[] = []
  let next: string | undefined = first
  for (let i = 0; next; i++) {
    if (i >= MAX_PAGES) return { rows, more: true }
    const p: MetaPage = await metaPage(next, token)
    rows.push(...(p.data ?? []))
    next = p.paging?.next
    // Solo se sigue a graph.facebook.com: la llave nunca debe viajar a otro destino.
    if (next && new URL(next).origin !== GRAPH) throw new ApiError(502, 'meta_error')
  }
  return { rows, more: false }
}

async function load(account: string, token: string, ym: string, from: string, to: string): Promise<MetaAdsData> {
  const range = JSON.stringify({ since: from, until: to })
  const url = (level: 'account' | 'ad', fields: string) => `${GRAPH}/${VERSION}/${account}/insights?${new URLSearchParams({ level, time_range: range, fields, limit: '500' })}`
  const [acct, ads] = await Promise.all([
    // El total de la cuenta se pide aparte: el alcance no se puede sumar anuncio por anuncio.
    allRows(url('account', 'spend,impressions,reach,clicks,actions,account_currency'), token),
    allRows(url('ad', 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,actions'), token),
  ])
  const t = acct.rows[0]
  const rows: MetaAdRow[] = ads.rows
    .map((r) => ({
      campaign_id: r.campaign_id ?? '',
      campaign: r.campaign_name ?? 'Sin nombre',
      adset_id: r.adset_id ?? '',
      adset: r.adset_name ?? 'Sin nombre',
      ad_id: r.ad_id ?? '',
      ad: r.ad_name ?? 'Sin nombre',
      spend: num(r.spend),
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      conversations: conversations(r),
    }))
    .sort((a, b) => b.spend - a.spend || a.ad.localeCompare(b.ad))
  return {
    month: `${ym}-01`,
    from,
    to,
    currency: typeof t?.account_currency === 'string' && /^[A-Z]{3}$/.test(t.account_currency) ? t.account_currency : null,
    totals: { spend: num(t?.spend), impressions: num(t?.impressions), reach: num(t?.reach), clicks: num(t?.clicks), conversations: t ? conversations(t) : 0 },
    ads: rows.slice(0, MAX_ADS),
    truncated: ads.more || rows.length > MAX_ADS,
    fetched_at: new Date().toISOString(),
  }
}

/** Un mismo mes se consulta a Meta como mucho una vez cada 2 minutos por instancia (límites de la API y la pantalla se refresca sola). */
const cache = new Map<string, { at: number; data: MetaAdsData }>()
/** Solo para las pruebas. */
export const clearMetaCache = (): void => cache.clear()

/** GET /api/admin/meta-ads?month=AAAA-MM (sin mes, el mes en curso) o ?from=AAAA-MM-DD&to=AAAA-MM-DD. Solo el administrador. */
export async function metaAds(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to, month: ym } = parsePeriod(p)
  const { token, account } = metaConfig()
  const key = `${account}|${from}|${to}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return json(hit.data)
  const data = await load(account, token, ym, from, to)
  if (cache.size >= 20) cache.clear()
  cache.set(key, { at: Date.now(), data })
  return json(data)
}

/* ---------------------------------------------------------------------------------------------------------------------------------------
 * «Atribución» · día por día: el gasto de cada anuncio por día (para la gráfica «Evolución por código» y los días activos de cada fila) y
 * el alcance y la frecuencia de cada campaña y conjunto (el alcance no se puede sumar anuncio por anuncio, por eso se pide a Meta por nivel).
 * ------------------------------------------------------------------------------------------------------------------------------------- */

export interface DailyAdRow {
  ad_id: string
  ad: string
  adset_id: string
  campaign_id: string
  /** Gasto por día, en el mismo orden de `days` (0 si ese día no gastó). */
  spend: number[]
}
export interface ReachRow {
  id: string
  reach: number
  frequency: number
}
export interface MetaAdsDaily {
  from: string
  to: string
  days: string[]
  ads: DailyAdRow[]
  adsets: ReachRow[]
  campaigns: ReachRow[]
  /** Meta devolvió más filas de las que se leen: la gráfica puede quedar incompleta en los anuncios con menos gasto. */
  truncated: boolean
  fetched_at: string
}
interface DailyInsight extends InsightRow {
  date_start?: string
  frequency?: string
}

/** Los días de un rango, uno por uno (AAAA-MM-DD). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end && out.length <= 400; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

export async function loadDaily(account: string, token: string, from: string, to: string): Promise<MetaAdsDaily> {
  const range = JSON.stringify({ since: from, until: to })
  const url = (level: 'ad' | 'adset' | 'campaign', fields: string, daily: boolean) =>
    `${GRAPH}/${VERSION}/${account}/insights?${new URLSearchParams({ level, time_range: range, fields, limit: '500', ...(daily ? { time_increment: '1' } : {}) })}`
  const [ads, sets, camps] = await Promise.all([
    allRows(url('ad', 'campaign_id,adset_id,ad_id,ad_name,spend', true), token),
    allRows(url('adset', 'adset_id,reach,frequency', false), token),
    allRows(url('campaign', 'campaign_id,reach,frequency', false), token),
  ])
  const days = daysBetween(from, to)
  const index = new Map(days.map((d, i) => [d, i]))
  const byAd = new Map<string, DailyAdRow>()
  for (const r of ads.rows as DailyInsight[]) {
    const i = r.date_start ? index.get(r.date_start) : undefined
    if (i === undefined) continue
    const key = r.ad_id || r.ad_name || ''
    const row = byAd.get(key) ?? { ad_id: r.ad_id ?? '', ad: r.ad_name ?? 'Sin nombre', adset_id: r.adset_id ?? '', campaign_id: r.campaign_id ?? '', spend: days.map(() => 0) }
    row.spend[i]! += num(r.spend)
    byAd.set(key, row)
  }
  const reach = (rows: DailyInsight[], id: (r: DailyInsight) => string | undefined): ReachRow[] =>
    rows.filter((r) => id(r)).map((r) => ({ id: id(r)!, reach: num(r.reach), frequency: num(r.frequency) }))
  return {
    from,
    to,
    days,
    ads: [...byAd.values()],
    adsets: reach(sets.rows as DailyInsight[], (r) => r.adset_id),
    campaigns: reach(camps.rows as DailyInsight[], (r) => r.campaign_id),
    truncated: ads.more,
    fetched_at: new Date().toISOString(),
  }
}

const dailyCache = new Map<string, { at: number; data: MetaAdsDaily }>()
/** Solo para las pruebas. */
export const clearMetaDailyCache = (): void => dailyCache.clear()

/** GET /api/admin/meta-ads-daily?month=AAAA-MM | ?from=…&to=… · gasto diario por anuncio + alcance por campaña y conjunto. Solo el administrador. */
export async function metaAdsDaily(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = parsePeriod(p)
  const { token, account } = metaConfig()
  const key = `${account}|${from}|${to}`
  const hit = dailyCache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return json(hit.data)
  const data = await loadDaily(account, token, from, to)
  if (dailyCache.size >= 20) dailyCache.clear()
  dailyCache.set(key, { at: Date.now(), data })
  return json(data)
}

/* ---------------------------------------------------------------------------------------------------------------------------------------
 * Reporte diario: el presupuesto diario ACTIVO de la cuenta (campañas con presupuesto de campaña + conjuntos con presupuesto propio) y el
 * gasto total de un mes anterior (para «el mes pasado cerró en …x»).
 * ------------------------------------------------------------------------------------------------------------------------------------- */

/** Unidades mínimas por unidad de moneda en los presupuestos de Meta (USD: centavos = 100). Monedas sin decimales en Meta: 1. */
const OFFSET_ONE = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND'])
export const budgetOffset = (currency: string | null | undefined): number => (currency && OFFSET_ONE.has(currency) ? 1 : 100)

interface BudgetRow {
  id?: string
  campaign_id?: string
  daily_budget?: string
}

export async function loadBudgetAndPrev(account: string, token: string, prevFrom: string, prevTo: string): Promise<{ dailyBudget: number; prevSpend: number; currency: string | null }> {
  const active = JSON.stringify(['ACTIVE'])
  const list = (edge: 'campaigns' | 'adsets', fields: string) => `${GRAPH}/${VERSION}/${account}/${edge}?${new URLSearchParams({ fields, effective_status: active, limit: '500' })}`
  const prevUrl = `${GRAPH}/${VERSION}/${account}/insights?${new URLSearchParams({ level: 'account', time_range: JSON.stringify({ since: prevFrom, until: prevTo }), fields: 'spend,account_currency' })}`
  const curUrl = `${GRAPH}/${VERSION}/${account}?${new URLSearchParams({ fields: 'currency' })}`
  const [camps, sets, prev, acct] = await Promise.all([
    metaPage<BudgetRow>(list('campaigns', 'id,daily_budget'), token),
    metaPage<BudgetRow>(list('adsets', 'id,campaign_id,daily_budget'), token),
    metaPage(prevUrl, token),
    fetch(curUrl, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }).then((r) => r.json() as Promise<{ currency?: string }>).catch(() => ({}) as { currency?: string }),
  ])
  const withCampaignBudget = new Set((camps.data ?? []).filter((c) => num(c.daily_budget) > 0).map((c) => c.id))
  const raw = (camps.data ?? []).reduce((n, c) => n + num(c.daily_budget), 0) + (sets.data ?? []).filter((s) => !withCampaignBudget.has(s.campaign_id)).reduce((n, s) => n + num(s.daily_budget), 0)
  const currency = typeof acct.currency === 'string' ? acct.currency : null
  return { dailyBudget: raw / budgetOffset(currency), prevSpend: num(prev.data?.[0]?.spend), currency }
}
