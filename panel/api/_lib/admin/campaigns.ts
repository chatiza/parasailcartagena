import { randomBytes } from 'node:crypto'
import {
  categoryGroup, isUsNumber, normKey, matchesFilters, normalizePhone, renderTemplate, resolveVariables, sanitizeFilters, sanitizeMapping, sanitizePace, templateBlocker,
  templatePositions, type CampaignFilters, type FilterContact, type Pace, type VarMapping,
} from '../../../src/lib/campaigns.js'
import { syncCampaignStatuses, type CampaignSettings, type Usage } from '../campaigns.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { createInbox, createWebhook, deleteWebhook, fetchTemplate, labelExists, listInboxes, listTemplatesFull, routeConversation, sendTemplate, type TemplateInfo } from '../superchat.js'
import { todayInColombia } from '../validate.js'
import { isUuid } from './lists.js'
import { requireRole, type Session } from './session.js'
import { serviceFetch, userRest, userRpc } from './supabase.js'

/**
 * Comunicación → Campañas (solo el administrador): contactos (carga de Excel/CSV, lista, bajas), plantillas de Superchat, el constructor
 * (vista previa con conteos y exclusiones, prueba a un número y lanzamiento), el historial con resultados y los ajustes del envío.
 * Lecturas y escrituras con el JWT del administrador: la RLS de cada tabla es la barrera real. El envío en sí lo hace el servidor
 * (api/_lib/campaigns.ts) por lotes.
 */

const bad = (code = 'invalid_data') => new ApiError(400, code)
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const PAGE = 1000
const MAX_CONTACTS = 50_000

/* ======================================== Contactos ======================================== */

const CONTACT_COLS = 'id,phone,name,city,city_key,arrival_date,departure_date,client_type,contact_status,notes,tags,extra,consent,consent_source,import_id,last_campaign_at,created_at'

/** GET /api/admin/campaign-contacts · la base, paginada y con búsqueda, más el resumen para los filtros. */
export async function campaignContacts(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const page = Math.max(1, Math.min(Number(p.get('page')) || 1, 10_000))
  const size = 50
  const filters: string[] = []
  const q = (p.get('q') ?? '').replace(/[^\p{L}\p{N} +]/gu, ' ').trim().slice(0, 60)
  if (q) {
    const like = `*${q.replace(/\s+/g, '*')}*`
    filters.push(`or=(name.ilike.${encodeURIComponent(like)},phone.ilike.${encodeURIComponent(like)},city.ilike.${encodeURIComponent(like)})`)
  }
  const consent = p.get('consent')
  if (consent === 'yes' || consent === 'no' || consent === 'unknown') filters.push(`consent=eq.${consent}`)
  const imp = p.get('import')
  if (isUuid(imp)) filters.push(`import_id=eq.${imp}`)
  const [rows, facets, optouts] = await Promise.all([
    userRest<Record<string, unknown>[]>(session.token, `campaign_contacts?select=${CONTACT_COLS}&order=created_at.desc,id&${filters.join('&')}`, { count: true, range: [(page - 1) * size, page * size - 1] }),
    userRpc<Record<string, unknown>>(session.token, 'campaign_facets'),
    userRest<{ phone: string }[]>(session.token, 'campaign_optouts?select=phone&limit=50000'),
  ])
  const out = new Set(optouts.data.map((o) => o.phone))
  return json({ rows: rows.data.map((r) => ({ ...r, opted_out: out.has(String(r.phone)) })), total: rows.total ?? rows.data.length, page, size, facets })
}

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, n) : '')
const tagList = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.map((t) => clip(t, 40)).filter(Boolean))].slice(0, 20) : [])
const consentOf = (v: unknown): 'yes' | 'no' | 'unknown' => (v === 'yes' || v === 'no' ? v : 'unknown')

/** Una fila que llega del navegador → fila para la base (todo se valida de nuevo aquí). `null` si el número no sirve. */
function importRow(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const phone = normalizePhone(r.phone)
  if (!phone) return null
  const day = (v: unknown) => (typeof v === 'string' && ISO_DAY.test(v) ? v : null)
  const extra: Record<string, string> = {}
  if (r.extra && typeof r.extra === 'object' && !Array.isArray(r.extra)) {
    for (const [k, v] of Object.entries(r.extra as Record<string, unknown>).slice(0, 15)) {
      const key = clip(k, 40)
      const val = clip(v, 200)
      if (key && val) extra[key] = val
    }
  }
  return {
    phone,
    name: clip(r.name, 120),
    city: clip(r.city, 80),
    city_key: clip(r.city_key, 80),
    arrival_date: day(r.arrival_date),
    departure_date: day(r.departure_date),
    client_type: clip(r.client_type, 60),
    contact_status: clip(r.contact_status, 60),
    notes: clip(r.notes, 500),
    tags: tagList(r.tags),
    extra,
    consent: consentOf(r.consent),
  }
}

