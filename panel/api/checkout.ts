import { randomUUID } from 'node:crypto'
import { waitUntil } from '@vercel/functions'
import { assertSameOrigin, assertWithinLimits, clientHash, clientIp, readJsonBody } from './_lib/abuse.js'
import { env } from './_lib/env.js'
import { activeProvider, createCheckoutLink } from './_lib/gateway.js'
import { ApiError, handle, json } from './_lib/http.js'
import { findPendingPurchases, overlapsPurchase, replacedNote, retireBookings, reusablePurchase } from './_lib/pending.js'
import { backupToSheet } from './_lib/sheets.js'
import { insertBooking, publicAvailability, updateBooking, type BookingRow } from './_lib/store.js'
import { amountDue, validateCheckout, type ItemInput } from './_lib/validate.js'

/** Rechaza con 409 `sold_out` si algún horario de la compra tiene menos cupos libres que las personas pedidas (infantes no cuentan). */
async function assertSeats(items: ItemInput[]): Promise<void> {
  for (const item of items) {
    const turn = item.experience.slots.find((s) => s.id === item.slotId)?.startTime
    if (!turn) continue
    const left = (await publicAvailability(item.experience.id, item.date, item.date))?.[item.date]?.[turn]
    if (typeof left === 'number' && item.adults + item.children > left) throw new ApiError(409, 'sold_out')
  }
}

/**
 * Crea la reserva en `pending_payment` y devuelve el link de pago de la pasarela activa (Bold o Wompi, la que eligió el administrador).
 * Con varias actividades (carrito, hasta 3) se crea UNA reserva por actividad —cada una con su fecha, horario, proveedor y anticipo— unidas por
 * el mismo `group_id`. Bold cobra un solo link con la suma de los anticipos y su referencia es la primera reserva (la única que guarda el link).
 * Un mismo celular no acumula intentos sin pagar: la misma compra reusa su link y una compra cambiada reemplaza al intento anterior (`pending.ts`).
 */
export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    // Apagado salvo WEB_CHECKOUT=on (ver env.webCheckout): antes de leer nada, para que no cree reservas ni links.
    if (!env.webCheckout()) throw new ApiError(404, 'web_checkout_disabled')
    assertSameOrigin(request)
    const body = await readJsonBody(request)
    const input = validateCheckout(body)

    // El cliente vuelve a pulsar «Pagar y reservar» sin haber pagado su intento anterior (se salió de Bold, volvió atrás, recargó…).
    // Si es exactamente la misma compra y su link aún tiene tiempo, se le devuelve ese mismo link: no se crea otra reserva ni otro cobro.
    const prior = await findPendingPurchases(input.holder.phone)
    const same = reusablePurchase(prior, input)
    if (same) return json({ bookingId: same.lead.id, paymentUrl: same.lead.bold_payment_url })

    const hash = clientHash(request)
    await assertWithinLimits(hash, input.holder.email, input.holder.phone)
    const siteUrl = env.siteUrl()
    if (!siteUrl) throw new ApiError(503, 'site_url_not_configured')

    // Si cambió algo (otra fecha, más personas, corrigió un dato) o al link ya no le queda tiempo, la compra nueva REEMPLAZA a los intentos
    // sin pagar de esas mismas actividades ese día: quedan vencidos con la razón en Observaciones, liberan su cupo ANTES de contar los cupos
    // (si no, su propio intento le quitaría el cupo) y ya no le llegará «completa tu pago» por ellos.
    const replaced = prior.filter((p) => overlapsPurchase(p, input.items))
    if (replaced.length) {
      const retired = await retireBookings(replaced.flatMap((p) => p.rows.map((r) => r.id)), replacedNote())
      waitUntil(Promise.all(retired.map((r) => backupToSheet(r, 'EXPIRED'))))
    }

    // Cupos: se avisa antes de crear nada si algún horario ya no alcanza. La garantía real está en la base (control atómico al guardar).
    await assertSeats(input.items)

    // La pasarela se decide ANTES de crear la reserva: queda guardada en ella (y en su registro del libro de pagos) desde el inicio.
    const provider = await activeProvider()
    const ip = clientIp(request)
    const ua = request.headers.get('user-agent')
    const groupId = input.items.length > 1 ? randomUUID() : null
    const rows: BookingRow[] = []
    try {
      for (const item of input.items) {
        rows.push(
          await insertBooking({
            status: 'pending_payment',
            experience_id: item.experience.id,
            date: item.date,
            slot_id: item.slotId,
            duration_id: item.durationId,
            adults: item.adults,
            children: item.children,
            // Solo si hay infantes: así una reserva normal no depende de la columna nueva.
            ...(item.infants ? { infants: item.infants } : {}),
            total_cop: item.total,
            amount_due_cop: amountDue(item.total),
            lang: input.lang,
            holder_name: input.holder.fullName,
            holder_email: input.holder.email,
            holder_phone: input.holder.phone,
            lodging: input.holder.lodging,
            client_hash: hash,
            // Solo si es Wompi: así, con Bold, la reserva no depende de la columna nueva (migración 20270225000000).
            ...(provider === 'wompi' ? { pay_provider: provider } : {}),
            ...(groupId ? { group_id: groupId } : {}),
            // ip y user-agent se guardan solo para enviar la compra a Meta (API de Conversiones); ver política de privacidad.
            attribution: {
              ...input.attribution,
              ...(ip ? { ip } : {}),
              ...(ua ? { ua: ua.slice(0, 300) } : {}),
            },
          }),
        )
      }
    } catch (e) {
      // Una actividad de la compra ya no cabe (otro canal vendió el cupo justo antes): las que alcanzaron a crearse se liberan
      // (vencidas) para no retener cupos de una compra que no se va a cobrar.
      await Promise.all(rows.map((r) => updateBooking(r.id, { status: 'expired' }).catch(() => null)))
      throw e
    }
    const row = rows[0]!
    const due = input.items.reduce((sum, i) => sum + amountDue(i.total), 0)
    const link = await createCheckoutLink(provider, {
      reference: row.id,
      amount: due,
      description:
        input.items.length > 1
          ? `Parasail Cartagena · reserva de cupo ${env.depositPercent()}% · ${input.items.map((i) => `${i.experience.id} ${i.date}`).join(' + ')}`
          : `Parasail Cartagena · reserva de cupo ${env.depositPercent()}% · ${input.experience.id} · ${input.date}`,
      callbackUrl: `${siteUrl}/?reserva=${row.id}`,
    })
    // Solo la primera guarda el link: el resto se confirma con ella (la conciliación y los recordatorios miran únicamente reservas con link).
    const updated = await updateBooking(row.id, { bold_link_id: link.id, bold_payment_url: link.url })
    waitUntil(Promise.all(rows.map((r, i) => backupToSheet(i === 0 ? (updated ?? r) : r, 'created'))))
    return json({ bookingId: row.id, paymentUrl: link.url })
  })
}
