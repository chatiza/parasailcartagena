import { dayInWords, EMPTY_FILTERS, renderTemplate, sanitizeMapping, type FilterContact, type VarMapping } from '../../src/lib/campaigns.js'
import { EXCLUSION_REASONS, pickAudience, usableTemplate, type ExclusionReason, type TemplateView } from './admin/campaigns.js'
import { serviceFetch } from './admin/supabase.js'
import { colombiaClock } from './campaigns.js'
import { env } from './env.js'
import { ApiError } from './http.js'
import { logIntegration } from './integration-log.js'
import { todayInColombia } from './validate.js'

/**
 * Campañas AUTOMÁTICAS (Campañas → Automática). Dos tipos, con la misma mecánica:
 *  · Venta cruzada (`cross_sell`): una vez al día, desde la hora elegida (Colombia), arma una campaña con los clientes que tuvieron su
 *    actividad hace `days_after` días, siguen en Cartagena, no se van hoy y no tienen otra actividad comprada (`auto_cross_sell_candidates`).
 *    Un cliente la recibe una sola vez por viaje (`auto_cross_sell_sent`).
 *  · Recompra (`rebuy`, Paso 9): con los clientes que viajaron hace un año y se acerca el aniversario de su viaje (`lead_days` antes),
 *    que no volvieron ni tienen algo comprado (`auto_rebuy_candidates`). Uno al año (`auto_rebuy_sent`). La plantilla puede usar
 *    «Experiencia del viaje», «Mes del viaje» y «Código de referido» (si no tiene, se le crea al armar la campaña con Referidos encendido).
 * A ambas se les aplican las reglas de siempre de Campañas (`pickAudience`: no contactar, autorización, +1, descanso entre campañas, ya en
 * cola, variables completas). La campaña sale por la cola de siempre (interruptor, horario, topes y ritmo de Campañas → Ajustes) y queda
 * en el historial con sus resultados y sus ventas.
 */

export interface AutoSettings {
  enabled: boolean
  template_id: string | null
  template_name: string
  template_category: string
  template_body: string
  mapping: VarMapping[]
  send_hour: number
  /** Venta cruzada: días después de su actividad (1 a 3). */
  days_after?: number
  /** Recompra: días antes del aniversario de su viaje (15 a 90). */
  lead_days?: number
  consent: 'yes' | 'yes_unknown'
  last_run_on: string | null
  last_result: Record<string, unknown> | null
}

export interface Candidate {
  phone: string; phone_key: string; trip_from: string; name: string
  /** Recompra: los planes de ese viaje, el mes (diciembre) y su código de referido (si tiene uno activo). */
  plan?: string | null; trip_month?: string | null; referral_code?: string | null
}

export type AutoKind = 'cross_sell' | 'rebuy'

/** Las columnas que la recompra le agrega a cada cliente para las variables de la plantilla (como «extra:…»). */
export const REBUY_EXTRAS = { plan: 'Experiencia del viaje', month: 'Mes del viaje', code: 'Código de referido' } as const