/**
 * POST /api/admin/campaign-contacts/import · un lote de contactos de un archivo (el navegador lee el archivo y lo manda por partes).
 * El primer lote (sin `import_id`) registra la carga con su nombre, columnas, etiquetas y la autorización declarada; los demás traen su id.
 */
export async function campaignImport(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const t = session.token
  if (!Array.isArray(body.rows) || body.rows.length > 1000) throw bad()
  const rows = body.rows.map(importRow)
  const valid = rows.filter((r): r is Record<string, unknown> => !!r)
  let importId = typeof body.import_id === 'string' ? body.import_id : ''
  if (importId && !isUuid(importId)) throw bad()
  if (!importId) {
    const summary = body.summary && typeof body.summary === 'object' ? body.summary : {}
    const mapping = body.mapping && typeof body.mapping === 'object' ? body.mapping : {}
    if (JSON.stringify(summary).length > 4000 || JSON.stringify(mapping).length > 4000) throw bad()
    const rowsTotal = Number(body.rows_total)
    const skipped = Number(body.skipped)
    const consent = consentOf(body.consent)
    const source = clip(body.consent_source, 120)
    if (consent === 'yes' && source.length < 3) throw bad('consent_source_required')
    const created = await userRest<{ id: string }[]>(t, 'campaign_imports', {
      method: 'POST',
      headers: { prefer: 'return=representation' },
      body: JSON.stringify({
        file_name: clip(body.file_name, 200) || 'archivo',
        rows_total: Number.isInteger(rowsTotal) && rowsTotal >= 0 ? rowsTotal : valid.length,
        skipped_count: Number.isInteger(skipped) && skipped >= 0 ? skipped : 0,
        mapping,
        summary,
        tags: tagList(body.tags),
        consent,
        consent_source: source,
      }),
    })
    importId = created.data[0]!.id
  }
  const result = valid.length ? await userRpc<{ created: number; updated: number }>(t, 'campaign_import_rows', { p_import: importId, p_rows: valid }) : { created: 0, updated: 0 }
  return json({ import_id: importId, ...result, rejected: rows.length - valid.length })
}

/** POST /api/admin/campaign-contacts/<id>/delete · borra un contacto (no toca la lista de «no contactar»). */
export async function campaignContactDelete(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad()
  await userRest(session.token, `campaign_contacts?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } })
  return json({ ok: true })
}

/** POST /api/admin/campaign-imports/<id>/delete · borra los contactos que entraron por esa carga (y la carga). */
export async function campaignImportDelete(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad()
  await userRest(session.token, `campaign_contacts?import_id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } })
  await userRest(session.token, `campaign_imports?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } })
  return json({ ok: true })
}

/** GET /api/admin/campaign-optouts · la lista de «no contactar». */
export async function campaignOptouts(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const { data } = await userRest<Record<string, unknown>[]>(session.token, 'campaign_optouts?select=phone,source,note,created_at&order=created_at.desc&limit=500')
  return json({ rows: data })
}

/** POST /api/admin/campaign-optouts · agrega un número a «no contactar» (y marca su autorización como «no»). */
export async function campaignOptoutAdd(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const phone = normalizePhone(body.phone)
  if (!phone) throw bad('invalid_phone')
  await userRest(session.token, 'campaign_optouts?on_conflict=phone', {
    method: 'POST',
    headers: { prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify({ phone, source: 'manual', note: clip(body.note, 200) }),
  })
  await userRest(session.token, `campaign_contacts?phone=eq.${encodeURIComponent(phone)}`, {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ consent: 'no', consent_source: 'Baja registrada en el panel', consent_at: new Date().toISOString() }),
  })
  return json({ ok: true, phone })
}

/** POST /api/admin/campaign-optouts/remove · quita un número de «no contactar» (solo si el cliente volvió a autorizar). */
export async function campaignOptoutRemove(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const phone = normalizePhone(body.phone)
  if (!phone) throw bad('invalid_phone')
  const source = clip(body.consent_source, 120)
  if (source.length < 3) throw bad('consent_source_required')
  await userRest(session.token, `campaign_optouts?phone=eq.${encodeURIComponent(phone)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } })
  await userRest(session.token, `campaign_contacts?phone=eq.${encodeURIComponent(phone)}`, {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ consent: 'yes', consent_source: source, consent_at: new Date().toISOString() }),
  })
  return json({ ok: true })
}

/* ======================================== Plantillas ======================================== */

export interface TemplateView {
  id: string
  name: string
  status: string
  category: string
  group: ReturnType<typeof categoryGroup>
  blocker: string | null
  body: string
  positions: { body: number; buttons: number; total: number }
  variables: { position: number; display_name?: string }[]
  buttons: { type: string; title?: string }[]
  header: string | null
}

