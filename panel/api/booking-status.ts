import { ApiError, handle, json } from './_lib/http.js'
import { clientIp } from './_lib/abuse.js'
import { balanceDue } from '../src/lib/pricing.js'
import { getBooking } from './_lib/store.js'
import { getGroup } from './_lib/groups.js'
import { linkTimeLeftMs } from './_lib/pending.js'

/** Con menos de este tiempo el link ya no alcanza a pagarse: no se ofrece. */
const LINK_GRACE_MS = 60_000

/** Tope por IP y ventana: una visita consulta su estado un par de veces, no cientos. Se reinicia con cada instancia. */
const HITS = new Map<string, { n: number; until: number }>()
const MAX_HITS = 120
const WINDOW_MS = 5 * 60_000

function tooMany(request: Request, now = Date.now()): boolean {
  const key = clientIp(request) ?? 'desconocida'
  const hit = HITS.get(key)
  if (!hit || hit.until < now) {
    HITS.set(key, { n: 1, until: now + WINDOW_MS })
    if (HITS.size > 1000) for (const [k, v] of HITS) if (v.until < now) HITS.delete(k)
    return false
  }
  hit.n++
  return hit.n > MAX_HITS
}

/** Estado público de una reserva (para la página de retorno). Solo datos no sensibles; el id es un UUID imposible de adivinar. */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    if (tooMany(request)) throw new ApiError(429, 'rate_limited')
    const id = new URL(request.url).searchParams.get('id') ?? ''
    const booking = await getBooking(id)
    if (!booking) throw new ApiError(404, 'not_found')
    // Compra con varias actividades: se informa el conjunto (el cliente pagó una sola vez por todas).
    const group = await getGroup(booking)
    const total = group.reduce((sum, r) => sum + r.total_cop, 0)
    const due = group.reduce((sum, r) => sum + r.amount_due_cop, 0)
    return json({
      status: booking.status,
      experienceId: booking.experience_id,
      date: booking.date,
      activities: group.length,
      totalCop: total,
      // Lo realmente pagado en línea: solo cuenta si la reserva está pagada.
      paidCop: booking.status === 'paid' ? due : 0,
      balanceCop: balanceDue(total, due),
      // El link de Bold solo mientras aún sirva (dura EXPIRE_AFTER_MINUTES): «Continuar mi pago» nunca debe llevar a un link vencido.
      paymentUrl:
        (booking.status === 'pending_payment' || booking.status === 'payment_failed') && linkTimeLeftMs(booking) > LINK_GRACE_MS ? booking.bold_payment_url : null,
    })
  })
}
