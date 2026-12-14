import { env } from './env.js'
import { balanceDue } from '../../src/lib/pricing.js'
import { logIntegration } from './integration-log.js'
import type { BookingRow } from './store.js'

/**
 * Respaldo en Google Sheets mediante un Apps Script publicado como aplicación web
 * (ver google-apps-script/Code.gs). Es solo respaldo: si falla, no interrumpe la reserva.
 */
export async function backupToSheet(booking: BookingRow, event: string): Promise<void> {
  const url = env.sheetsUrl()
  const secret = env.sheetsSecret()
  if (!url || !secret) return
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' }, // evita preflight en Apps Script
      body: JSON.stringify({ secret, event, booking: { ...booking, balance_cop: booking.balance_cop ?? balanceDue(booking.total_cop, booking.amount_due_cop) } }),
      signal: AbortSignal.timeout(20_000), // Apps Script puede tardar (arranque en frío); corre en segundo plano
    })
    if (!res.ok) {
      console.error('[sheets] respuesta', res.status)
      await logIntegration('sheets', 'error', `La hoja respondió ${res.status} al respaldar (${event})`, { bookingId: booking.id, detail: { event, status: res.status } })
    }
  } catch (e) {
    console.error('[sheets] respaldo fallido', e)
    await logIntegration('sheets', 'error', `Respaldo en la hoja fallido (${event})`, { bookingId: booking.id, detail: { event, error: String(e).slice(0, 300) } })
  }
}

export interface SheetDeleteResult {
  status: 'removed' | 'not_configured' | 'failed'
  removed: number
}

/**
 * Quita de la hoja de Google las filas de reservas eliminadas. Mejor esfuerzo: si falla, la eliminación en Supabase ya ocurrió y el
 * resultado se informa al administrador (y queda en la bitácora de integraciones) para borrar esas filas a mano.
 * Requiere la versión del Apps Script que incluye la acción `delete`.
 */
export async function deleteFromSheet(ids: string[]): Promise<SheetDeleteResult> {
  const url = env.sheetsUrl()
  const secret = env.sheetsSecret()
  if (!url || !secret) return { status: 'not_configured', removed: 0 }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret, action: 'delete', ids }),
      signal: AbortSignal.timeout(20_000), // la reserva ya se borró de la base: no se deja la pantalla esperando a la hoja más de 20 s
    })
    const data = (await res.json().catch(() => null)) as { ok?: boolean; removed?: number } | null
    if (!res.ok || !data?.ok || typeof data.removed !== 'number') throw new Error(`respuesta ${res.status}`)
    return { status: 'removed', removed: data.removed }
  } catch (e) {
    await logIntegration('sheets', 'error', 'No se pudieron borrar de la hoja las filas de reservas eliminadas', { detail: { ids, error: String(e).slice(0, 300) } })
    return { status: 'failed', removed: 0 }
  }
}

/** Fila de admin_bookings (lo necesario para la hoja). */
export interface ManualSheetRow {
  id: string; created_at: string; date: string; source: string; sale_channel: string | null; plan_name: string | null; experience_id: string
  start_time: string | null; adults: number; children: number; payable_cop: number; net_paid_cop: number
  holder_name: string; holder_email: string; holder_phone: string; lodging: string; booking_status: string
}

const EXP_NAMES: Record<string, string> = { parasail: 'Parasail' }
const hourLabel = (hhmm: string | null): string => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
  if (!m) return ''
  const h = Number(m[1])
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'p. m.' : 'a. m.'}`
}

/**
 * Adapta una venta manual (WhatsApp / llamada) al formato que ya entiende el Apps Script, sin tener que publicarlo de nuevo:
 * Experiencia = el producto vendido; Horario = la hora; Total = valor con descuento; «Pagado» = lo cobrado (verificado);
 * Saldo = lo que falta. Una venta cancelada sale como «Reembolsada/anulada» para que no cuente como saldo por cobrar.
 */
export function manualToSheet(r: ManualSheetRow): { booking: BookingRow; event: string } {
  const cancelled = r.booking_status === 'cancelled'
  const booking: BookingRow = {
    id: r.id, created_at: r.created_at, status: cancelled ? 'refunded' : 'paid',
    experience_id: r.plan_name || EXP_NAMES[r.experience_id] || r.experience_id,
    date: r.date, slot_id: hourLabel(r.start_time), duration_id: 'manual', adults: r.adults, children: r.children,
    total_cop: r.payable_cop, amount_due_cop: r.net_paid_cop, balance_cop: cancelled ? 0 : Math.max(r.payable_cop - r.net_paid_cop, 0),
    lang: 'es', holder_name: r.holder_name, holder_email: r.holder_email ?? '', holder_phone: r.holder_phone, lodging: r.lodging ?? '',
    bold_link_id: null, bold_payment_url: null, bold_payment_id: null, paid_at: null,
  }
  const channel = r.sale_channel === 'call' ? 'llamada' : 'WhatsApp'
  return { booking, event: cancelled ? `Venta por ${channel} · cancelada` : `Venta por ${channel}` }
}
