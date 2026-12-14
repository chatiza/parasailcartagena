import { normalizePhone, renderTemplate } from '../../../src/lib/campaigns.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { sendTemplate } from '../superchat.js'
import { panelIdsFor, pickTemplate } from '../templates.js'
import { templateViews, usableTemplate } from './campaigns.js'
import { isUuid } from './lists.js'
import { requireRole, type Session } from './session.js'
import { serviceFetch, userRest, userRpc } from './supabase.js'

/**
 * Reservas → Potenciales · «Enviar plantilla»: el asesor elige una plantilla de WhatsApp aprobada, revisa los datos (llenados desde la ficha)
 * y el servidor la envía por Superchat, sin buscar la conversación en WhatsApp.
 *  - Destino: el celular del potencial (E.164) y, si no hay número, el id del handle de WhatsApp del contacto en Superchat (`ch_…`).
 *  - Respeta la lista «no contactar» de Campañas.
 *  - Si Superchat lo acepta, queda como seguimiento (prospect_template_sent, con la sesión del asesor: Auditoría sabe quién fue).
 */

const bad = (code: string) => new ApiError(400, code)

/** GET /api/admin/prospect-templates · plantillas que se pueden enviar y la sugerida (la de «recordatorio a un potencial», si está configurada). */
export async function prospectTemplates(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const [{ templates, error }, ids] = await Promise.all([templateViews(), panelIdsFor(['prospectReminder'])])
  return json({ templates: templates.filter((t) => !t.blocker), suggested: pickTemplate('prospectReminder', ids) ?? null, ...(error ? { error } : {}) })
}

interface ProspectRow {
  id: string
  holder_phone: string
  wa_handle_id: string | null
  status: string
}

const clipValue = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 200) : '')

/** POST /api/admin/prospects/:id/send · { template_id, variables: string[] } */
export async function prospectSend(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  // Con la sesión del asesor: la RLS decide si puede verlo.
  const { data } = await userRest<ProspectRow[]>(session.token, `prospects?id=eq.${id}&select=id,holder_phone,wa_handle_id,status`)
  const p = data?.[0]
  if (!p) throw new ApiError(404, 'not_found')

  const tpl = await usableTemplate(body.template_id)
  const raw = Array.isArray(body.variables) ? body.variables : []
  const values = raw.map(clipValue)
  if (values.length !== tpl.positions.total) throw bad('variables_incomplete')
  if (values.some((v) => !v)) throw bad('missing_variables')

  const phone = normalizePhone(p.holder_phone)
  const to = phone ?? p.wa_handle_id
  if (!to) throw bad('no_recipient')
  if (phone) {
    const res = await serviceFetch(`/rest/v1/campaign_optouts?phone=eq.${encodeURIComponent(phone)}&select=phone`)
    const rows = res.ok ? ((await res.json()) as unknown[]) : []
    if (rows.length) throw bad('opted_out')
  }
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')

  const r = await sendTemplate({ to, templateId: tpl.id, variables: values })
  const dest = phone ? `…${phone.slice(-4)}` : 'handle de WhatsApp'
  await logIntegration('superchat_prospects', r.ok ? 'info' : 'error', `Plantilla a un potencial (${tpl.name}): ${r.ok ? 'Superchat aceptó el mensaje' : `NO enviada (${r.reason})`} → ${dest}`, {
    detail: { template: tpl.id, prospect: id, status: r.status, response: r.detail },
  })
  if (r.ok) await userRpc(session.token, 'prospect_template_sent', { p_id: id, p_template: tpl.name })
  return json({ ok: r.ok, reason: r.reason ?? null, detail: r.ok ? null : (r.detail ?? null), via: phone ? 'phone' : 'handle', text: renderTemplate(tpl.body, values) })
}