interface KindDef {
  table: string
  sent: string
  candidates: string
  args: (s: Pick<AutoSettings, 'days_after' | 'lead_days'>) => Record<string, unknown>
  campaignName: (day: string) => string
  filters: (s: AutoSettings) => Record<string, unknown>
  sentRow: (c: Candidate, campaign: string, today: string) => Record<string, unknown>
  log: (eligible: number, candidates: number, day: string) => string
  label: string
}
const lead = (s: Pick<AutoSettings, 'lead_days'>): number => s.lead_days ?? 45
export const KINDS: Record<AutoKind, KindDef> = {
  cross_sell: {
    table: 'auto_cross_sell',
    sent: 'auto_cross_sell_sent',
    candidates: 'auto_cross_sell_candidates',
    args: (s) => ({ p_days_after: s.days_after ?? 1 }),
    campaignName: (day) => `Venta cruzada automática · ${dayInWords(day, false)}`,
    filters: (s) => ({ auto: 'cross_sell', days_after: s.days_after, consent: s.consent }),
    sentRow: (c, campaign) => ({ phone_key: c.phone_key, trip_from: c.trip_from, campaign_id: campaign }),
    log: (n, total, day) => `Venta cruzada automática: campaña del ${day} con ${n} de ${total} clientes en Cartagena sin otra actividad`,
    label: 'Venta cruzada automática',
  },
  rebuy: {
    table: 'auto_rebuy',
    sent: 'auto_rebuy_sent',
    candidates: 'auto_rebuy_candidates',
    args: (s) => ({ p_lead_days: lead(s) }),
    campaignName: (day) => `Recompra automática · ${dayInWords(day, false)}`,
    filters: (s) => ({ auto: 'rebuy', lead_days: lead(s), consent: s.consent }),
    sentRow: (c, campaign, today) => ({ phone_key: c.phone_key, sent_on: today, trip_from: c.trip_from, campaign_id: campaign }),
    log: (n, total, day) => `Recompra automática: campaña del ${day} con ${n} de ${total} clientes que viajaron hace un año`,
    label: 'Recompra automática',
  },
}

/** Recompra: los datos del viaje como columnas del contacto, para las variables. Sin código, `codePlaceholder` (la vista previa). */
export function rebuyExtras(c: Candidate, codePlaceholder?: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (c.plan) out[REBUY_EXTRAS.plan] = c.plan
  if (c.trip_month) out[REBUY_EXTRAS.month] = c.trip_month
  const code = c.referral_code || codePlaceholder
  if (code) out[REBUY_EXTRAS.code] = code
  return out
}
/** La plantilla usa el código de referido (entonces, al armar la campaña, se crea el de quien no tiene). */
export const usesReferralCode = (mapping: VarMapping[]): boolean => mapping.some((m) => m.source === `extra:${REBUY_EXTRAS.code}`)

/** Lectura de la base: con la sesión del administrador (vista previa) o con la llave de servicio (la tarea programada). */
export interface Db {
  get<T>(path: string): Promise<T>
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>
}

export interface Plan {
  candidates: number
  eligible: { c: FilterContact; values: string[]; cand: Candidate }[]
  excluded: Record<ExclusionReason, number>
}

const MAX_PER_DAY = 500
const enc = encodeURIComponent
const inList = (phones: string[]): string => `in.(${phones.map((p) => `"${enc(p)}"`).join(',')})`

/**
 * Quiénes recibirían hoy el mensaje con esta plantilla y estas variables (no envía nada). En la recompra, los datos del viaje entran
 * como columnas del contacto; `codePlaceholder` ocupa el lugar del código de referido que aún no existe (la vista previa).
 */
export async function planAuto(db: Db, kind: AutoKind, s: Pick<AutoSettings, 'days_after' | 'lead_days' | 'consent'>, mapping: VarMapping[], now: Date, codePlaceholder?: string): Promise<Plan> {
  const today = todayInColombia(now.getTime())
  const zero = Object.fromEntries(EXCLUSION_REASONS.map((r) => [r, 0])) as Record<ExclusionReason, number>
  const def = KINDS[kind]
  const cands = ((await db.rpc<Candidate[] | null>(def.candidates, def.args(s))) ?? []).slice(0, MAX_PER_DAY)
  if (!cands.length) return { candidates: 0, eligible: [], excluded: zero }
  const phones = [...new Set(cands.map((c) => c.phone))]
  const [contacts, optouts, buyers, queued, settings] = await Promise.all([
    db.get<FilterContact[]>(`campaign_contacts?phone=${inList(phones)}&select=id,phone,name,city,city_key,arrival_date,departure_date,client_type,contact_status,tags,extra,consent,import_id,last_campaign_at`),
    db.get<{ phone: string }[]>(`campaign_optouts?phone=${inList(phones)}&select=phone`),
    db.rpc<string[] | null>('campaign_buyer_phones', { p_from: today }),
    db.get<{ phone: string }[]>(`campaign_recipients?phone=${inList(phones)}&status=in.(pending,sending)&select=phone`),
    db.get<{ min_days_between: number }[]>('campaign_settings?select=min_days_between&limit=1'),
  ])
  const byPhone = new Map(cands.map((c) => [c.phone, c]))
  const people = kind === 'rebuy'
    ? contacts.map((c) => {
        const cand = byPhone.get(c.phone)
        return cand ? { ...c, extra: { ...(c.extra ?? {}), ...rebuyExtras(cand, codePlaceholder) } } : c
      })
    : contacts
  const picked = pickAudience(people, {
    filters: { ...EMPTY_FILTERS, consent: s.consent, excludeBuyers: true },
    mapping,
    today,
    optouts: new Set(optouts.map((o) => o.phone)),
    buyers: new Set((buyers ?? []).map(String)),
    queued: new Set(queued.map((q) => q.phone)),
    minDaysBetween: settings[0]?.min_days_between ?? 0,
    now: now.getTime(),
  })
  // Un cliente sin contacto en Campañas (no debería pasar: el directorio lo crea solo) cuenta como «le falta un dato».
  const excluded = { ...picked.excluded, missing_data: picked.excluded.missing_data + (phones.length - contacts.length) }
  return { candidates: phones.length, excluded, eligible: picked.eligible.map((e) => ({ ...e, cand: byPhone.get(e.c.phone)! })) }
}

