import { sanitizeMapping, type VarMapping } from '../../../src/lib/campaigns.js'
import { KINDS, planAuto, runAuto, sampleText, type AutoKind, type AutoSettings, type Db } from '../autoCrossSell.js'
import { ApiError, json } from '../http.js'
import { usableTemplate } from './campaigns.js'
import { requireRole, type Session } from './session.js'
import { userRest, userRpc } from './supabase.js'

/**
 * Campañas → Automática (solo administrador): los ajustes de la venta cruzada automática (`/api/admin/auto-cross-sell`) y de la recompra
 * automática (`/api/admin/auto-rebuy`), la vista previa de hoy (sin enviar nada) y «Armar la de hoy ahora». El envío lo hace la tarea
 * programada (`/api/campaigns?task=auto`, cada 15 min) con `runAuto`.
 */

const bad = (code: string) => new ApiError(400, code)
const userDb = (token: string): Db => ({
  get: async (path) => (await userRest(token, path)).data as never,
  rpc: (fn, args = {}) => userRpc(token, fn, args),
})

/** GET /api/admin/auto-cross-sell (o auto-rebuy) · los ajustes, si el envío de Campañas está encendido y a cuántos se les ha escrito. */
export async function autoCrossSellGet(session: Session, kind: AutoKind = 'cross_sell'): Promise<Response> {
  requireRole(session, 'admin')
  const t = session.token
  const def = KINDS[kind]
  const [settings, campaign, sent, referrals] = await Promise.all([
    userRest<AutoSettings[]>(t, `${def.table}?select=*&limit=1`),
    userRest<{ enabled: boolean }[]>(t, 'campaign_settings?select=enabled&limit=1'),
    userRest<unknown[]>(t, `${def.sent}?select=phone_key`, { range: [0, 0], count: true }),
    kind === 'rebuy' ? userRest<{ enabled: boolean }[]>(t, 'referral_settings?select=enabled&limit=1') : Promise.resolve(null),
  ])
  return json({
    settings: settings.data[0] ?? null, sending_enabled: campaign.data[0]?.enabled ?? false, sent_total: sent.total ?? 0,
    ...(referrals ? { referrals_enabled: referrals.data[0]?.enabled ?? false } : {}),
  })
}

interface Draft { templateId: string; mapping: VarMapping[] | null; sendHour: number; daysAfter: number; leadDays: number; consent: 'yes' | 'yes_unknown' }
function parseDraft(body: Record<string, unknown>, kind: AutoKind): Omit<Draft, 'mapping'> & { rawMapping: unknown } {
  const sendHour = Number(body.send_hour ?? 10)
  const daysAfter = Number(body.days_after ?? 1)
  const leadDays = Number(body.lead_days ?? 45)
  if (!Number.isInteger(sendHour) || sendHour < 6 || sendHour > 20) throw bad('invalid_hour')
  if (kind === 'cross_sell' && (!Number.isInteger(daysAfter) || daysAfter < 1 || daysAfter > 3)) throw bad('invalid_data')
  if (kind === 'rebuy' && (!Number.isInteger(leadDays) || leadDays < 15 || leadDays > 90)) throw bad('invalid_data')
  return { templateId: String(body.template_id ?? ''), rawMapping: body.mapping, sendHour, daysAfter, leadDays, consent: body.consent === 'yes_unknown' ? 'yes_unknown' : 'yes' }
}
const timing = (kind: AutoKind, d: Pick<Draft, 'daysAfter' | 'leadDays'>) => (kind === 'rebuy' ? { lead_days: d.leadDays } : { days_after: d.daysAfter })

/** POST /api/admin/auto-cross-sell/preview (o auto-rebuy/preview) · quiénes la recibirían hoy con esta plantilla y estas variables (no envía nada). */
export async function autoCrossSellPreview(session: Session, body: Record<string, unknown>, kind: AutoKind = 'cross_sell'): Promise<Response> {
  requireRole(session, 'admin')
  const d = parseDraft(body, kind)
  const tpl = await usableTemplate(d.templateId)
  const mapping = sanitizeMapping(d.rawMapping, tpl.positions.total)
  if (!mapping) throw bad('variables_incomplete')
  // Recompra: el código de referido de quien aún no tiene se crea al armar la campaña (con Referidos encendido); aquí se muestra así.
  let placeholder: string | undefined
  if (kind === 'rebuy') {
    const ref = await userRest<{ enabled: boolean }[]>(session.token, 'referral_settings?select=enabled&limit=1').catch(() => ({ data: [] as { enabled: boolean }[] }))
    if (ref.data[0]?.enabled) placeholder = '(su código)'
  }
  const plan = await planAuto(userDb(session.token), kind, { ...timing(kind, d), consent: d.consent }, mapping, new Date(), placeholder)
  return json({
    candidates: plan.candidates,
    eligible: plan.eligible.length,
    excluded: plan.excluded,
    samples: plan.eligible.slice(0, 5).map(({ c, values }) => ({ name: c.name, phone: c.phone, text: sampleText(tpl.body, values) })),
  })
}

/** POST /api/admin/auto-cross-sell (o auto-rebuy) · guarda los ajustes. Encenderla exige una plantilla que sirva y todas sus variables. */
export async function autoCrossSellSave(session: Session, body: Record<string, unknown>, kind: AutoKind = 'cross_sell'): Promise<Response> {
  requireRole(session, 'admin')
  const enabled = body.enabled === true
  const d = parseDraft(body, kind)
  const patch: Record<string, unknown> = { enabled, send_hour: d.sendHour, ...timing(kind, d), consent: d.consent, updated_by: session.me.id }
  if (d.templateId) {
    const tpl = await usableTemplate(d.templateId)
    const mapping = sanitizeMapping(d.rawMapping, tpl.positions.total)
    if (!mapping) throw bad('variables_incomplete')
    Object.assign(patch, { template_id: tpl.id, template_name: tpl.name.slice(0, 200), template_category: tpl.category.slice(0, 40), template_body: tpl.body.slice(0, 2000), mapping })
  } else if (enabled) {
    throw bad('template_required')
  }
  const { data } = await userRest<AutoSettings[]>(session.token, `${KINDS[kind].table}?singleton=eq.true`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(patch) })
  if (!data[0]) throw new ApiError(503, 'migration_pending')
  return json({ settings: data[0] })
}

/** POST /api/admin/auto-cross-sell/run (o auto-rebuy/run) · «Armar la de hoy ahora» (sin esperar la hora). No repite a nadie. */
export async function autoCrossSellRun(session: Session, kind: AutoKind = 'cross_sell'): Promise<Response> {
  requireRole(session, 'admin')
  return json(await runAuto(kind, { force: true }))
}
