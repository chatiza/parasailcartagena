import { waitUntil } from '@vercel/functions'
import { requireCronAuth } from './_lib/auth.js'
import { handle, json } from './_lib/http.js'
import { backupToSheet } from './_lib/sheets.js'
import { env } from './_lib/env.js'
import { claimAbandonedBookings, claimLeadsToRemind, claimProspectReminders, expireStaleBookings } from './_lib/store.js'
import { notifyLead, notifyPending, notifyProspectReminder } from './_lib/whatsapp-notify.js'
import { runDayBeforeReminders, runDayBeforeUnanswered } from './_lib/onsiteSales.js'
import { onePerPhone, splitAlreadyPaid } from './_lib/pending.js'
import { hourInColombia, todayInColombia } from './_lib/validate.js'
import { reconcileBoldPayments } from './_lib/reconcile.js'
import { reconcileQuoteLinks } from './_lib/quote-payments.js'
import { runQuoteAlerts } from './_lib/crmAlerts.js'
import { runReviewRequests } from './_lib/reviews.js'
import { runProspectOwners } from './_lib/prospectOwners.js'
import { runSuperchatCards } from './_lib/superchatCard.js'
import { runTelegramSummaries } from './_lib/telegram/summary.js'
import { runWhatsappSummaries } from './_lib/whatsapp/summary.js'

/** No se recuerda a quien dejó sus datos hace más de este tiempo (llegaría fuera de contexto). */
const LEAD_MAX_AGE_MS = 12 * 60 * 60_000