/** Cómo se lee la base desde la tarea programada (llave de servicio). */
async function svc<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await serviceFetch(`/rest/v1/${path}`, init)
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new ApiError(res.status === 404 ? 503 : 502, /PGRST20[25]|42P01/.test(body) ? 'migration_pending' : 'storage_error')
  }
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}
export const serviceDb: Db = {
  get: (path) => svc(path),
  rpc: (fn, args = {}) => svc(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) }),
}

/** Venta cruzada: quiénes la recibirían hoy (la vista previa del panel). */
export const planAutoCrossSell = (db: Db, s: Pick<AutoSettings, 'days_after' | 'consent'>, mapping: VarMapping[], now: Date): Promise<Plan> =>
  planAuto(db, 'cross_sell', s, mapping, now)

export type AutoRun =
  | { skipped: 'migration_pending' | 'off' | 'early' | 'done_today' }
  | { day: string; candidates: number; eligible: number; excluded?: Record<string, number>; campaign_id?: string; error?: string }

/** El nombre de la campaña del día: «Venta cruzada automática · 19 de noviembre» / «Recompra automática · 19 de noviembre». */
export const autoCampaignName = (day: string, kind: AutoKind = 'cross_sell'): string => KINDS[kind].campaignName(day)

/**
 * La tarea programada (cada 15 min) y el botón «Armar la de hoy ahora». Una sola vez al día: el día se reclama en la base antes de armar
 * (dos corridas a la vez nunca arman dos campañas). `force` (el botón) no espera la hora; igual no repite a nadie (venta cruzada: uno por
 * viaje; recompra: uno al año).
 */
