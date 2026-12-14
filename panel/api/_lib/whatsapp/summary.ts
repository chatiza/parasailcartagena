import { ApiError } from '../http.js'
import { briefingData, type Briefing } from '../craby.js'
import { logIntegration } from '../integration-log.js'
import { serviceFetch } from '../admin/supabase.js'
import { withSession } from '../telegram/session.js'
import { eveningHtml, morningHtml } from '../telegram/summary.js'
import { sendTemplate, sendText, waConfig, WhatsappError } from './cloud.js'
import { htmlToWa } from './format.js'

/**
 * Los resúmenes programados de Copiloto por WhatsApp (mañana y cierre del día), SIN IA: los mismos de Telegram, consultados con la sesión de
 * cada persona (cada asesor ve lo suyo).
 *
 * La regla de las 24 horas de WhatsApp: si la persona le escribió a Copiloto en las últimas 24 horas, el resumen sale completo como texto
 * (gratis). Si no, sale con la plantilla aprobada que configure el administrador (la cobra Meta): su nombre, el resumen en una línea y un
 * botón «Ver detalle» que, al tocarlo, abre la ventana y Copiloto responde con el resumen completo. Sin plantilla, ese día no le llega.
 */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** El resumen en una línea (las variables de una plantilla no pueden llevar saltos de línea). */
export function briefLine(b: Briefing, kind: 'morning' | 'evening'): string {
  const parts: string[] = []
  if (kind === 'morning' && b.today.bookings !== null) parts.push(`hoy ${plural(b.today.bookings, 'reserva', 'reservas')}${b.today.pax ? ` (${plural(b.today.pax, 'persona', 'personas')})` : ''}`)
  if (b.tomorrow.bookings !== null) parts.push(`mañana ${plural(b.tomorrow.bookings, 'reserva', 'reservas')}${b.tomorrow.owing ? ` (${b.tomorrow.owing} con saldo)` : ''}`)
  if (b.radar?.unanswered) parts.push(plural(b.radar.unanswered, 'chat sin responder', 'chats sin responder'))
  parts.push(b.pending ? plural(b.pending, 'pendiente', 'pendientes') : 'sin pendientes')
  return parts.join(' · ')
}

interface Due { user_id: string; email: string; wa_id: string; name: string; role: string; window_open: boolean; template: string | null; template_lang: string }

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  if (!res.ok) throw new ApiError(res.status === 404 ? 503 : 502, `craby_wa_${fn}`)
  return (await res.json()) as T
}

/**
 * A quien le toca (ya pasó la hora en Colombia, está vinculado y lo quiere): se APARTA antes de mandarlo (dos revisiones a la vez no lo
 * duplican) y se anota cómo salió (texto o plantilla). Como mucho `max` por revisión: los demás salen en la siguiente (5 minutos después).
 */
export async function runWhatsappSummaries(max = 6): Promise<{ sent: number; failed: number }> {
  const c = waConfig()
  if (!c) return { sent: 0, failed: 0 }
  let sent = 0
  let failed = 0
  let budget = max
  for (const kind of ['morning', 'evening'] as const) {
    const due = await rpc<Due[]>('craby_wa_notifications_due', { p_kind: kind })
    for (const u of due) {
      if (budget <= 0) return { sent, failed }
      if (!(await rpc<boolean>('craby_wa_notification_claim', { p_user: u.user_id, p_kind: kind }))) continue
      budget--
      let via: 'text' | 'template' = u.window_open ? 'text' : 'template'
      try {
        if (!u.window_open && !u.template) throw new ApiError(409, 'outside_window')
        await withSession(u, async (s) => {
          const b = await briefingData(s)
          if (u.window_open) {
            const html = kind === 'morning' ? morningHtml(b, true) : await eveningHtml(s, b)
            await sendText(c, u.wa_id, htmlToWa(html).replace('/pendientes', '«pendientes»'))
          } else {
            via = 'template'
            const first = (b.name || u.name).split(' ')[0] || 'equipo'
            await sendTemplate(c, u.wa_id, u.template!, u.template_lang, [first, briefLine(b, kind)], kind === 'morning' ? 'cmd:hoy' : 'cmd:cierre')
          }
        })
        await rpc('craby_wa_notification_done', { p_user: u.user_id, p_kind: kind, p_status: 'sent', p_via: via })
        sent++
      } catch (e) {
        failed++
        const code = e instanceof WhatsappError ? `meta_${e.code || e.status}` : e instanceof ApiError ? e.code : 'error'
        await rpc('craby_wa_notification_done', { p_user: u.user_id, p_kind: kind, p_status: 'failed', p_via: via, p_error: code }).catch(() => undefined)
        const why = code === 'outside_window'
          ? 'no le ha escrito a Copiloto en 24 horas y no hay plantilla configurada'
          : e instanceof WhatsappError ? e.description : code
        await logIntegration('craby_whatsapp', code === 'outside_window' ? 'info' : 'warning', `Resumen ${kind === 'morning' ? 'de la mañana' : 'del cierre'} de Copiloto por WhatsApp NO salió para ${u.name} (${why})`, {
          detail: { user: u.user_id, kind, code },
        })
      }
    }
  }
  return { sent, failed }
}
