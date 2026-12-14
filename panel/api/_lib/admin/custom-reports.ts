import { BLOCKS, PRODUCTS, customView, type Block, type CustomData, type Money, type Product } from '../../../src/lib/customReport.js'
import { yesterdayInColombia } from '../ads-report.js'
import { liveUrl, RECIPIENT_COLS, REPORT_COLS, saveCustomResult, sendCustomReport, type CustomRecipient, type CustomReportRow } from '../custom-report.js'
import { renderCustomPdf } from '../custom-report-pdf.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { fetchTemplate } from '../superchat.js'
import { isUuid } from './lists.js'
import { recipientPhone } from './recipients.js'
import { requireRole, type Session } from './session.js'
import { userRest, userRpc } from './supabase.js'

/**
 * «Comunicación → WhatsApp → Reportes a la medida» (solo el administrador): crear, cambiar y borrar reportes, sus contactos, la vista
 * previa (datos y PDF), «Probar» a un contacto y «Enviar ahora». Lecturas y escrituras con el JWT del administrador: la RLS de cada tabla
 * es la barrera real.
 */

const MAX_REPORTS = 30
const MAX_RECIPIENTS = 30
const DAY = /^\d{4}-\d{2}-\d{2}$/
const bad = (code = 'invalid_data') => new ApiError(400, code)

type ReportPatch = Partial<Pick<CustomReportRow, 'name' | 'products' | 'blocks' | 'money' | 'enabled' | 'send_hour' | 'weekdays' | 'template_id' | 'live_link'>>

/** Una lista de valores permitidos, sin repetidos y en el orden canónico. */
function subset<T extends string | number>(raw: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(raw) || raw.some((v) => !allowed.includes(v as T))) throw bad()
  return allowed.filter((v) => (raw as T[]).includes(v))
}

/** Valida lo que venga (cada campo por separado). En un alta (`full`) el nombre es obligatorio y lo demás toma su valor de partida. */
function parseReport(body: Record<string, unknown>, full: boolean): ReportPatch {
  const out: ReportPatch = {}
  if (full || body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
    if (name.length < 2 || name.length > 60) throw bad('report_name_required')
    out.name = name
  }
  if (body.products !== undefined) out.products = subset<Product>(body.products, PRODUCTS)
  if (body.blocks !== undefined) {
    let blocks = subset<Block>(body.blocks, BLOCKS)
    // La ocupación es un detalle de las próximas salidas: sin ellas no hay dónde mostrarla.
    if (!blocks.includes('upcoming')) blocks = blocks.filter((b) => b !== 'occupancy')
    if (!blocks.length) throw bad('report_blocks_required')
    out.blocks = blocks
  }
  if (body.money !== undefined) {
    if (body.money !== 'none' && body.money !== 'sale' && body.money !== 'payout') throw bad()
    out.money = body.money as Money
  }
  for (const k of ['enabled', 'live_link'] as const) {
    if (body[k] === undefined) continue
    if (typeof body[k] !== 'boolean') throw bad()
    out[k] = body[k]
  }
  if (body.send_hour !== undefined) {
    const h = body.send_hour
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 0 || h > 23) throw bad()
    out.send_hour = h
  }
  if (body.weekdays !== undefined) {
    const days = subset<number>(body.weekdays, [1, 2, 3, 4, 5, 6, 7])
    if (!days.length) throw bad('report_days_required')
    out.weekdays = days
  }
  if (body.template_id !== undefined) {
    const t = typeof body.template_id === 'string' ? body.template_id.trim() : null
    if (t === null || (t !== '' && !/^[A-Za-z0-9_-]{3,80}$/.test(t))) throw bad('invalid_template')
    out.template_id = t
  }
  return out
}

async function reportOf(session: Session, id: string): Promise<CustomReportRow> {
  if (!isUuid(id)) throw bad()
  const { data } = await userRest<CustomReportRow[]>(session.token, `custom_reports?id=eq.${id}&select=${REPORT_COLS}`)
  if (!data[0]) throw new ApiError(404, 'not_found')
  return data[0]
}