const viewOf = (t: TemplateInfo & { header?: string }): TemplateView => ({
  id: t.id,
  name: t.name ?? t.id,
  status: t.status ?? '',
  category: t.category ?? '',
  group: categoryGroup(t.category),
  blocker: templateBlocker(t) ?? (t.header === 'document' || t.header === 'video' ? 'Tiene encabezado de documento o video: las campañas no lo envían' : null),
  body: t.body ?? '',
  positions: templatePositions(t),
  variables: t.variables,
  buttons: t.buttons.map((b) => ({ type: b.type, title: b.title })),
  header: t.header ?? null,
})

/**
 * GET /api/admin/campaign-templates · las plantillas de WhatsApp del canal de Parasail Cartagena, con su categoría y si sirven para campañas.
 * Con `?id=tn_…` busca UNA plantilla por su ID (para usar una que no aparezca en la lista).
 */
export async function campaignTemplates(session: Session, p?: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const one = p?.get('id')?.trim()
  if (one) {
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(one)) throw bad('invalid_template')
    const info = await fetchTemplate(one)
    if ('error' in info) throw new ApiError(info.error === 'http_404' ? 404 : 502, info.error === 'http_404' ? 'template_not_found' : 'superchat_unavailable')
    return json({ templates: [viewOf({ ...info, header: undefined })] })
  }
  return json(await templateViews())
}

/** Las plantillas del canal de Parasail Cartagena (las que no sirven, al final). También las usa Reservas → Potenciales. */
export async function templateViews(): Promise<{ templates: TemplateView[]; error?: string }> {
  if (!env.superchatApiKey() || !env.superchatChannelId()) return { templates: [], error: 'superchat_not_configured' }
  let list = await listTemplatesFull(env.superchatChannelId())
  if (Array.isArray(list) && list.length === 0) list = await listTemplatesFull()
  if (!Array.isArray(list)) return { templates: [], error: list.error }
  return { templates: list.map(viewOf).sort((a, b) => Number(!!a.blocker) - Number(!!b.blocker) || a.name.localeCompare(b.name)) }
}

export async function usableTemplate(id: unknown): Promise<TemplateView> {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{3,80}$/.test(id)) throw bad('invalid_template')
  const info = await fetchTemplate(id)
  if ('error' in info) throw new ApiError(info.error === 'http_404' ? 400 : 502, info.error === 'http_404' ? 'template_not_found' : 'superchat_unavailable')
  const t = viewOf({ ...info, header: undefined })
  if (t.blocker) throw bad('template_blocked')
  return t
}

/* ======================================== Audiencia ======================================== */

async function allPages<T>(token: string, path: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data } = await userRest<T[]>(token, path, { range: [from, from + PAGE - 1] })
    out.push(...data)
    if (data.length < PAGE) break
    if (out.length >= MAX_CONTACTS) throw bad('too_many_contacts')
  }
  return out
}

export const EXCLUSION_REASONS = ['optout', 'no_consent', 'us_number', 'buyer', 'rest', 'queued', 'missing_data'] as const
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number]

interface Audience {
  matched: number
  eligible: { c: FilterContact; values: string[] }[]
  excluded: Record<ExclusionReason, number>
  settings: CampaignSettings
}

/** Quién recibiría la campaña con estos filtros y variables, y por qué quedaron fuera los demás (en este orden de motivos). */
export function pickAudience(
  contacts: FilterContact[],
  ctx: { filters: CampaignFilters; mapping: VarMapping[]; today: string; optouts: Set<string>; buyers: Set<string>; queued: Set<string>; minDaysBetween: number; now: number },
): Omit<Audience, 'settings'> {
  const excluded = Object.fromEntries(EXCLUSION_REASONS.map((r) => [r, 0])) as Record<ExclusionReason, number>
  const eligible: Audience['eligible'] = []
  let matched = 0
  const restMs = ctx.minDaysBetween * 86_400_000
  for (const c of contacts) {
    if (!matchesFilters(c, ctx.filters, ctx.today)) continue
    matched++
    const p10 = c.phone.replace(/\D/g, '').slice(-10)
    let reason: ExclusionReason | null = null
    if (ctx.optouts.has(c.phone) || c.consent === 'no') reason = 'optout'
    else if (c.consent !== 'yes' && ctx.filters.consent === 'yes') reason = 'no_consent'
    else if (isUsNumber(c.phone)) reason = 'us_number'
    else if (ctx.filters.excludeBuyers && ctx.buyers.has(p10)) reason = 'buyer'
    else if (restMs > 0 && c.last_campaign_at && ctx.now - Date.parse(c.last_campaign_at) < restMs) reason = 'rest'
    else if (ctx.queued.has(c.phone)) reason = 'queued'
    if (reason) {
      excluded[reason]++
      continue
    }
    const { values, missing } = resolveVariables(ctx.mapping, c)
    if (missing.length) {
      excluded.missing_data++
      continue
    }
    eligible.push({ c, values })
  }
  return { matched, eligible, excluded }
}

