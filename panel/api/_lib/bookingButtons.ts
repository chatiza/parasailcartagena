import { serviceFetch } from './admin/supabase.js'
import { logIntegration } from './integration-log.js'
import { timeOf } from './onsiteSales.js'
import { whoTapped, type TapMessage, type Tapper } from './quotePayChoice.js'
import { ownerOrAdminNumbers } from './recipients.js'
import { isConfirmReservationTap } from './reservationPdf.js'
import { sendText } from './superchat.js'
import { todayInColombia } from './validate.js'
import { messages, sendMessages, shortDate, shortExperienceName } from './whatsapp-notify.js'

/**
 * Los botones de las plantillas de reserva que no responde nadie más:
 *  · «Confirmo mi asistencia» (`parasail_reserva_pago_en_sitio`) y «Confirmar reserva» (`parasail_reserva_confirmada`) de una venta sin PDF
 *    (hecha en la web): le llega el resumen de su próxima reserva.
 *  · «Hablar con un asesor» (`parasail_confirma_tu_reserva`): se le dice que ya le escriben y se le avisa a su asesor.
 * Si no se encuentra su reserva, se le responde igual y el aviso va a los administradores, para que nadie quede sin atender.
 */

type Tap = 'attendance' | 'confirm' | 'advisor'

/** Qué botón tocó (el texto exacto del botón, con o sin emoji). Lo demás, null: lo atiende el equipo. */
export function bookingTapOf(body: unknown): Tap | null {
  if (typeof body !== 'string' || body.length > 40) return null
  if (isConfirmReservationTap(body)) return 'confirm'
  const t = body.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (t === 'confirmo mi asistencia') return 'attendance'
  if (t === 'hablar con un asesor') return 'advisor'
  return null
}

interface Booking {
  id: string; holder_name: string; holder_phone: string | null; plan_name: string | null; experience_id: string
  date: string; slot_id: string | null; start_time: string | null; advisor_id: string | null
}
interface Quote { first_name: string; last_name: string; phone: string | null; wa_handle_id: string | null; created_by: string | null }

const last10 = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '').slice(-10)
const firstName = (full: string): string => full.trim().split(/\s+/)[0] ?? ''

async function rows<T>(path: string): Promise<T[]> {
  const res = await serviceFetch(`/rest/v1/${path}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T[]
}

/** Su próxima reserva confirmada (de hoy en adelante), por los últimos 10 dígitos del celular. */
async function nextBooking(who: Tapper, now: number): Promise<Booking | null> {
  if (!who.digits) return null
  const list = await rows<Booking>(`bookings?booking_status=in.(confirmed,rescheduled)&date=gte.${todayInColombia(now)}&select=id,holder_name,holder_phone,plan_name,experience_id,date,slot_id,start_time,advisor_id&order=date.asc,start_time.asc&limit=1000`)
  return list.find((b) => last10(b.holder_phone) === who.digits.slice(-10)) ?? null
}

/** Su cotización más reciente (30 días), por celular o por el chat de su usuario de WhatsApp: para saber quién es su asesor. */
async function lastQuote(who: Tapper, now: number): Promise<Quote | null> {
  const since = new Date(now - 30 * 86_400_000).toISOString()
  const list = await rows<Quote>(`quotes?created_at=gte.${encodeURIComponent(since)}&select=first_name,last_name,phone,wa_handle_id,created_by&order=created_at.desc&limit=1000`)
  return list.find((q) => (who.digits ? last10(q.phone) === who.digits.slice(-10) : !!who.handle && q.wa_handle_id === who.handle)) ?? null
}

/** Aviso de Superchat de un mensaje que entra: si es uno de estos botones, le responde al cliente. Devuelve si era eso. Nunca lanza. */
export async function handleBookingButton(message: TapMessage | undefined, now = Date.now()): Promise<boolean> {
  try {
    const tap = bookingTapOf(message?.content?.body)
    if (!tap) return false
    const who = await whoTapped(message)
    if (!who) {
      await logIntegration('whatsapp', 'error', `Un cliente tocó «${message?.content?.body}» y no se pudo saber quién es: respóndele en Superchat`)
      return false
    }
    // Si la base falla, el cliente recibe su respuesta igual y el aviso va a los administradores.
    const booking = await nextBooking(who, now).catch(() => null)
    const quote = booking ? null : await lastQuote(who, now).catch(() => null)
    const full = booking?.holder_name ?? (quote ? `${quote.first_name} ${quote.last_name}`.trim() : '')
    const hi = firstName(full) ? `, ${firstName(full)}` : ''
    const time = booking ? timeOf(booking) : ''
    const what = booking ? `${booking.plan_name?.trim() || shortExperienceName(booking.experience_id)} · ${shortDate(booking.date)}${time ? ` · ${time}` : ''}` : ''
    const confirmed = tap !== 'advisor' && !!booking

    const text = confirmed
      ? `${tap === 'attendance' ? `¡Perfecto${hi}! Quedó confirmada tu asistencia ✅` : `¡Listo${hi}! Tu reserva está confirmada ✅`}\n\n🪂 ${what}\n⚓ Salida: Muelle de los Pegasos\n\nSi algo cambia, escríbenos por aquí.`
      : tap === 'advisor'
        ? `¡Claro${hi}! Un asesor te escribe por aquí lo antes posible 🙌`
        : `¡Gracias${hi}! Recibimos tu mensaje. Un asesor revisa tu reserva y te escribe por aquí 🙌`
    const r = await sendText(who.to, text)
    const label = tap === 'advisor' ? 'Hablar con un asesor' : tap === 'attendance' ? 'Confirmo mi asistencia' : 'Confirmar reserva'
    await logIntegration('whatsapp', r.ok ? 'info' : 'error', `El cliente tocó «${label}»${what ? ` (${what})` : ''} ${r.ok ? 'y recibió respuesta' : `pero NO salió la respuesta (${r.reason})`}`, { bookingId: booking?.id ?? null })

    // Al asesor solo cuando alguien tiene que hacer algo: pidió hablar, no se encontró su reserva o la respuesta no salió.
    if (!confirmed || !r.ok) {
      const contact = who.digits ? `+${who.digits}` : who.username ? `@${who.username}` : 'su chat de WhatsApp'
      const detail = tap === 'advisor' ? 'Pidió hablar con un asesor · escríbele ya' : confirmed ? `Tocó «${label}» y no le salió la respuesta · escríbele` : `Tocó «${label}» y no se encontró su reserva · revísala y escríbele`
      const to = await ownerOrAdminNumbers(booking?.advisor_id ?? quote?.created_by ?? null)
      if (to.length) await sendMessages(messages(to.map((n) => ({ kind: 'pendingAdvisor' as const, to: n, variables: [`${full || 'Cliente'} · ${contact}`, what ? `${detail} · ${what}` : detail, who.digits || '0'], chat: { conversation: who.conversation, handle: who.handle, username: who.username } }))), booking?.id)
    }
    return true
  } catch (e) {
    console.error('[reserva] botón', e)
    return false
  }
}
