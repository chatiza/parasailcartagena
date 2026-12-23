import { experienceById } from '../../src/config/experiences.js'
import { addDaysISO, formatTime } from '../../src/lib/dates.js'
import { formatCOP } from '../../src/lib/format.js'
import { env } from './env.js'
import { serviceFetch } from './admin/supabase.js'
import { fetchTemplate, sendText } from './superchat.js'
import { logIntegration } from './integration-log.js'
import { bookingAlertNumbers, ownerOrAdminNumbers } from './recipients.js'
import { getBooking } from './store.js'
import { todayInColombia } from './validate.js'
import { panelIdsFor, pickTemplate } from './templates.js'
import { manualPhoneE164, messages, sendMessages, shortDate, shortExperienceName } from './whatsapp-notify.js'

/**
 * Venta rápida SIN ABONO (el cliente le paga al guía el día de la experiencia): lo que pasa DESPUÉS de registrarla.
 *  · El día anterior (desde DAY_BEFORE_REMIND_HOUR, 6 p. m., hasta las 9 p. m.): `recordatorio_reserva_manana` a las reservas de mañana
 *    que siguen sin ningún pago. Uno por cliente aunque tenga varias.
 *  · Cuando se concreta (un pago aprobado deja el saldo en $0): `pago_recibido` al cliente y «reserva cerrada» al equipo (a quién se le pagó
 *    el saldo, cuánto y quién lo registró). La venta queda cerrada.
 * La confirmación al registrarla está en `buildManualSaleMessages` (whatsapp-notify.ts). Cada mensaje sale una sola vez (la base lo marca).
 */

const firstName = (full: string): string => full.trim().split(/\s+/)[0] ?? full
const planOf = (r: { plan_name?: string | null; experience_id: string }): string => r.plan_name?.trim() || shortExperienceName(r.experience_id)

interface Closed {
  booking_id: string; holder_name: string; holder_phone: string; plan_name: string | null; experience_id: string; date: string
  amount: number; received_by: string; total: number; source: string
  /** Desde la migración de «reserva cerrada» (antes no venían: el aviso sale igual, con menos detalle). */
  method?: string | null; paid_before?: number | null; provider_name?: string | null; reported_by_name?: string | null
}

const METHOD: Record<string, string> = { efectivo: 'efectivo', transferencia: 'transferencia', nequi: 'Nequi', datafono: 'datáfono', otro: 'otro medio', bold: 'Bold' }

/**
 * El detalle del aviso de reserva cerrada, en una línea (la plantilla no admite saltos en una variable). Dice a quién se le pagó el saldo:
 *   «Parasail · mar 1 dic · Abonó $52.000 · Saldo $208.000 cobrado por el guía (Caballos Juan) en efectivo · Registró: Pedro · Total $260.000»
 * Sin abono previo: «Pagó $260.000 …». Recibido por nosotros: «… recibido por Parasail Cartagena …».
 */
export function closedDetail(c: Closed, plan: string): string {
  const before = c.paid_before ?? 0
  const who = c.received_by === 'provider' ? `cobrado por el guía${c.provider_name ? ` (${c.provider_name})` : ''}`
    : c.received_by === 'owner' ? 'recibido por el dueño de la embarcación' : 'recibido por Parasail Cartagena'
  const how = c.method && METHOD[c.method] ? ` en ${METHOD[c.method]}` : ''
  const paid = before > 0 ? [`Abonó ${formatCOP(before)}`, `Saldo ${formatCOP(c.amount)} ${who}${how}`] : [`Pagó ${formatCOP(c.amount)} ${who}${how}`]
  return [plan, shortDate(c.date), ...paid, ...(c.reported_by_name ? [`Registró: ${c.reported_by_name}`] : []), `Total ${formatCOP(c.total)}`].join(' · ')
}