async function buildAudience(session: Session, filters: CampaignFilters, mapping: VarMapping[]): Promise<Audience> {
  const t = session.token
  const today = todayInColombia()
  const [contacts, optouts, buyers, queued, settings] = await Promise.all([
    allPages<FilterContact>(t, 'campaign_contacts?select=id,phone,name,city,city_key,arrival_date,departure_date,client_type,contact_status,tags,extra,consent,import_id,last_campaign_at&order=id'),
    allPages<{ phone: string }>(t, 'campaign_optouts?select=phone&order=phone'),
    filters.excludeBuyers ? userRpc<string[]>(t, 'campaign_buyer_phones', { p_from: today }) : Promise.resolve([] as string[]),
    allPages<{ phone: string }>(t, 'campaign_recipients?select=phone&status=in.(pending,sending)&order=id'),
    userRest<CampaignSettings[]>(t, 'campaign_settings?select=*&limit=1').then((r) => r.data[0]!),
  ])
  const picked = pickAudience(contacts, {
    filters,
    mapping,
    today,
    optouts: new Set(optouts.map((o) => o.phone)),
    buyers: new Set((buyers ?? []).map(String)),
    queued: new Set(queued.map((q) => q.phone)),
    minDaysBetween: settings.min_days_between,
    now: Date.now(),
  })
  return { ...picked, settings }
}

function parseBuilder(body: Record<string, unknown>, t: TemplateView): { filters: CampaignFilters; mapping: VarMapping[] } {
  const filters = sanitizeFilters(body.filters)
  const mapping = sanitizeMapping(body.mapping, t.positions.total)
  if (!mapping) throw bad('variables_incomplete')
  return { filters, mapping }
}

/** POST /api/admin/campaigns/preview · cuántos la recibirían, quiénes quedan fuera y por qué, y 5 mensajes de ejemplo ya armados. */
export async function campaignPreview(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const tpl = await usableTemplate(body.template_id)
  const { filters, mapping } = parseBuilder(body, tpl)
  const [aud, usage] = await Promise.all([buildAudience(session, filters, mapping), userRpc<Usage>(session.token, 'campaign_usage')])
  const n = aud.eligible.length
  return json({
    matched: aud.matched,
    eligible: n,
    excluded: aud.excluded,
    samples: aud.eligible.slice(0, 5).map(({ c, values }) => ({ id: c.id, name: c.name, phone: c.phone, values, text: renderTemplate(tpl.body, values) })),
    usage,
    settings: aud.settings,
    template: { id: tpl.id, name: tpl.name, category: tpl.category },
    estimate: {
      monthLeft: Math.max(0, aud.settings.monthly_cap - usage.month),
      days: n ? Math.ceil(n / Math.max(1, aud.settings.daily_cap)) : 0,
      overMonth: n > Math.max(0, aud.settings.monthly_cap - usage.month),
    },
  })
}

/** POST /api/admin/campaigns/test · envía la plantilla, con los datos de un contacto (o de ejemplo), a UN número para revisarla. */
export async function campaignTest(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const tpl = await usableTemplate(body.template_id)
  const mapping = sanitizeMapping(body.mapping, tpl.positions.total)
  if (!mapping) throw bad('variables_incomplete')
  const phone = normalizePhone(body.phone)
  if (!phone) throw bad('invalid_phone')
  let contact: Parameters<typeof resolveVariables>[1] = {
    name: 'Ana Pérez', city: 'Bogotá', arrival_date: todayInColombia(), departure_date: null, client_type: 'Pareja', contact_status: 'Interesado', extra: {},
  }
  if (typeof body.contact_id === 'string' && isUuid(body.contact_id)) {
    const { data } = await userRest<FilterContact[]>(session.token, `campaign_contacts?id=eq.${body.contact_id}&select=name,city,arrival_date,departure_date,client_type,contact_status,extra`)
    if (data[0]) contact = data[0]
  }
  const { values, missing } = resolveVariables(mapping, contact)
  if (missing.length) throw bad('missing_variables')
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')
  const r = await sendTemplate({ to: phone, templateId: tpl.id, variables: values })
  await logIntegration('campaigns', r.ok ? 'info' : 'error', `Prueba de campaña (${tpl.name}): ${r.ok ? 'Superchat aceptó el mensaje' : `NO enviado (${r.reason})`} → …${phone.slice(-4)}`, {
    detail: { template: tpl.id, status: r.status, response: r.detail },
  })
  return json({ ok: r.ok, reason: r.reason ?? null, detail: r.ok ? null : (r.detail ?? null), text: renderTemplate(tpl.body, values) })
}