/** Tarea diaria (Vercel Cron): pasa a `expired` las reservas que nunca se pagaron. */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    // 0) Conciliación con Bold: si el aviso de un pago aprobado no llegó, se confirma aquí. Va ANTES del aviso de «completa tu pago»
    //    para no recordarle el pago a quien ya pagó. Un fallo aquí nunca debe impedir el resto de la tarea.
    let reconciled = 0
    try {
      reconciled = (await reconcileBoldPayments()).confirmed
    } catch (e) {
      console.error('[expire-bookings] conciliación con Bold', e)
    }
    // 0b) Lo mismo para las cotizaciones pagadas en línea cuyo aviso no llegó (se convierten en venta como con el aviso).
    try {
      reconciled += (await reconcileQuoteLinks()).applied
    } catch (e) {
      console.error('[expire-bookings] conciliación de cotizaciones con Bold', e)
    }
    // 1) Reservas sin pagar desde hace ABANDONED_AFTER_MINUTES y cuyo link aún sirve: aviso al cliente y al asesor (una sola vez).
    //    Salvo que ese mismo celular ya tenga esa actividad pagada ese día (volvió a reservar y pagó, o un asesor la registró a mano):
    //    entonces el intento viejo no es una venta pendiente sino un duplicado; se da por vencido y no se le pide pagar otra vez.
    const claimed = await claimAbandonedBookings(env.abandonedAfterMinutes() * 60_000, env.expireAfterMinutes() * 60_000)
    const { notify: abandoned, skipped } = await splitAlreadyPaid(claimed)
    waitUntil(Promise.all(abandoned.map(notifyPending)))
    waitUntil(Promise.all(skipped.map((b) => backupToSheet(b, 'EXPIRED'))))
    // 1b) Clientes que dejaron sus datos, llegaron al resumen y NO pulsaron pagar (no hay reserva ni link): recordatorio al cliente y aviso al
    //     asesor, una sola vez y uno solo por celular (si el mismo cliente quedó varias veces, no recibe varios recordatorios seguidos).
    //     Un fallo aquí nunca debe impedir vencer las reservas.
    let leads = 0
    try {
      const claimed = onePerPhone(await claimLeadsToRemind(env.leadRemindAfterMinutes() * 60_000, LEAD_MAX_AGE_MS, todayInColombia()))
      leads = claimed.length
      waitUntil(Promise.all(claimed.map((l) => notifyLead(l).catch((e: unknown) => console.error('[expire-bookings] aviso de cliente sin pago', e)))))
    } catch (e) {
      console.error('[expire-bookings] clientes que no pagaron', e)
    }
    // 1b2) Venta rápida sin abono: el día anterior (desde las 6 p. m.) el recordatorio a las reservas de mañana que siguen sin ningún pago.
    //      Solo con la plantilla puesta; un fallo aquí nunca debe impedir vencer las reservas.
    let dayBefore = 0
    try {
      dayBefore = await runDayBeforeReminders()
    } catch (e) {
      console.error('[expire-bookings] recordatorio de mañana', e)
    }
    // 1b') Los que recibieron ese recordatorio y no respondieron en 90 minutos: aviso a su asesor (una sola vez).
    let unanswered = 0
    try {
      unanswered = await runDayBeforeUnanswered()
    } catch (e) {
      console.error('[expire-bookings] sin respuesta al recordatorio', e)
    }
    // 1c) Potenciales de Superchat con recordatorio programado: el día elegido (y desde PROSPECT_REMIND_HOUR, hora de Colombia) se envía la
    //     plantilla al cliente y se avisa al asesor, una sola vez. Un fallo aquí nunca debe impedir vencer las reservas.
    let prospects = 0
    try {
      if (hourInColombia() >= env.prospectRemindHour()) {
        const due = await claimProspectReminders(todayInColombia())
        prospects = due.length
        waitUntil(Promise.all(due.map((p) => notifyProspectReminder(p).catch((e: unknown) => console.error('[expire-bookings] recordatorio de potencial', e)))))
      }
    } catch (e) {
      console.error('[expire-bookings] recordatorios de potenciales', e)
    }
    // 1d) CRM: 🔥 «el cliente abrió tu cotización» y 🔁 «pide renovar su cotización» al asesor que la hizo (de 7 a. m. a 10 p. m.) y el
    //     recordatorio al cliente un día antes de que venza (si el asesor lo activó). Un fallo aquí nunca debe impedir vencer las reservas.
    let hotQuotes = 0
    let expiryReminders = 0
    let renewRequests = 0
    try {
      const r = await runQuoteAlerts(hourInColombia(), env.prospectRemindHour())
      hotQuotes = r.hot
      expiryReminders = r.expiry
      renewRequests = r.renew
      waitUntil(Promise.all(r.sends))
    } catch (e) {
      console.error('[expire-bookings] avisos de cotizaciones', e)
    }
    // 1e) Postventa: la encuesta a quien terminó sus experiencias (la base decide si está encendida, la hora y a quién). Un fallo aquí nunca
    //     debe impedir vencer las reservas.
    let reviews = 0
    try {
      const r = await runReviewRequests()
      reviews = r.claimed
      waitUntil(Promise.all(r.sends))
    } catch (e) {
      console.error('[expire-bookings] encuestas de postventa', e)
    }
    // 1f) Potenciales: su dueño es quien tiene asignada la conversación en Superchat (solo lectura en Superchat). Un fallo aquí nunca
    //     debe impedir vencer las reservas.
    let owners = 0
    try {
      owners = (await runProspectOwners(20)).assigned
    } catch (e) {
      console.error('[expire-bookings] dueños de potenciales desde Superchat', e)
    }
    // 1g) Ficha del cliente en Superchat: el resumen de los clientes que cambiaron (si el administrador la encendió). Nunca frena lo demás.
    let cards = 0
    try {
      cards = (await runSuperchatCards(8)).written
    } catch (e) {
      console.error('[expire-bookings] ficha del cliente en Superchat', e)
    }
    // 1h) Copiloto en Telegram: el resumen de la mañana y el cierre del día (a la hora de los ajustes, una vez por persona y día). Nunca
    //     frena lo demás.
    let telegram = 0
    try {
      telegram = (await runTelegramSummaries(4)).sent
    } catch (e) {
      console.error('[expire-bookings] resúmenes de Copiloto por Telegram', e)
    }
    // 1i) Copiloto en WhatsApp: los mismos resúmenes por el número del equipo (texto si la persona escribió en 24 horas; si no, plantilla).
    let whatsapp = 0
    try {
      whatsapp = (await runWhatsappSummaries(4)).sent
    } catch (e) {
      console.error('[expire-bookings] resúmenes de Copiloto por WhatsApp', e)
    }
    // 2) Reservas cuyo link ya venció: pasan a "vencida".
    const expired = await expireStaleBookings()
    waitUntil(Promise.all(expired.map((b) => backupToSheet(b, 'EXPIRED'))))
    // Una línea por ejecución (cada 5 min): permite comprobar en los registros de Vercel que la tarea corre.
    console.info(`[expire-bookings] revisión completada: ${expired.length} reserva(s) pasaron a vencida, ${abandoned.length} aviso(s) de pago pendiente, ${skipped.length} sin aviso porque el cliente ya pagó, ${leads} cliente(s) que dejaron sus datos sin pagar, ${dayBefore} recordatorio(s) de reserva sin pago para mañana, ${unanswered} sin respuesta al recordatorio, ${prospects} recordatorio(s) de potenciales, ${hotQuotes} aviso(s) de cotización abierta, ${expiryReminders} recordatorio(s) de vencimiento, ${renewRequests} pedido(s) de renovación, ${reviews} encuesta(s) de postventa, ${owners} potencial(es) con dueño desde Superchat, ${cards} ficha(s) escritas en Superchat, ${telegram} resumen(es) de Copiloto por Telegram, ${whatsapp} por WhatsApp, ${reconciled} confirmada(s) consultando a Bold`)
    return json({ expired: expired.length, abandonedNotified: abandoned.length, leadsNotified: leads, dayBeforeReminders: dayBefore, dayBeforeUnanswered: unanswered, prospectReminders: prospects, hotQuotes, expiryReminders, renewRequests, reviews, prospectOwners: owners, superchatCards: cards, telegramSummaries: telegram, whatsappSummaries: whatsapp })
  })
}
