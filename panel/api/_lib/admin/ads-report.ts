import { ApiError, json } from '../http.js'
import { env } from '../env.js'
import { fetchTemplate } from '../superchat.js'
import { activeRecipients, buildReportPdf, rulesOf, saveResult, sendReport, yesterdayInColombia, type ReportData, type ReportSettings } from '../ads-report.js'
import { requireRole, type Session } from './session.js'
import { userRest, userRpc } from './supabase.js'

/**
 * «Comunicación → WhatsApp → Reporte diario» (solo el administrador): encender/apagar, hora, plantilla de Superchat, regla de decisión de Atribución (se edita desde «Anuncios → Atribución»),
 * vista previa del PDF y «Enviar ahora». La lista de números es el módulo `report-recipients` (ver recipients.ts).
 * Lecturas y escrituras con el JWT del administrador: la RLS de cada tabla es la barrera real.
 */

const COLS = 'enabled,send_hour,template_id,rule_scale,rule_optimize,rule_min_spend,rule_min_days,last_sent_on,last_result,updated_at'
const DAY = /^\d{4}-\d{2}-\d{2}$/

async function settingsOf(session: Session): Promise<ReportSettings> {
  const { data } = await userRest<ReportSettings[]>(session.token, `ads_report_settings?select=${COLS}&limit=1`)
  if (!data[0]) throw new ApiError(503, 'migration_pending')
  return data[0]
}

const metaReady = (): boolean => !!env.metaAccessToken() && !!env.metaAdAccountId()

/** GET /api/admin/ads-report · ajustes, estado de la plantilla en Superchat y qué falta para que el reporte pueda salir. */
export async function adsReportGet(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const s = await settingsOf(session)
  const { data: rec } = await userRest<{ id: string }[]>(session.token, 'ads_report_recipients?select=id&active=eq.true')
  const superchat = !!env.superchatApiKey() && !!env.superchatChannelId()
  const t = superchat ? await fetchTemplate(s.template_id) : { error: 'superchat_not_configured' }
  return json({
    settings: s,
    template: 'error' in t ? { error: t.error } : { name: t.name ?? null, status: t.status ?? null },
    ready: { superchat, meta: metaReady(), recipients: rec.length },
    yesterday: yesterdayInColombia(),
  })
}

/** GET /api/admin/ads-report/rules · solo la regla de decisión (la usa «Atribución»). */
export async function adsReportRules(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const { data } = await userRest<ReportSettings[]>(session.token, 'ads_report_settings?select=rule_scale,rule_optimize,rule_min_spend,rule_min_days&limit=1')
  if (!data[0]) throw new ApiError(503, 'migration_pending')
  return json(rulesOf(data[0]))
}

const bad = (code = 'invalid_data') => new ApiError(400, code)
const numIn = (v: unknown, min: number, max: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  if (!Number.isFinite(n) || n < min || n > max) throw bad()
  return n
}

/** POST /api/admin/ads-report/settings · guarda lo que venga (cada campo validado). */
export async function adsReportSave(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const patch: Record<string, unknown> = {}
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw bad()
    patch.enabled = body.enabled
  }
  if (body.send_hour !== undefined) {
    const h = numIn(body.send_hour, 0, 23)
    if (!Number.isInteger(h)) throw bad()
    patch.send_hour = h
  }
  if (body.template_id !== undefined) {
    const t = typeof body.template_id === 'string' ? body.template_id.trim() : ''
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(t)) throw bad('invalid_template')
    patch.template_id = t
  }
  if (body.rule_scale !== undefined) patch.rule_scale = Math.round(numIn(body.rule_scale, 0.1, 1000) * 100) / 100
  if (body.rule_optimize !== undefined) patch.rule_optimize = Math.round(numIn(body.rule_optimize, 0.1, 1000) * 100) / 100
  if (body.rule_min_spend !== undefined) patch.rule_min_spend = Math.round(numIn(body.rule_min_spend, 0, 100_000_000))
  if (body.rule_min_days !== undefined) {
    const d = numIn(body.rule_min_days, 0, 60)
    if (!Number.isInteger(d)) throw bad()
    patch.rule_min_days = d
  }
  if (!Object.keys(patch).length) throw bad()
  if (patch.rule_scale !== undefined || patch.rule_optimize !== undefined) {
    const cur = await settingsOf(session)
    const scale = Number(patch.rule_scale ?? cur.rule_scale)
    const optimize = Number(patch.rule_optimize ?? cur.rule_optimize)
    if (!(scale > optimize)) throw bad('invalid_rules')
  }
  const { data } = await userRest<unknown[]>(session.token, 'ads_report_settings?singleton=eq.true', {
    method: 'PATCH',
    body: JSON.stringify({ ...patch, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  if (!data.length) throw new ApiError(502, 'storage_error')
  return json({ ok: true })
}

function dayOf(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return yesterdayInColombia()
  if (typeof raw !== 'string' || !DAY.test(raw)) throw bad()
  return raw
}

/** GET /api/admin/ads-report/pdf?day=AAAA-MM-DD (sin día: ayer) · el PDF tal como saldría, para revisarlo antes de enviar. */
export async function adsReportPdf(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const day = dayOf(p.get('day'))
  const s = await settingsOf(session)
  const data = await userRpc<ReportData>(session.token, 'ads_daily_report_data', { p_day: day })
  const { pdf } = await buildReportPdf(data, rulesOf(s))
  return new Response(pdf as BodyInit, {
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="Reporte-Parasail-${day}.pdf"`, 'cache-control': 'no-store' },
  })
}

/** Envía el reporte del día a uno o varios números ya validados y guarda el resultado. */
export async function sendNow(session: Session, day: string, to: string[]): Promise<Response> {
  if (!to.length) throw new ApiError(400, 'no_recipients')
  const s = await settingsOf(session)
  const data = await userRpc<ReportData>(session.token, 'ads_daily_report_data', { p_day: day })
  const outcome = await sendReport({ day, to, settings: s, data })
  await saveResult(outcome)
  return json(outcome)
}

/** POST /api/admin/ads-report/send {day?} · «Enviar ahora» a todos los números activos (no cambia el envío automático del día). */
export async function adsReportSend(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  return sendNow(session, dayOf(body.day), await activeRecipients())
}
