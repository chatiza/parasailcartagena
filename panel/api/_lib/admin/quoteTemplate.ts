import { quotePdfName } from '../../../src/lib/quotes.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { clientUrl, quoteByToken, quotePdf as renderPdf } from '../quotes.js'
import { fetchTemplate, sendTemplate, uploadFile } from '../superchat.js'
import { panelIdsFor, pickTemplate } from '../templates.js'
import { buttonSuffix } from './confirmReminder.js'
import { labelQuoteSent, quoteOf, quotePlanText, recipientOf } from './quotes.js'
import { serviceFetch, userRpc } from './supabase.js'
import type { Session } from './session.js'

/**
 * POST /api/admin/quotes/:id/send-template · la cotización con PLANTILLA (`cotizacion_pdf`), para el cliente que no ha escrito en las
 * últimas 24 h (sin plantilla WhatsApp no deja escribirle). Un solo mensaje: el PDF de la cotización como encabezado (documento), su nombre
 * y el plan, y el botón «Ver mi cotización» al enlace (donde paga):
 *   [Cotizacion-0037.pdf]  «Hola Karina, aquí tienes tu cotización de Parasail para el sáb 28 nov · 2 personas. En el documento encuentras
 *    el detalle, los precios y las condiciones.»  [Ver mi cotización]
 * Igual que el envío normal: queda compartida y la conversación recibe la etiqueta de cotización enviada. Solo con la plantilla aprobada;
 * respeta la lista «no contactar» de Campañas. El botón de enlace se completa con lo que le falta a su URL base (como el recordatorio de
 * confirmación); si la base no lleva a la cotización, no se envía.
 * → { ok: true } o { ok: false, reason, base? } (200: el panel muestra el motivo).
 */

const firstName = (full: string): string => full.trim().split(/\s+/)[0] || 'Hola'

export async function quoteSendTemplate(session: Session, id: string): Promise<Response> {
  const quote = await quoteOf(session, id)
  if (quote.status !== 'open') throw new ApiError(409, 'quote_closed')
  if (quote.online_paid_cop !== null && quote.online_paid_cop !== undefined) throw new ApiError(409, 'quote_paid_online')
  const { to, dest, phone } = await recipientOf(session, quote)
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')
  const q = await quoteByToken(quote.slug, false)
  if (!q) throw new ApiError(404, 'not_found')
  if (q.state === 'expired') throw new ApiError(409, 'quote_expired')
  const url = clientUrl(q.slug)
  if (!url) throw new ApiError(503, 'site_url_missing')
  if (phone) {
    const optout = await serviceFetch(`/rest/v1/campaign_optouts?phone=eq.${encodeURIComponent(phone)}&select=phone`)
    if (optout.ok && ((await optout.json()) as unknown[]).length) return json({ ok: false, reason: 'opted_out' })
  }
  const templateId = pickTemplate('quotePdf', await panelIdsFor(['quotePdf']))
  if (!templateId) return json({ ok: false, reason: 'template_not_configured' })
  const info = await fetchTemplate(templateId).catch(() => null)
  if (!info || 'error' in info) return json({ ok: false, reason: 'network_error' })
  if (info.status !== 'approved') return json({ ok: false, reason: 'template_pending' })

  const variables = [firstName(String(quote.first_name ?? '')), quotePlanText(q.items)]
  const link = info.buttons.find((b) => /url/i.test(b.type) && b.target && /\{\{[^}]*\}\}/.test(b.target))
  if (link) {
    const suffix = buttonSuffix(link.target!, url)
    if (!suffix) return json({ ok: false, reason: 'button_url_mismatch', base: link.target!.replace(/\{\{[^}]*\}\}.*$/, '') })
    variables.push(suffix)
  }
  // Solo las variables que tenga la plantilla (una versión sin botón recibe las 2 del cuerpo).
  const send = info.variables.length ? variables.slice(0, info.variables.length) : variables

  const fail = async (reason: string, detail: unknown): Promise<Response> => {
    await logIntegration('whatsapp', 'error', `Cotización ${q.code} con plantilla (PDF): NO salió (${reason}) → ${dest}`, { detail: { quoteId: quote.id, ...(detail as object) } })
    return json({ ok: false, reason })
  }
  const file = await uploadFile({ bytes: await renderPdf(q, url), filename: quotePdfName(q.code, q.state), mimeType: 'application/pdf' })
  if (!file.ok) return fail(file.reason === 'network_error' ? 'network_error' : 'upload_failed', { reason: file.reason, status: file.status, response: file.detail })
  const r = await sendTemplate({ to, templateId, variables: send, fileId: file.id })
  if (!r.ok) return fail(r.status === 429 ? 'rate_limited' : r.reason === 'network_error' ? 'network_error' : 'rejected', { reason: r.reason, status: r.status, response: r.detail })

  // Constancia: compartida y con la etiqueta de cotización enviada, como el envío normal. Si falla, el mensaje ya salió.
  await userRpc(session.token, 'mark_quote_sent', { p_id: quote.id }).catch((e: unknown) => console.error('[cotización] mark_quote_sent falló', e))
  await labelQuoteSent({ quoteId: quote.id as string, dest, q }, r.conversationId)
  await logIntegration('whatsapp', 'info', `Cotización ${q.code} enviada con plantilla (PDF de encabezado; el cliente no había escrito en 24 h) → ${dest}`, {
    detail: { quoteId: quote.id, by: session.me.id },
  })
  return json({ ok: true })
}
