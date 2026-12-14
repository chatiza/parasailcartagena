import { formatCOP } from '../../../src/lib/format.js'
import { ApiError, json } from '../http.js'
import { clientUrl, quoteByToken } from '../quotes.js'
import { fetchTemplate } from '../superchat.js'
import { panelIdsFor, pickTemplate } from '../templates.js'
import { messages, sendMessages } from '../whatsapp-notify.js'
import { quoteOf, quotePlanText, recipientOf } from './quotes.js'
import type { Session } from './session.js'
import { serviceFetch } from './supabase.js'

/**
 * POST /api/admin/quotes/:id/confirm-reminder · recordatorio de CONFIRMACIÓN (plantilla `confirma_tu_reserva`, Marketing, con botones),
 * manual desde la ficha de una cotización abierta y sin pagar:
 *   «Hola Karina, tu reserva de Parasail para el sáb 28 nov · 2 personas aún no está confirmada. Los cupos se asignan en orden de
 *    confirmación. Asegura el tuyo con un abono de $52.000 hoy mismo.»  [Confirmar mi reserva] [Hablar con un asesor]
 * El botón «Confirmar mi reserva» es un enlace con variable: se lee en Superchat su URL base y se manda lo que le falta para llegar al
 * enlace de la cotización (p. ej. base `https://parasailcartagena.com/cot/` → `k7p2qx9m`). Si la base no lleva a la cotización no se envía
 * (un botón roto no vende) y el panel dice cuál es la base. Respeta la lista «no contactar» de Campañas (es Marketing).
 * → { ok: true } o { ok: false, reason, base? } (200: el panel muestra el motivo).
 */

const firstName = (full: string): string => full.trim().split(/\s+/)[0] || 'Hola'

/** Lo que va en la variable del botón: la parte del enlace que la URL base no tiene. null si la base no lleva a ese enlace. */
export function buttonSuffix(target: string, url: string): string | null {
  const base = target.replace(/\{\{[^}]*\}\}.*$/, '').trim()
  const rest = url.startsWith(base) ? url.slice(base.length) : url.toLowerCase().startsWith(base.toLowerCase()) ? url.slice(base.length) : null
  return rest ? rest : null
}

export async function quoteConfirmReminder(session: Session, id: string): Promise<Response> {
  const quote = await quoteOf(session, id)
  if (quote.status !== 'open') throw new ApiError(409, 'quote_closed')
  if (quote.online_paid_cop !== null && quote.online_paid_cop !== undefined) throw new ApiError(409, 'quote_paid_online')
  const { to, phone } = await recipientOf(session, quote)
  const q = await quoteByToken(quote.slug, false)
  if (!q) throw new ApiError(404, 'not_found')
  if (q.state === 'expired') throw new ApiError(409, 'quote_expired')
  const url = clientUrl(q.slug)
  if (!url) throw new ApiError(503, 'site_url_missing')
  if (phone) {
    const optout = await serviceFetch(`/rest/v1/campaign_optouts?phone=eq.${encodeURIComponent(phone)}&select=phone`)
    if (optout.ok && ((await optout.json()) as unknown[]).length) return json({ ok: false, reason: 'opted_out' })
  }
  const templateId = pickTemplate('confirmCustomer', await panelIdsFor(['confirmCustomer']))
  if (!templateId) return json({ ok: false, reason: 'template_not_configured' })
  const info = await fetchTemplate(templateId).catch(() => null)
  if (!info || 'error' in info) return json({ ok: false, reason: 'network_error' })
  if (info.status !== 'approved') return json({ ok: false, reason: 'template_pending' })

  const variables = [firstName(String(quote.first_name ?? '')), quotePlanText(q.items), formatCOP(Number(quote.deposit_cop) || q.deposit_cop)]
  // Botón de enlace con variable: lo que le falta a su URL base para llegar a la cotización. Sin variable (enlace fijo) no se manda nada.
  const link = info.buttons.find((b) => /url/i.test(b.type) && b.target && /\{\{[^}]*\}\}/.test(b.target))
  if (link) {
    const suffix = buttonSuffix(link.target!, url)
    if (!suffix) return json({ ok: false, reason: 'button_url_mismatch', base: link.target!.replace(/\{\{[^}]*\}\}.*$/, '') })
    variables.push(suffix)
  }
  const [r] = await sendMessages(messages([{ kind: 'confirmCustomer', to, variables }]))
  if (!r?.ok) return json({ ok: false, reason: r?.status === 429 ? 'rate_limited' : r?.reason === 'network_error' ? 'network_error' : 'rejected' })
  await serviceFetch(`/rest/v1/quotes?id=eq.${quote.id as string}`, { method: 'PATCH', body: JSON.stringify({ confirm_reminded_at: new Date().toISOString() }) }).catch(() => undefined)
  return json({ ok: true })
}