/**
 * Al aprobarse un pago: si dejó la reserva pagada, el «pago recibido» al cliente y la «venta pagada» al equipo (una sola vez: la base
 * la marca al decidirlo). Nunca lanza: corre después de responderle al panel.
 * `customer: false`: el administrador dijo que NO se le escriba al cliente (p. ej. una reserva vieja que solo se está organizando);
 * el equipo recibe su aviso igual. `anyDate`: dijo que SÍ, así que sale aunque la actividad haya sido hace más de 3 días.
 */
export async function notifyPaymentReceived(paymentId: string, opts: { customer?: boolean; anyDate?: boolean } = {}): Promise<void> {
  try {
    const res = await serviceFetch('/rest/v1/rpc/claim_payment_received', { method: 'POST', body: JSON.stringify({ p_payment: paymentId, ...(opts.anyDate ? { p_any_date: true } : {}) }) })
    if (!res.ok) {
      if (res.status !== 404) console.error('[pago recibido] no se pudo revisar el pago', res.status)
      return
    }
    const c = (await res.json()) as Closed | null
    if (!c) return
    const plan = planOf(c)
    const to = manualPhoneE164(c.holder_phone)
    const digits = (to ?? c.holder_phone).replace(/\D/g, '')
    // Al equipo: su aviso de reserva cerrada (a quién se le pagó el saldo), solo con la plantilla APROBADA por Meta. Sin configurar, en
    // revisión o sin poder leerla: el «Venta pagada» de siempre con el mismo detalle, encabezado por «Reserva cerrada» (nunca sin aviso).
    const closedId = pickTemplate('closedAdvisor', await panelIdsFor(['closedAdvisor']))
    const closedInfo = closedId ? await fetchTemplate(closedId).catch(() => null) : null
    const closedTpl = !!closedInfo && !('error' in closedInfo) && closedInfo.status === 'approved'
    const detail = closedDetail(c, plan)
    // Con operador alternativo, el número del operador habitual (el contacto del proveedor) no recibe el cierre de una reserva que no opera.
    const row = await getBooking(c.booking_id).catch(() => null)
    const advisors = await bookingAlertNumbers('paidAdvisor', [row ?? { experience_id: c.experience_id }])
    await sendMessages(messages([
      ...(opts.customer === false ? [] : [{ kind: 'paymentReceived' as const, to, variables: [firstName(c.holder_name), formatCOP(c.amount), `${plan} (${shortDate(c.date)})`], experiences: [c.experience_id] }]),
      ...advisors.map((n) => ({
        kind: closedTpl ? ('closedAdvisor' as const) : ('paidAdvisor' as const),
        to: n,
        variables: [`${c.holder_name} · ${c.holder_phone}`, closedTpl ? detail : `Reserva cerrada · ${detail}`, digits || '0'],
      })),
    ]), c.booking_id)
  } catch (e) {
    console.error('[pago recibido]', e instanceof Error ? e.message : e)
  }
}

interface Tomorrow {
  id: string; holder_name: string; holder_phone: string; plan_name: string | null; experience_id: string; slot_id: string | null
  start_time: string | null; date: string; total: number
}

/** La hora de una reserva: la escrita en la venta o la del horario del producto («5:00 p. m.»). */
export function timeOf(r: Pick<Tomorrow, 'start_time' | 'experience_id' | 'slot_id'>): string {
  const t = r.start_time?.slice(0, 5)
  if (t && /^\d{2}:\d{2}$/.test(t)) return formatTime(t, 'es')
  const slot = experienceById(r.experience_id as never)?.slots.find((s) => s.id === r.slot_id)
  const s = slot?.startTime
  return s ? formatTime(s, 'es') : ''
}

/** La hora en Colombia (0 a 23). */
const bogotaHour = (now: number): number => Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Bogota' }).format(now))

/**
 * El recordatorio del día anterior (tarea de cada 5 min): de las 6 p. m. a las 9 p. m. de Colombia y solo si la plantilla está puesta Y
 * aprobada por Meta (si no, no se marca nada y sale cuando lo esté). Devuelve a cuántos clientes se les escribió.
 */