/** GET /api/admin/custom-reports · los reportes con sus contactos, el estado de cada plantilla y qué falta para poder enviar. */
export async function customReportsList(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const t = session.token
  const [reports, recipients] = await Promise.all([
    userRest<CustomReportRow[]>(t, `custom_reports?select=${REPORT_COLS}&order=created_at.asc`),
    userRest<CustomRecipient[]>(t, `custom_report_recipients?select=${RECIPIENT_COLS}&order=created_at.asc`),
  ])
  const superchat = !!env.superchatApiKey() && !!env.superchatChannelId()
  const ids = [...new Set(reports.data.map((r) => r.template_id).filter(Boolean))].slice(0, 10)
  const templates: Record<string, { name: string | null; status: string | null } | { error: string }> = {}
  if (superchat) {
    await Promise.all(ids.map(async (id) => {
      const info = await fetchTemplate(id)
      templates[id] = 'error' in info ? { error: info.error } : { name: info.name ?? null, status: info.status ?? null }
    }))
  }
  return json({
    reports: reports.data.map((r) => ({
      ...r,
      recipients: recipients.data.filter((c) => c.report_id === r.id).map((c) => ({ id: c.id, name: c.name, phone: c.phone, active: c.active, created_at: c.created_at, live_url: r.live_link ? liveUrl(c) : null })),
    })),
    templates,
    ready: { superchat, live: !!env.siteUrl() },
    yesterday: yesterdayInColombia(),
  })
}

/**
 * Los contactos de un reporte nuevo: es obligatorio traer al menos uno (un reporte sin destinatario no le llega a nadie). Se validan todos
 * antes de crear nada y no se aceptan números repetidos en la misma lista.
 */
function parseInitialRecipients(raw: unknown): { name: string; phone: string }[] {
  if (!Array.isArray(raw) || !raw.length) throw bad('report_recipients_required')
  if (raw.length > MAX_RECIPIENTS) throw bad('too_many_recipients')
  const out = raw.map((c) => {
    if (!c || typeof c !== 'object') throw bad()
    const { name, phone } = parseRecipient(c as Record<string, unknown>, true)
    return { name: name!, phone: phone! }
  })
  if (new Set(out.map((c) => c.phone)).size !== out.length) throw new ApiError(409, 'recipient_exists')
  return out
}

