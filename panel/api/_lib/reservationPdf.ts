import { quotePdfName } from '../../src/lib/quotes.js'
import { whoTapped, type TapMessage, type Tapper } from './quotePayChoice.js'
import { serviceFetch } from './admin/supabase.js'
import { logIntegration } from './integration-log.js'
import { clientUrl, quoteByToken, quotePdf } from './quotes.js'
import { sendMedia, sendText, uploadFile } from './superchat.js'

/**
 * El cliente tocó «Confirmar reserva» en `reserva_confirmada` (el mensaje de pago recibido): le llega solo el PDF de SU reserva, actualizado
 * (lo que abonó y el saldo, en vivo de sus reservas). Es para las ventas que salieron de una cotización (pagada en línea o convertida en
 * el panel); una reserva hecha en la web no tiene PDF: esa la responde `handleBookingButton` (bookingButtons.ts).
 */

/** ¿Tocó «Confirmar reserva»? (el texto del botón, o escrito a mano). */
export function isConfirmReservationTap(body: unknown): boolean {
  if (typeof body !== 'string' || body.length > 40) return false
  const t = body.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t === 'confirmar reserva' || t === 'confirmo reserva' || t === 'confirmo mi reserva'
}

const last10 = (v: unknown): string => (typeof v === 'string' ? v.replace(/\D/g, '').slice(-10) : '')

/** La cotización vendida más reciente de ese cliente (últimos 3 días): por su celular o por el chat de su usuario de WhatsApp. null si no hay. */
async function recentSoldQuote(who: Tapper, now: number): Promise<{ id: string; slug: string; first_name: string } | null> {
  const since = new Date(now - 3 * 86_400_000).toISOString()
  const res = await serviceFetch(`/rest/v1/quotes?status=eq.sold&sold_at=gte.${encodeURIComponent(since)}&select=id,slug,phone,first_name,sold_at,wa_handle_id&order=sold_at.desc&limit=200`)
  if (!res.ok) return null
  const rows = (await res.json()) as { id: string; slug: string; phone: string | null; first_name: string; wa_handle_id?: string | null }[]
  return rows.find((r) => (who.digits ? last10(r.phone) === who.digits.slice(-10) : !!who.handle && r.wa_handle_id === who.handle)) ?? null
}

/** Aviso de Superchat de un mensaje que entra: si es «Confirmar reserva» de una venta de cotización, le manda el PDF. Nunca lanza. */
export async function handleConfirmReservationTap(message: TapMessage | undefined, now = Date.now()): Promise<boolean> {
  try {
    if (!isConfirmReservationTap(message?.content?.body)) return false
    const who = await whoTapped(message)
    if (!who) return false
    const sold = await recentSoldQuote(who, now)
    if (!sold) return false
    const q = await quoteByToken(sold.slug, false)
    if (!q) return false
    const to = who.to
    const name = sold.first_name.trim().split(/\s+/)[0] || sold.first_name
    const file = await uploadFile({ bytes: await quotePdf(q, clientUrl(q.slug)), filename: quotePdfName(q.code, q.state), mimeType: 'application/pdf' })
    if (!file.ok) {
      await logIntegration('whatsapp', 'error', `Reserva ${q.code}: el cliente tocó «Confirmar reserva» pero NO se pudo subir el PDF (${file.reason}): mándaselo desde la ficha («Enviar PDF»)`, { detail: { quoteId: sold.id } })
      return true
    }
    await sendText(to, `¡Listo, ${name}! Aquí tienes tu reserva 👇`)
    const r = await sendMedia(to, file.id)
    await logIntegration('whatsapp', r.ok ? 'info' : 'error', r.ok
      ? `Reserva ${q.code}: el cliente tocó «Confirmar reserva» y recibió el PDF actualizado`
      : `Reserva ${q.code}: el cliente tocó «Confirmar reserva» pero NO salió el PDF (${r.reason}): mándaselo desde la ficha («Enviar PDF»)`, { detail: { quoteId: sold.id } })
    return true
  } catch (e) {
    console.error('[reserva] confirmar', e)
    return false
  }
}