export async function runDayBeforeReminders(now = Date.now()): Promise<number> {
  const hour = bogotaHour(now)
  if (hour < env.dayBeforeRemindHour() || hour >= 21) return 0
  const id = pickTemplate('dayBefore', await panelIdsFor(['dayBefore']))
  if (!id) return 0
  // Mientras Meta no la apruebe (en revisión), no se marca nada: el envío fallaría y ese cliente se quedaría sin recordatorio. Sale
  // en la siguiente vuelta después de aprobada (si aún es antes de las 9 p. m.).
  const tpl = await fetchTemplate(id)
  if ('error' in tpl || tpl.status !== 'approved') return 0
  const res = await serviceFetch('/rest/v1/rpc/claim_day_before_reminders', { method: 'POST', body: JSON.stringify({ p_date: addDaysISO(todayInColombia(now), 1), p_limit: 40 }) })
  if (!res.ok) {
    if (res.status !== 404) console.error('[recordatorio de mañana] no se pudieron leer las reservas', res.status)
    return 0
  }
  const rows = (await res.json()) as Tomorrow[]
  // Uno por cliente: si tiene varias reservas mañana, un solo mensaje con todas (dos seguidos al mismo número, Superchat rechaza el segundo).
  const byPhone = new Map<string, Tomorrow[]>()
  for (const r of rows) {
    const to = manualPhoneE164(r.holder_phone)
    if (to) byPhone.set(to, [...(byPhone.get(to) ?? []), r])
  }
  let sent = 0
  for (const [to, list] of byPhone) {
    list.sort((a, b) => (a.start_time ?? timeOf(a)).localeCompare(b.start_time ?? timeOf(b)))
    const times = [...new Set(list.map(timeOf).filter(Boolean))]
    await sendMessages(messages([{
      kind: 'dayBefore',
      to,
      variables: [
        firstName(list[0]!.holder_name),
        [...new Set(list.map(planOf))].join(' y '),
        times.length ? `a las ${times.join(' y ')}` : 'a la hora acordada',
        formatCOP(list.reduce((n, r) => n + (r.total ?? 0), 0)),
      ],
    }]), list[0]!.id)
    sent++
  }
  return sent
}

/* ------------------------------------------------- Reconfirmación el día anterior ------------------------------------------------- */

/**
 * La respuesta a los botones del recordatorio (`recordatorio_reserva_manana`): «Sí, ahí estaré» → 'yes', «Necesito cambiar la fecha» →
 * 'change'. También un «Sí» / «Confirmo» escrito a mano. Lo demás, null (no era para esto). Solo cuenta si el cliente tiene una reserva
 * recordada de hoy o mañana sin respuesta: eso lo decide la base.
 */
export function dayBeforeReplyOf(body: unknown): 'yes' | 'change' | null {
  if (typeof body !== 'string' || body.length > 80) return null
  const t = body.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (['si ahi estare', 'si', 'si confirmo', 'confirmo', 'si senor', 'si senora', 'ahi estare', 'claro que si'].includes(t)) return 'yes'
  if (t === 'necesito cambiar la fecha' || t === 'cambiar la fecha' || t === 'quiero cambiar la fecha') return 'change'
  return null
}

interface Replied extends Tomorrow { advisor_id: string | null }

/** «Parasail · mañana 5:00 p. m. · Valor $390.000» (sin saltos: va en una variable de plantilla). */
function replyDetail(list: Replied[], now: number): string {
  const today = todayInColombia(now)
  const when = (r: Replied) => `${r.date === today ? 'hoy' : r.date === addDaysISO(today, 1) ? 'mañana' : shortDate(r.date)}${timeOf(r) ? ` ${timeOf(r)}` : ''}`
  return [...new Set(list.map((r) => `${planOf(r)} ${when(r)}`))].join(' + ') + ` · Valor ${formatCOP(list.reduce((n, r) => n + (r.total ?? 0), 0))}`
}