/**
 * POST /api/admin/campaigns · lanza una campaña: vuelve a armar la lista (los datos pudieron cambiar desde la vista previa) y solo sigue
 * si el número coincide con el que el administrador confirmó. La lista queda CONGELADA en la cola: lo que se cargue después no entra.
 */
export async function campaignCreate(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const t = session.token
  const name = clip(body.name, 80)
  if (name.length < 2) throw bad('campaign_name_required')
  const tpl = await usableTemplate(body.template_id)
  const { filters, mapping } = parseBuilder(body, tpl)
  // Sin ritmo (versiones anteriores del panel): lo más rápido posible, desde ya.
  const pace = body.pace === undefined ? sanitizePace({ mode: 'fast' }) : sanitizePace(body.pace)
  if (!pace) throw bad('pace_invalid')
  const aud = await buildAudience(session, filters, mapping)
  if (!aud.eligible.length) throw bad('campaign_empty')
  if (Number(body.expected) !== aud.eligible.length) throw new ApiError(409, 'campaign_changed')

  const created = await userRest<{ id: string }[]>(t, 'campaigns', {
    method: 'POST',
    headers: { prefer: 'return=representation' },
    body: JSON.stringify({
      name,
      status: 'paused',
      paused_reason: 'Preparando la lista…',
      template_id: tpl.id,
      template_name: tpl.name.slice(0, 200),
      template_category: tpl.category.slice(0, 40),
      template_body: tpl.body.slice(0, 2000),
      mapping,
      filters,
      summary: { matched: aud.matched, excluded: aud.excluded },
      total: aud.eligible.length,
      ...paceColumns(pace),
    }),
  })
  const id = created.data[0]!.id
  try {
    for (let i = 0; i < aud.eligible.length; i += 500) {
      const chunk = aud.eligible.slice(i, i + 500).map(({ c, values }) => ({ campaign_id: id, contact_id: c.id, phone: c.phone, name: c.name.slice(0, 120), variables: values }))
      await userRest(t, 'campaign_recipients', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify(chunk) })
    }
  } catch (e) {
    await userRest(t, `campaigns?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } }).catch(() => undefined)
    throw e
  }
  await userRest(t, `campaigns?id=eq.${id}`, {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ status: 'sending', paused_reason: null, started_at: new Date().toISOString(), ...(pace.startAt ? {} : { start_at: new Date().toISOString() }) }),
  })
  return json({ id, total: aud.eligible.length, enabled: aud.settings.enabled })
}

/** El ritmo como columnas de `campaigns`. Cambiar el ritmo reinicia la tanda en curso. */
function paceColumns(p: Pace): Record<string, unknown> {
  return {
    pace_mode: p.mode,
    pace_minutes: p.minutes,
    batch_size: p.batchSize,
    batch_every: p.batchEvery,
    start_at: p.startAt ?? new Date().toISOString(),
    batch_left: 0,
    next_batch_at: null,
  }
}

/** POST /api/admin/campaigns/<id>/pace · cambia cómo se reparten los mensajes que faltan (y la hora de inicio) de una campaña en curso o en pausa. */
export async function campaignChangePace(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const pace = sanitizePace(body.pace)
  if (!pace) throw bad('pace_invalid')
  const { data } = await userRest<{ id: string; status: string }[]>(session.token, `campaigns?id=eq.${id}&select=id,status`)
  if (!data[0]) throw new ApiError(404, 'not_found')
  if (data[0].status === 'done' || data[0].status === 'cancelled') throw bad('campaign_closed')
  await userRest(session.token, `campaigns?id=eq.${id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify(paceColumns(pace)) })
  return json({ ok: true })
}

/* ======================================== Campañas ======================================== */

const CAMPAIGN_COLS = 'id,name,status,template_id,template_name,template_category,template_body,mapping,filters,summary,total,paused_reason,created_at,started_at,finished_at,last_synced_at,pace_mode,pace_minutes,batch_size,batch_every,start_at'

async function hookStatus(): Promise<{ connected: boolean; since: string | null }> {
  try {
    const res = await serviceFetch('/rest/v1/campaign_webhook?select=subscription_id,created_at&limit=1')
    if (!res.ok) return { connected: false, since: null }
    const row = ((await res.json()) as { created_at: string }[])[0]
    return { connected: !!row, since: row?.created_at ?? null }
  } catch {
    return { connected: false, since: null }
  }
}