/** POST /api/admin/custom-reports · crea un reporte (nace apagado) con sus contactos: sin al menos uno no se crea. */
export async function customReportCreate(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const row = parseReport(body, true)
  if (row.enabled && !row.template_id) throw bad('template_required')
  const recipients = parseInitialRecipients(body.recipients)
  const { total } = await userRest<unknown[]>(session.token, 'custom_reports?select=id&limit=1', { count: true })
  if ((total ?? 0) >= MAX_REPORTS) throw bad('too_many_reports')
  const { data } = await userRest<{ id: string }[]>(session.token, 'custom_reports', {
    method: 'POST',
    body: JSON.stringify({ ...row, created_by: session.me.id, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  const id = data[0]?.id ?? null
  if (!id) return json({ ok: true, id })
  try {
    for (const c of recipients) {
      await userRest(session.token, 'custom_report_recipients', {
        method: 'POST',
        body: JSON.stringify({ ...c, report_id: id, created_by: session.me.id }),
        headers: { prefer: 'return=minimal' },
      })
    }
  } catch (e) {
    // Sin sus contactos el reporte no queda a medias: se borra (los contactos que alcanzaron a entrar se van con él).
    await userRest(session.token, `custom_reports?id=eq.${id}`, { method: 'DELETE' }).catch(() => undefined)
    return duplicate(e)
  }
  return json({ ok: true, id })
}

/** POST /api/admin/custom-reports/:id · cambia lo que venga. Para encenderlo hace falta la plantilla. */
export async function customReportUpdate(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const patch = parseReport(body, false)
  if (!Object.keys(patch).length) throw bad()
  const current = await reportOf(session, id)
  const template = patch.template_id ?? current.template_id
  if ((patch.enabled ?? current.enabled) && !template) throw bad('template_required')
  const { data } = await userRest<unknown[]>(session.token, `custom_reports?id=eq.${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...patch, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  if (!data.length) throw new ApiError(404, 'not_found')
  return json({ ok: true })
}

/** POST /api/admin/custom-reports/:id/delete · borra el reporte con sus contactos. */
export async function customReportDelete(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad()
  const { data } = await userRest<unknown[]>(session.token, `custom_reports?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=representation' } })
  if (!data.length) throw new ApiError(404, 'not_found')
  return json({ ok: true })
}

function dayOf(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return yesterdayInColombia()
  if (typeof raw !== 'string' || !DAY.test(raw)) throw bad()
  return raw
}

const dataOf = (session: Session, id: string, day: string): Promise<CustomData> => userRpc<CustomData>(session.token, 'custom_report_data', { p_report: id, p_day: day })

/** GET /api/admin/custom-reports/:id/preview?day= · lo que diría el reporte (los mismos números del PDF), para verlo en el panel. */
export async function customReportPreview(session: Session, id: string, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad()
  return json(await dataOf(session, id, dayOf(p.get('day'))))
}

/** GET /api/admin/custom-reports/:id/pdf?day= · el PDF tal como saldría (sin el botón del enlace en vivo, que es de cada contacto). */
export async function customReportPdf(session: Session, id: string, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad()
  const day = dayOf(p.get('day'))
  const pdf = await renderCustomPdf(customView(await dataOf(session, id, day)))
  return new Response(pdf as BodyInit, {
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="Reporte-${day}.pdf"`, 'cache-control': 'no-store' },
  })
}

async function sendTo(session: Session, report: CustomReportRow, to: CustomRecipient[]): Promise<Response> {
  if (!report.template_id) throw bad('template_required')
  if (!to.length) throw bad('no_recipients')
  const outcome = await sendCustomReport({ report, data: await dataOf(session, report.id, yesterdayInColombia()), to })
  await saveCustomResult(report.id, outcome)
  return json(outcome)
}

/** POST /api/admin/custom-reports/:id/send · «Enviar ahora» a los contactos activos (no cambia el envío automático del día). */
export async function customReportSend(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  const report = await reportOf(session, id)
  const { data } = await userRest<CustomRecipient[]>(session.token, `custom_report_recipients?report_id=eq.${id}&active=eq.true&select=${RECIPIENT_COLS}&order=created_at.asc`)
  return sendTo(session, report, data)
}

/* ------------------------------------------------------------------ Contactos ------------------------------------------------------------------ */

function parseRecipient(body: Record<string, unknown>, full: boolean): { name?: string; phone?: string; active?: boolean } {
  const out: { name?: string; phone?: string; active?: boolean } = {}
  if (full || body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
    if (name.length < 2 || name.length > 80) throw bad('recipient_name_required')
    out.name = name
  }
  if (full || body.phone !== undefined) {
    const phone = recipientPhone(body.phone)
    if (!phone) throw bad('invalid_phone')
    out.phone = phone
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') throw bad()
    out.active = body.active
  }
  return out
}

const duplicate = (e: unknown): never => {
  if (e instanceof ApiError && e.code === 'duplicate') throw new ApiError(409, 'recipient_exists')
  throw e
}

/** POST /api/admin/custom-reports/:id/recipients · agrega un contacto al reporte. */
export async function customRecipientCreate(session: Session, reportId: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  await reportOf(session, reportId)
  const row = parseRecipient(body, true)
  const { total } = await userRest<unknown[]>(session.token, `custom_report_recipients?report_id=eq.${reportId}&select=id&limit=1`, { count: true })
  if ((total ?? 0) >= MAX_RECIPIENTS) throw bad('too_many_recipients')
  try {
    const { data } = await userRest<{ id: string }[]>(session.token, 'custom_report_recipients', {
      method: 'POST',
      body: JSON.stringify({ ...row, report_id: reportId, created_by: session.me.id }),
      headers: { prefer: 'return=representation' },
    })
    return json({ ok: true, id: data[0]?.id ?? null })
  } catch (e) {
    return duplicate(e)
  }
}

/** POST /api/admin/custom-report-recipients/:id · cambia el nombre, el número o lo pausa. */
export async function customRecipientUpdate(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad()
  const patch = parseRecipient(body, false)
  if (!Object.keys(patch).length) throw bad()
  try {
    const { data } = await userRest<unknown[]>(session.token, `custom_report_recipients?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(patch), headers: { prefer: 'return=representation' } })
    if (!data.length) throw new ApiError(404, 'not_found')
  } catch (e) {
    return duplicate(e)
  }
  return json({ ok: true })
}

/** POST /api/admin/custom-report-recipients/:id/delete */
export async function customRecipientDelete(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad()
  const { data } = await userRest<unknown[]>(session.token, `custom_report_recipients?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=representation' } })
  if (!data.length) throw new ApiError(404, 'not_found')
  return json({ ok: true })
}

async function recipientOf(session: Session, id: string): Promise<CustomRecipient> {
  if (!isUuid(id)) throw bad()
  const { data } = await userRest<CustomRecipient[]>(session.token, `custom_report_recipients?id=eq.${id}&select=${RECIPIENT_COLS}`)
  if (!data[0]) throw new ApiError(404, 'not_found')
  return data[0]
}

/** POST /api/admin/custom-report-recipients/:id/test · «Probar»: el reporte de ayer solo a ese contacto, esté pausado o no. */
export async function customRecipientTest(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  const r = await recipientOf(session, id)
  return sendTo(session, await reportOf(session, r.report_id), [r])
}

/** POST /api/admin/custom-report-recipients/:id/relink · renueva el enlace en vivo del contacto: el anterior deja de abrir. */
export async function customRecipientRelink(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  const r = await recipientOf(session, id)
  const { data } = await userRest<CustomRecipient[]>(session.token, `custom_report_recipients?id=eq.${id}&link_version=eq.${r.link_version}`, {
    method: 'PATCH',
    body: JSON.stringify({ link_version: r.link_version + 1 }),
    headers: { prefer: 'return=representation' },
  })
  if (!data.length) throw new ApiError(409, 'try_again')
  return json({ ok: true })
}