/** Aviso al asesor dueño de la venta (o a los administradores): plantilla de «pago pendiente» con el botón para abrir el chat del cliente. */
async function alertOwners(list: Replied[], headline: string, now: number): Promise<void> {
  const byOwner = new Map<string, Replied[]>()
  for (const r of list) byOwner.set(r.advisor_id ?? '', [...(byOwner.get(r.advisor_id ?? '') ?? []), r])
  for (const [owner, rows] of byOwner) {
    const to = await ownerOrAdminNumbers(owner || null)
    if (!to.length) {
      await logIntegration('whatsapp', 'error', `${headline}: no hay a quién avisar (el asesor no tiene WhatsApp y no hay administradores con número)`, { bookingId: rows[0]!.id })
      continue
    }
    const r = rows[0]!
    const digits = r.holder_phone.replace(/\D/g, '')
    await sendMessages(messages(to.map((n) => ({ kind: 'pendingAdvisor' as const, to: n, variables: [`${r.holder_name} · ${r.holder_phone}`, `${headline} · ${replyDetail(rows, now)}`, digits || '0'] }))), r.id)
  }
}

/**
 * Aviso de Superchat de un mensaje que entra: si es la respuesta a un recordatorio del día anterior, queda en sus reservas y se le contesta
 * (la ventana de 24 h está abierta: acaba de escribir). «Cambiar la fecha» además le avisa al asesor. Devuelve si era una respuesta.
 * Nunca lanza.
 */
export async function handleDayBeforeReply(message: { from?: { identifier?: string }; content?: { body?: string } } | undefined, now = Date.now()): Promise<boolean> {
  try {
    const reply = dayBeforeReplyOf(message?.content?.body)
    const digits = (message?.from?.identifier ?? '').replace(/\D/g, '')
    if (!reply || !/^[0-9]{10,15}$/.test(digits)) return false
    const res = await serviceFetch('/rest/v1/rpc/record_day_before_reply', { method: 'POST', body: JSON.stringify({ p_phone: digits, p_reply: reply }) })
    if (!res.ok) return false
    const rows = ((await res.json()) as Replied[] | null) ?? []
    if (!rows.length) return false
    const name = firstName(rows[0]!.holder_name)
    const text = reply === 'yes'
      ? `¡Perfecto, ${name}! Quedó confirmada tu asistencia. Te esperamos. Si algo cambia, escríbenos por aquí.`
      : `Claro, ${name}. Tu asesor te escribe en un momento para buscar otra fecha.`
    const r = await sendText(`+${digits}`, text)
    if (!r.ok) await logIntegration('whatsapp', 'warning', `Recordatorio del día anterior: no salió la respuesta automática al cliente (${r.reason})`, { bookingId: rows[0]!.id })
    if (reply === 'change') await alertOwners(rows, 'Pidió cambiar la fecha de su reserva sin pago · escríbele ya', now)
    return true
  } catch (e) {
    console.error('[recordatorio de mañana] respuesta', e)
    return false
  }
}

/**
 * Las reservas sin pago que recibieron el recordatorio y no respondieron en 90 minutos (tarea de cada 5 min): se le avisa a su asesor para
 * que llame al cliente o libere el cupo. Una sola vez por reserva. Solo de 7 a. m. a 11 p. m. de Colombia (de noche espera a la mañana).
 */
export async function runDayBeforeUnanswered(now = Date.now()): Promise<number> {
  const hour = bogotaHour(now)
  if (hour < 7 || hour >= 23) return 0
  const res = await serviceFetch('/rest/v1/rpc/claim_day_before_unanswered', { method: 'POST', body: JSON.stringify({ p_limit: 40 }) })
  if (!res.ok) {
    if (res.status !== 404) console.error('[recordatorio de mañana] no se pudieron leer las que no respondieron', res.status)
    return 0
  }
  const rows = ((await res.json()) as Replied[] | null) ?? []
  // Un aviso por cliente (con todas sus reservas sin respuesta).
  const byPhone = new Map<string, Replied[]>()
  for (const r of rows) byPhone.set(r.holder_phone, [...(byPhone.get(r.holder_phone) ?? []), r])
  for (const list of byPhone.values()) await alertOwners(list, 'NO confirmó su asistencia (reserva sin pago) · llámalo o libera el cupo', now)
  return byPhone.size
}