/** GET /api/admin/campaigns · historial de campañas con sus conteos, ajustes del envío, uso de la cuota y si todo está conectado. */
export async function campaignsOverview(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const t = session.token
  const [list, stats, settings, usage, hook] = await Promise.all([
    userRest<Record<string, unknown>[]>(t, `campaigns?select=${CAMPAIGN_COLS}&order=created_at.desc&limit=100`),
    userRpc<Record<string, unknown>>(t, 'campaign_stats', { p_campaign: null }),
    userRest<CampaignSettings[]>(t, 'campaign_settings?select=*&limit=1'),
    userRpc<Usage>(t, 'campaign_usage'),
    hookStatus(),
  ])
  return json({
    campaigns: list.data.map((c) => ({ ...c, stats: stats[String(c.id)] ?? null })),
    settings: settings.data[0] ?? null,
    usage,
    ready: { superchat: !!env.superchatApiKey() && !!env.superchatChannelId(), site: !!env.siteUrl(), cron: !!env.cronSecret(), hook },
  })
}

const RECIPIENT_FILTER: Record<string, string> = {
  pending: 'status=in.(pending,sending)',
  sent: 'sent_at=not.is.null',
  delivered: 'or=(delivered_at.not.is.null,read_at.not.is.null)',
  read: 'read_at=not.is.null',
  replied: 'replied_at=not.is.null',
  failed: 'status=eq.failed',
  unknown: 'status=eq.unknown',
  cancelled: 'status=eq.cancelled',
}

/** GET /api/admin/campaigns/<id> · una campaña: conteos, ventas después del envío y sus destinatarios (paginados, por estado). */
export async function campaignDetail(session: Session, id: string, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const t = session.token
  const page = Math.max(1, Math.min(Number(p.get('page')) || 1, 10_000))
  const size = 50
  const status = p.get('status') ?? ''
  const filter = RECIPIENT_FILTER[status] ? `&${RECIPIENT_FILTER[status]}` : ''
  const [c, stats, sales, recipients] = await Promise.all([
    userRest<Record<string, unknown>[]>(t, `campaigns?id=eq.${id}&select=${CAMPAIGN_COLS}`),
    userRpc<Record<string, unknown>>(t, 'campaign_stats', { p_campaign: id }),
    userRpc<{ sales: number; net: number }>(t, 'campaign_sales', { p_campaign: id }),
    userRest<Record<string, unknown>[]>(
      t,
      `campaign_recipients?campaign_id=eq.${id}${filter}&select=id,phone,name,variables,status,attempts,error_type,error_detail,sent_at,delivered_at,read_at,failed_at,replied_at,clicked_at&order=created_at.asc,id`,
      { count: true, range: [(page - 1) * size, page * size - 1] },
    ),
  ])
  if (!c.data[0]) throw new ApiError(404, 'not_found')
  return json({ campaign: { ...c.data[0], stats: stats[id] ?? null }, sales, recipients: { rows: recipients.data, total: recipients.total ?? 0, page, size } })
}

