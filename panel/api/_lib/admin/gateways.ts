import { ApiError, json } from '../http.js'
import { env } from '../env.js'
import { providerConfigured, resetProviderCache } from '../gateway.js'
import { logIntegration } from '../integration-log.js'
import { createPendingSiteTemplate, fetchTemplate, PENDING_BODY } from '../superchat.js'
import { requireRole, type Session } from './session.js'
import { serviceFetch, userRest } from './supabase.js'

/**
 * GET /api/admin/payment-gateway (solo administrador) · Pagos → Transacciones en línea → «Pasarela»: la pasarela activa, las comisiones
 * guardadas, si cada pasarela tiene sus llaves en Vercel (sin mostrarlas nunca) y la dirección del aviso que hay que registrar en cada una.
 * `migration_pending` si la tabla aún no existe (migración 20270225000000 sin aplicar): el panel lo dice y todo sigue cobrando con Bold.
 */
export async function paymentGatewayGet(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const site = env.siteUrl() ?? ''
  const gateways = {
    bold: { configured: providerConfigured('bold'), mode: env.boldMode(), webhook: `${site}/api/bold-webhook`, reconcile: !!env.boldApiKey() },
    wompi: {
      configured: providerConfigured('wompi'),
      mode: env.wompiMode(),
      webhook: `${site}/api/wompi-webhook`,
      reconcile: !!env.wompiPrivateKey(),
      // Qué llaves faltan (solo los nombres de las variables, nunca sus valores).
      missing: [
        !env.wompiPublicKey() && 'WOMPI_PUBLIC_KEY',
        !env.wompiPrivateKey() && 'WOMPI_PRIVATE_KEY',
        !env.wompiEventsSecret() && 'WOMPI_EVENTS_SECRET',
        !env.wompiIntegritySecret() && 'WOMPI_INTEGRITY_SECRET',
      ].filter(Boolean),
    },
  }
  try {
    const { data } = await userRest<Record<string, unknown>[]>(session.token, 'payment_gateway_settings?select=*&limit=1')
    return json({ settings: data[0] ?? null, gateways, template: await templateState(data[0]?.wompi_pending_template_id) })
  } catch {
    return json({ settings: null, migration_pending: true, gateways })
  }
}

/** Estado de la plantilla «completa tu pago» de Wompi: cuál se usa (variable de Vercel o la creada desde el panel) y su aprobación en Meta. */
async function templateState(saved: unknown): Promise<{ id: string | null; source: 'env' | 'panel' | null; status: string | null; name: string | null }> {
  const fromEnv = env.superchatPendingSiteTemplate()
  const id = fromEnv ?? (typeof saved === 'string' && saved ? saved : null)
  if (!id) return { id: null, source: null, status: null, name: null }
  const t = await fetchTemplate(id)
  return { id, source: fromEnv ? 'env' : 'panel', status: 'error' in t ? null : (t.status ?? null), name: 'error' in t ? null : (t.name ?? null) }
}

/**
 * POST /api/admin/payment-gateway/template (solo administrador) · crea en Superchat la plantilla `parasail_pago_pendiente_web` («completa tu pago» para
 * cobros de Wompi, con el botón a nuestra web) y guarda su id: queda en uso apenas Meta la apruebe, sin tocar Vercel. Copia el texto de la
 * `pago_pendiente` actual si se puede leer (así dicen lo mismo). Repetirlo no la duplica.
 */
export async function paymentGatewayCreateTemplate(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const site = env.siteUrl()
  if (!site) throw new ApiError(503, 'site_url_not_configured')
  if (!env.superchatApiKey()) throw new ApiError(503, 'superchat_not_configured')
  let body = PENDING_BODY
  const original = env.superchatTemplate('pendingCustomer')
  if (original) {
    const t = await fetchTemplate(original)
    if (!('error' in t) && t.body && /\{\{4\}\}/.test(t.body) && !/\{\{5\}\}/.test(t.body)) body = t.body
  }
  const r = await createPendingSiteTemplate(site, body)
  if ('error' in r) {
    await logIntegration('whatsapp', 'error', `No se pudo crear la plantilla parasail_pago_pendiente_web en Superchat (${r.error}).`)
    throw new ApiError(502, r.error === 'waba_not_found' || r.error === 'superchat_channel_not_configured' ? r.error : 'template_create_failed')
  }
  const res = await serviceFetch('/rest/v1/payment_gateway_settings?id=eq.1', { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ wompi_pending_template_id: r.id }) })
  if (!res.ok) throw new ApiError(502, 'storage_error')
  resetProviderCache()
  await logIntegration('whatsapp', 'info', `${session.me.full_name} ${r.existed ? 'conectó la plantilla existente' : 'creó la plantilla'} parasail_pago_pendiente_web en Superchat (estado: ${r.status ?? 'enviada a Meta'}).`, { detail: { id: r.id, by: session.me.id } })
  return json({ id: r.id, status: r.status ?? null, existed: r.existed })
}
