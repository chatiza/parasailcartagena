import { ApiError, json } from '../http.js'
import { env } from '../env.js'
import { createPayChoiceTemplate, fetchTemplate } from '../superchat.js'
import { logIntegration } from '../integration-log.js'
import { panelSalesTemplateIds, pickTemplate, SALES_TEMPLATES, TEMPLATE_ID, type SalesTemplateKind } from '../templates.js'
import { requireRole, type Session } from './session.js'
import { userRest } from './supabase.js'

/**
 * Comunicación → WhatsApp → Plantillas (solo administrador): el ID en Superchat de las plantillas de ventas y recordatorios, guardado en
 * `whatsapp_template_settings` (una sola fila). Vale al instante, sin tocar Vercel ni redesplegar; vacío = la variable de Vercel.
 * Lecturas y escrituras con el JWT del administrador: la RLS de la tabla es la barrera real.
 */

const KINDS = Object.keys(SALES_TEMPLATES) as SalesTemplateKind[]
const COLUMNS = KINDS.map((k) => SALES_TEMPLATES[k].column) as string[]

type Row = Record<string, unknown>
/** La fila de ajustes, o `null` si la tabla aún no existe (falta aplicar el SQL). */
async function readRow(token: string): Promise<Row | null> {
  try {
    return (await userRest<Row[]>(token, 'whatsapp_template_settings?select=*&limit=1')).data[0] ?? null
  } catch (e) {
    if (e instanceof ApiError && e.code === 'migration_pending') return null
    throw e
  }
}

/** GET /api/admin/whatsapp-templates · cada plantilla: lo escrito en el panel, lo de Vercel, cuál se usa y su estado en Superchat. */
export async function getWhatsappTemplates(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const row = await readRow(session.token)
  const panel = panelSalesTemplateIds(row ?? undefined)
  const superchat = !!env.superchatApiKey() && !!env.superchatChannelId()
  const templates = Object.fromEntries(await Promise.all(KINDS.map(async (kind) => {
    const vercel = env.superchatTemplate(kind) ?? ''
    const id = pickTemplate(kind, panel) ?? ''
    const info = id && superchat ? await fetchTemplate(id) : null
    return [kind, { panel: panel[kind] ?? '', vercel, id, ...(info ? ('error' in info ? { error: info.error } : { name: info.name ?? null, status: info.status ?? null }) : {}) }] as const
  })))
  return json({ templates, superchat, editable: !!row && COLUMNS.every((c) => c in row) })
}

/** POST /api/admin/whatsapp-templates · cambia el ID de una o varias plantillas (solo las que vengan). Vacío = volver al de Vercel. */
export async function saveWhatsappTemplates(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const patch: Record<string, string> = {}
  for (const column of COLUMNS) {
    if (body[column] === undefined) continue
    const v = typeof body[column] === 'string' ? body[column].trim() : null
    if (v === null || (v !== '' && !TEMPLATE_ID.test(v))) throw new ApiError(400, 'invalid_template')
    patch[column] = v
  }
  if (!Object.keys(patch).length) throw new ApiError(400, 'invalid_data')
  const row = await readRow(session.token)
  if (!row) throw new ApiError(503, 'migration_pending')
  const { data } = await userRest<unknown[]>(session.token, 'whatsapp_template_settings?singleton=eq.true', {
    method: 'PATCH',
    body: JSON.stringify({ ...patch, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  if (!data.length) throw new ApiError(502, 'storage_error')
  return json({ ok: true })
}

/**
 * POST /api/admin/whatsapp-templates/pay-choice (solo administrador) · crea en Superchat la plantilla `parasail_forma_de_pago` de las cotizaciones
 * («¿Cómo prefieres pagar? 👇» con «Pagar en línea» → /pagar/<código> y «Transferencia») con la llave de Vercel, y deja su ID en el panel:
 * se usa apenas Meta la apruebe (mientras tanto sale la pregunta en texto). Repetirlo no la duplica.
 */
export async function createPayChoiceFromPanel(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const site = env.siteUrl()
  if (!site) throw new ApiError(503, 'site_url_not_configured')
  if (!env.superchatApiKey()) throw new ApiError(503, 'superchat_not_configured')
  const row = await readRow(session.token)
  if (!row || !('pay_choice_template_id' in row)) throw new ApiError(503, 'migration_pending')
  const r = await createPayChoiceTemplate(site)
  if ('error' in r) {
    await logIntegration('whatsapp', 'error', `No se pudo crear la plantilla parasail_forma_de_pago en Superchat (${r.error}).`)
    throw new ApiError(502, r.error === 'waba_not_found' || r.error === 'superchat_channel_not_configured' ? r.error : 'template_create_failed')
  }
  await userRest<unknown[]>(session.token, 'whatsapp_template_settings?singleton=eq.true', {
    method: 'PATCH',
    body: JSON.stringify({ pay_choice_template_id: r.id, updated_by: session.me.id }),
    headers: { prefer: 'return=minimal' },
  })
  await logIntegration('whatsapp', 'info', `${session.me.full_name} ${r.existed ? 'conectó la plantilla existente' : 'creó la plantilla'} parasail_forma_de_pago en Superchat (estado: ${r.status ?? 'enviada a Meta'}).`, { detail: { id: r.id, by: session.me.id } })
  return json({ id: r.id, status: r.status ?? null, existed: r.existed })
}
