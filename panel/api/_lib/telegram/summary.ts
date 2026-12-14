import { parseISODate } from '../../../src/lib/dates.js'
import { env } from '../env.js'
import { ApiError } from '../http.js'
import { briefingData, type Briefing } from '../craby.js'
import { money } from '../aiAssist.js'
import { logIntegration } from '../integration-log.js'
import type { Session } from '../admin/session.js'
import { serviceFetch, userRest, userRpc } from '../admin/supabase.js'
import { todayInColombia } from '../validate.js'
import { esc } from './format.js'
import { sendMessage, TelegramError } from './bot.js'
import { withSession } from './session.js'

/**
 * Resúmenes SIN IA (no gastan): «/hoy» y los programados de la mañana y del cierre del día. Salen de los mismos datos que el resumen al
 * abrir Copiloto en el panel, consultados con la sesión de cada persona (cada asesor ve lo suyo).
 */

const DOW = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MON = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const longDate = (iso: string): string => {
  const d = parseISODate(iso)
  return d ? `${DOW[d.getDay()]} ${d.getDate()} de ${MON[d.getMonth()]}` : iso
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)

const ALERT_ICON: Record<string, string> = { danger: '🔴', warn: '🟠', info: '🔵', ok: '🟢' }

function dayLines(b: Briefing): string[] {
  const t = b.today
  const m = b.tomorrow
  return [
    t.bookings === null ? '• Hoy: no pude leer las reservas.' : `• Hoy: ${plural(t.bookings, 'reserva', 'reservas')}${t.pax ? `, ${plural(t.pax, 'persona', 'personas')}` : ''}${t.arriving ? ` · ${t.arriving} por llegar` : ''}`,
    m.bookings === null ? '• Mañana: no pude leer las reservas.' : `• Mañana: ${plural(m.bookings, 'reserva', 'reservas')}${m.pax ? `, ${plural(m.pax, 'persona', 'personas')}` : ''}${m.owing ? ` · <b>${m.owing} con saldo pendiente</b>` : ''}`,
  ]
}

function pendingLines(b: Briefing): string[] {
  if (!b.alerts.length) return ['✅ Sin pendientes por ahora.']
  return [`<b>Pendientes${b.pending ? ` (${b.pending})` : ''}</b>`, ...b.alerts.map((a) => `${ALERT_ICON[a.tone] ?? '•'} ${esc(a.text)}`)]
}

/** «/hoy» y el resumen de la mañana. */
export function morningHtml(b: Briefing, greet: boolean): string {
  return [
    greet ? `☀️ <b>Buenos días${b.name ? `, ${esc(b.name)}` : ''}.</b> Hoy es ${longDate(b.today.date)}.` : `📋 <b>Tu día</b> · ${longDate(b.today.date)}`,
    '',
    ...dayLines(b),
    '',
    ...pendingLines(b),
    '',
    '<i>Pregúntame lo que necesites o usa /pendientes para ver el detalle.</i>',
  ].join('\n')
}

interface MonthBoard { me: Record<string, unknown> | null; sales?: Record<string, unknown>[]; days_elapsed?: number; days_total?: number }

/** El cierre del día: lo vendido hoy, el mes, lo que quedó pendiente y mañana. */
export async function eveningHtml(s: Session, b: Briefing): Promise<string> {
  const today = todayInColombia()
  const board = await userRpc<MonthBoard>(s.token, 'team_month', { p_month: `${today.slice(0, 8)}01`, p_user: null }).catch(() => null)
  const bogotaDay = (ts: unknown): string => (typeof ts === 'string' ? new Date(Date.parse(ts) - 5 * 3600_000).toISOString().slice(0, 10) : '')
  const lines = [`🌙 <b>Cierre del día${b.name ? `, ${esc(b.name)}` : ''}</b> · ${longDate(today)}`, '']
  if (board?.me) {
    const mine = (board.sales ?? []).filter((x) => bogotaDay(x.sold_at) === today)
    const me = board.me
    const goal = num(me.goal_cop)
    lines.push(
      mine.length ? `💰 Hoy vendiste <b>${plural(mine.length, 'reserva', 'reservas')}</b> por ${money(mine.reduce((n, x) => n + num(x.net), 0))} neto.` : '💰 Hoy no registraste ventas.',
      `📈 Tu mes: ${money(num(me.sales_cop))}${goal ? ` de ${money(goal)} (${Math.round((num(me.sales_cop) / goal) * 100)} %)` : ''} · proyección ${money(num(me.projection_cop))}.`,
    )
  }
  if (s.me.role === 'admin') {
    const rows = await userRest<{ payable_cop: number | null }[]>(s.token, `ops_bookings?created_at=gte.${encodeURIComponent(`${today}T00:00:00-05:00`)}&select=payable_cop&limit=1000`)
      .then((r) => r.data).catch(() => null)
    if (rows) lines.push(`🏖️ Todo el equipo hoy: ${plural(rows.length, 'venta', 'ventas')} por ${money(rows.reduce((n, x) => n + num(x.payable_cop), 0))}.`)
  }
  if (lines.length > 2) lines.push('')
  lines.push(dayLines(b)[1]!, '', ...pendingLines(b), '', '<i>Si quieres, pídeme que te deje listos los seguimientos de mañana.</i>')
  return lines.join('\n')
}

/* ------------------------------------------ Resúmenes programados (tarea cada 5 minutos) ------------------------------------------ */

interface Due { user_id: string; email: string; chat_id: number; name: string; role: string }

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  if (!res.ok) throw new ApiError(res.status === 404 ? 503 : 502, `telegram_${fn}`)
  return (await res.json()) as T
}

/**
 * A quien le toca (ya pasó la hora del resumen en Colombia, está vinculado y lo quiere): se APARTA antes de mandarlo (dos revisiones a
 * la vez no lo duplican) y se anota cómo salió. Como mucho `max` por revisión: los demás salen en la siguiente (5 minutos después).
 */
export async function runTelegramSummaries(max = 6): Promise<{ sent: number; failed: number }> {
  const token = env.telegramBotToken()
  if (!token) return { sent: 0, failed: 0 }
  let sent = 0
  let failed = 0
  let budget = max
  for (const kind of ['morning', 'evening'] as const) {
    const due = await rpc<Due[]>('telegram_notifications_due', { p_kind: kind })
    for (const u of due) {
      if (budget <= 0) return { sent, failed }
      if (!(await rpc<boolean>('telegram_notification_claim', { p_user: u.user_id, p_kind: kind }))) continue
      budget--
      try {
        const html = await withSession(u, async (s) => {
          const b = await briefingData(s)
          return kind === 'morning' ? morningHtml(b, true) : eveningHtml(s, b)
        })
        await sendMessage(token, u.chat_id, html)
        await rpc('telegram_notification_done', { p_user: u.user_id, p_kind: kind, p_status: 'sent' })
        sent++
      } catch (e) {
        failed++
        const code = e instanceof TelegramError ? `telegram_${e.code}` : e instanceof ApiError ? e.code : 'error'
        await rpc('telegram_notification_done', { p_user: u.user_id, p_kind: kind, p_status: 'failed', p_error: code }).catch(() => undefined)
        // 403 de Telegram: la persona bloqueó el bot o borró el chat.
        await logIntegration('telegram', 'warning', `Resumen ${kind === 'morning' ? 'de la mañana' : 'del cierre'} de Copiloto por Telegram NO salió para ${u.name} (${e instanceof TelegramError ? e.description : code})`, {
          detail: { user: u.user_id, kind, code },
        })
      }
    }
  }
  return { sent, failed }
}