/** POST /api/admin/campaigns/<id>/<acción> · pausar, reanudar, cancelar, reintentar los «sin confirmar» o actualizar estados. */
export async function campaignAction(session: Session, id: string, action: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const t = session.token
  const { data } = await userRest<{ id: string; status: string; template_id: string }[]>(t, `campaigns?id=eq.${id}&select=id,status,template_id`)
  const c = data[0]
  if (!c) throw new ApiError(404, 'not_found')
  const set = (body: Record<string, unknown>) => userRest(t, `campaigns?id=eq.${id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify(body) })
  switch (action) {
    case 'pause':
      if (c.status !== 'sending') throw bad('campaign_not_sending')
      await set({ status: 'paused', paused_reason: 'Pausada por el administrador.' })
      return json({ ok: true })
    case 'resume':
      if (c.status !== 'paused') throw bad('campaign_not_paused')
      await usableTemplate(c.template_id)
      await set({ status: 'sending', paused_reason: null })
      return json({ ok: true })
    case 'cancel':
      if (c.status === 'done' || c.status === 'cancelled') throw bad('campaign_closed')
      await set({ status: 'cancelled', finished_at: new Date().toISOString(), paused_reason: null })
      await userRest(t, `campaign_recipients?campaign_id=eq.${id}&status=eq.pending`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ status: 'cancelled', error_type: null }) })
      return json({ ok: true })
    case 'retry-unknown': {
      if (c.status === 'cancelled') throw bad('campaign_closed')
      const res = await userRest<{ id: string }[]>(t, `campaign_recipients?campaign_id=eq.${id}&status=eq.unknown`, {
        method: 'PATCH',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({ status: 'pending', next_attempt_at: null, error_type: null, error_detail: null }),
      })
      if (res.data.length && c.status === 'done') await set({ status: 'sending', finished_at: null })
      return json({ ok: true, retried: res.data.length })
    }
    case 'sync':
      return json(await syncCampaignStatuses({ campaignId: id, max: 1000 }))
    default:
      throw new ApiError(404, 'not_found')
  }
}

/**
 * POST /api/admin/campaigns/<id>/template · cambia el ID de la plantilla de una campaña que aún no termina (p. ej. se recreó en Superchat
 * como Marketing). Los mensajes PENDIENTES salen con la nueva; lo ya enviado no cambia. Debe ser de Marketing, estar aprobada y tener el
 * mismo número de variables, porque los valores de cada destinatario ya están armados.
 */
export async function campaignChangeTemplate(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const t = session.token
  const { data } = await userRest<{ id: string; status: string; template_id: string; mapping: VarMapping[] }[]>(t, `campaigns?id=eq.${id}&select=id,status,template_id,mapping`)
  const c = data[0]
  if (!c) throw new ApiError(404, 'not_found')
  if (c.status === 'done' || c.status === 'cancelled') throw bad('campaign_closed')
  const tpl = await usableTemplate(body.template_id)
  if (tpl.positions.total !== (c.mapping ?? []).length) throw bad('template_positions_mismatch')
  await userRest(t, `campaigns?id=eq.${id}`, {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ template_id: tpl.id, template_name: tpl.name.slice(0, 200), template_category: tpl.category.slice(0, 40), template_body: tpl.body.slice(0, 2000) }),
  })
  return json({ ok: true, template: { id: tpl.id, name: tpl.name } })
}

/* ======================================== Ajustes ======================================== */

/** POST /api/admin/campaign-settings · interruptor general, topes, ritmo, horario, días y descanso entre campañas. */
export async function campaignSettingsSave(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const out: Record<string, unknown> = {}
  const int = (k: string, min: number, max: number) => {
    if (body[k] === undefined) return
    const v = body[k]
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw bad()
    out[k] = v
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw bad()
    out.enabled = body.enabled
  }
  int('daily_cap', 1, 100_000)
  int('monthly_cap', 1, 1_000_000)
  int('per_minute', 1, 120)
  int('from_hour', 0, 23)
  int('to_hour', 1, 24)
  int('min_days_between', 0, 90)
  // Quitar el buzón de campañas (las conversaciones dejan de moverse). Para elegir uno se usa «campaign-settings/inbox».
  if (body.inbox_id !== undefined) {
    if (body.inbox_id !== '') throw bad()
    out.inbox_id = ''
    out.inbox_name = ''
    out.label_id = ''
  }
  if (body.weekdays !== undefined) {
    const days = Array.isArray(body.weekdays) ? [...new Set(body.weekdays)] : []
    if (!days.length || days.some((d) => typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 7)) throw bad('days_required')
    out.weekdays = (days as number[]).sort()
  }
  if (!Object.keys(out).length) throw bad()
  if (out.enabled === true && !(env.superchatApiKey() && env.superchatChannelId())) throw new ApiError(503, 'superchat_not_configured')
  try {
    await userRest(session.token, 'campaign_settings?singleton=eq.true', { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ ...out, updated_by: session.me.id }) })
  } catch (e) {
    if (e instanceof ApiError && e.code === 'invalid_data') throw bad('hours_invalid')
    throw e
  }
  return json({ ok: true })
}

/**
 * POST /api/admin/campaign-settings/connect · registra en Superchat los avisos que necesitan las campañas (`message_failed` para el motivo
 * de cada fallo, `message_inbound` para las bajas y, con `message_outbound`, quién habló de último para el radar de chats de Copiloto),
 * solo del canal de Parasail Cartagena. Crea una clave nueva para la URL y guarda el secreto con
 * que Superchat firma cada aviso; si ya había una conexión, la reemplaza.
 */
export async function campaignConnectHook(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const site = env.siteUrl()
  const channel = env.superchatChannelId()
  if (!site) throw new ApiError(503, 'site_not_configured')
  if (!env.superchatApiKey() || !channel) throw new ApiError(503, 'superchat_not_configured')
  const prev = await serviceFetch('/rest/v1/campaign_webhook?select=subscription_id&limit=1')
  if (!prev.ok) throw new ApiError(503, 'migration_pending')
  const old = ((await prev.json()) as { subscription_id: string }[])[0]
  const token = randomBytes(24).toString('base64url')
  const filters = [{ type: 'channel' as const, ids: [channel] }]
  const made = await createWebhook(`${site}/api/campaigns?hook=${token}`, [{ type: 'message_failed', filters }, { type: 'message_inbound', filters }, { type: 'message_outbound', filters }])
  if ('error' in made) throw new ApiError(502, 'superchat_webhook_failed')
  const saved = await serviceFetch('/rest/v1/campaign_webhook?on_conflict=singleton', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ singleton: true, subscription_id: made.id, token, secret: made.secret ?? null, target_host: new URL(site).host, created_by: session.me.id, created_at: new Date().toISOString() }),
  })
  if (!saved.ok) {
    await deleteWebhook(made.id)
    throw new ApiError(502, 'storage_error')
  }
  if (old?.subscription_id && old.subscription_id !== made.id) await deleteWebhook(old.subscription_id)
  await logIntegration('campaigns', 'info', `Campañas: avisos de Superchat conectados${made.secret ? ' (con firma)' : ''}`, { detail: { subscription: made.id } })
  return json({ ok: true, signed: !!made.secret })
}

/* ======================================== Buzón de campañas ======================================== */

export const CAMPAIGN_INBOX_NAME = 'Parasail Cartagena Campañas'

/**
 * POST /api/admin/campaign-settings/inbox · conecta el buzón de Superchat de las campañas y, opcional, la etiqueta que se les pone.
 *  - Con `inbox_id` (`ib_…`): usa ese buzón (debe existir en Superchat).
 *  - Sin él: busca un buzón con ese nombre (sin mayúsculas ni tildes) y si no existe lo crea.
 *  - `label_id` (`la_…` o vacío): la etiqueta que se agrega a cada conversación (debe existir en Superchat).
 * Desde ahí, cada mensaje de campaña que sale mueve su conversación a ese buzón y le agrega la etiqueta.
 */
export async function campaignInboxConnect(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!env.superchatApiKey()) throw new ApiError(503, 'superchat_not_configured')
  const wantedId = typeof body.inbox_id === 'string' ? body.inbox_id.trim() : ''
  if (wantedId && !/^ib_[A-Za-z0-9]{1,64}$/.test(wantedId)) throw bad('invalid_inbox')
  const labelId = typeof body.label_id === 'string' ? body.label_id.trim() : ''
  if (labelId && !/^la_[A-Za-z0-9]{1,64}$/.test(labelId)) throw bad('invalid_label')
  const name = clip(body.name, 80) || CAMPAIGN_INBOX_NAME
  const inboxes = await listInboxes()
  if ('error' in inboxes) throw new ApiError(502, 'superchat_unavailable')
  let inbox = wantedId ? inboxes.find((i) => i.id === wantedId) : inboxes.find((i) => normKey(i.name) === normKey(name))
  if (wantedId && !inbox) throw bad('inbox_not_found')
  const created = !inbox
  if (!inbox) {
    const made = await createInbox({ name, emoji: '📣', description: 'Respuestas a las campañas de WhatsApp (panel → Comunicación → Campañas).' })
    if ('error' in made) throw new ApiError(502, 'superchat_inbox_failed')
    inbox = made
  }
  if (labelId && !(await labelExists(labelId))) throw bad('label_not_found')
  await userRest(session.token, 'campaign_settings?singleton=eq.true', {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ inbox_id: inbox.id, inbox_name: inbox.name.slice(0, 80), label_id: labelId, updated_by: session.me.id }),
  })
  await logIntegration('campaigns', 'info', `Campañas: buzón «${inbox.name}» ${created ? 'creado' : 'conectado'} en Superchat${labelId ? ' con etiqueta' : ''}`, { detail: { inbox: inbox.id, label: labelId || null } })
  return json({ ok: true, created, inbox, label_id: labelId })
}

/**
 * POST /api/admin/campaign-settings/inbox-move · mueve al buzón de campañas las conversaciones de los mensajes de campaña ya enviados
 * (últimos 30 días), de a 80 por llamada para no pasar el tiempo de la función: el panel repite mientras `left` sea mayor que 0.
 */
export async function campaignInboxMoveSent(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const t = session.token
  const settings = (await userRest<{ inbox_id: string; label_id?: string }[]>(t, 'campaign_settings?select=inbox_id,label_id&limit=1')).data[0]
  if (!settings?.inbox_id) throw bad('inbox_not_configured')
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  // Mover otra vez una que ya está en el buzón no cambia nada; ojo: una que el equipo pasó a otro buzón vuelve al de campañas.
  const rows = await allPages<{ conversation_id: string }>(t, `campaign_recipients?select=conversation_id&conversation_id=not.is.null&sent_at=gte.${since}&order=sent_at.desc`)
  const ids = [...new Set(rows.map((r) => r.conversation_id))]
  const batch = ids.slice(0, 80)
  let moved = 0
  let failed = 0
  for (const id of batch) {
    const r = await routeConversation({ conversationId: id, inboxId: settings.inbox_id, addLabelIds: settings.label_id ? [settings.label_id] : [] })
    if (r.ok) moved++
    else failed++
  }
  if (failed) await logIntegration('campaigns', 'warning', `Campañas: ${failed} conversaciones no se pudieron mover al buzón`, { detail: { inbox: settings.inbox_id } })
  return json({ total: ids.length, moved, failed, left: Math.max(0, ids.length - batch.length) })
}