export async function runAuto(kind: AutoKind, opts: { now?: Date; force?: boolean } = {}): Promise<AutoRun> {
  const now = opts.now ?? new Date()
  const today = todayInColombia(now.getTime())
  const def = KINDS[kind]
  let s: AutoSettings | undefined
  try {
    s = (await svc<AutoSettings[]>(`${def.table}?select=*&limit=1`))[0]
  } catch (e) {
    if (e instanceof ApiError && e.code === 'migration_pending') return { skipped: 'migration_pending' }
    throw e
  }
  if (!s) return { skipped: 'migration_pending' }
  if (!s.enabled) return { skipped: 'off' }
  if (!opts.force) {
    if (colombiaClock(now).hour < s.send_hour) return { skipped: 'early' }
    if (s.last_run_on && s.last_run_on >= today) return { skipped: 'done_today' }
  }
  const claimFilter = opts.force ? '' : `&or=(last_run_on.is.null,last_run_on.lt.${today})`
  const claimed = await svc<AutoSettings[]>(`${def.table}?singleton=eq.true&enabled=eq.true${claimFilter}`, {
    method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ last_run_on: today }),
  })
  if (!claimed.length) return { skipped: 'done_today' }

  const finish = async (r: Extract<AutoRun, { day: string }>): Promise<AutoRun> => {
    await svc(`${def.table}?singleton=eq.true`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ last_result: { ...r, at: now.toISOString() } }) }).catch(() => undefined)
    return r
  }
  try {
    if (!env.superchatApiKey() || !env.superchatChannelId()) return await finish({ day: today, candidates: 0, eligible: 0, error: 'superchat_not_configured' })
    const tpl: TemplateView = await usableTemplate(s.template_id)
    const mapping = sanitizeMapping(s.mapping, tpl.positions.total)
    if (!mapping) return await finish({ day: today, candidates: 0, eligible: 0, error: 'variables_incomplete' })
    // Recompra con el código de referido en la plantilla: primero se le crea el código a quien no tiene (con Referidos encendido).
    if (kind === 'rebuy' && usesReferralCode(mapping)) await svc('rpc/auto_rebuy_prepare_codes', { method: 'POST', body: JSON.stringify(def.args(s)) })
    const plan = await planAuto(serviceDb, kind, s, mapping, now)
    if (!plan.eligible.length) return await finish({ day: today, candidates: plan.candidates, eligible: 0, excluded: plan.excluded })

    const created = await svc<{ id: string }[]>('campaigns', {
      method: 'POST',
      headers: { prefer: 'return=representation' },
      body: JSON.stringify({
        name: def.campaignName(today),
        status: 'paused',
        paused_reason: 'Preparando la lista…',
        template_id: tpl.id,
        template_name: tpl.name.slice(0, 200),
        template_category: tpl.category.slice(0, 40),
        template_body: tpl.body.slice(0, 2000),
        mapping,
        filters: def.filters(s),
        summary: { matched: plan.candidates, excluded: plan.excluded },
        total: plan.eligible.length,
        pace_mode: 'fast',
      }),
    })
    const id = created[0]!.id
    try {
      await svc('campaign_recipients', {
        method: 'POST', headers: { prefer: 'return=minimal' },
        body: JSON.stringify(plan.eligible.map(({ c, values }) => ({ campaign_id: id, contact_id: c.id, phone: c.phone, name: c.name.slice(0, 120), variables: values }))),
      })
      await svc(def.sent, {
        method: 'POST', headers: { prefer: 'return=minimal,resolution=ignore-duplicates' },
        body: JSON.stringify(plan.eligible.map(({ cand }) => def.sentRow(cand, id, today))),
      })
    } catch (e) {
      await svc(`campaigns?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } }).catch(() => undefined)
      throw e
    }
    await svc(`campaigns?id=eq.${id}`, {
      method: 'PATCH', headers: { prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'sending', paused_reason: null, started_at: now.toISOString(), start_at: now.toISOString() }),
    })
    await logIntegration('campaigns', 'info', def.log(plan.eligible.length, plan.candidates, today), { detail: { campaign: id, excluded: plan.excluded } })
    return await finish({ day: today, candidates: plan.candidates, eligible: plan.eligible.length, excluded: plan.excluded, campaign_id: id })
  } catch (e) {
    const code = e instanceof ApiError ? e.code : 'storage_error'
    await logIntegration('campaigns', 'error', `${def.label} del ${today}: no se armó (${code})`, { detail: { error: String(e) } })
    return await finish({ day: today, candidates: 0, eligible: 0, error: code })
  }
}

/** La venta cruzada del día (la tarea programada y su botón). */
export const runAutoCrossSell = (opts: { now?: Date; force?: boolean } = {}): Promise<AutoRun> => runAuto('cross_sell', opts)
/** La recompra del día (la tarea programada y su botón). */
export const runAutoRebuy = (opts: { now?: Date; force?: boolean } = {}): Promise<AutoRun> => runAuto('rebuy', opts)

/** Para la vista previa del panel: el mensaje tal como le llegaría a cada uno. */
export const sampleText = (body: string, values: string[]): string => renderTemplate(body, values)
