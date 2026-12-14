import { env } from './env.js'
import { getPaymentLink, type BoldLink } from './bold.js'
import { logIntegration } from './integration-log.js'
import { runPaidEffects } from './paid-effects.js'
import { annotateOnlinePayment, listUnconfirmedLinks, markPaidIfUnpaid, recordUnverifiedPayment, type BookingRow } from './store.js'
import { getGroup, groupDue, markGroupMembersPaid } from './groups.js'
import { transactionsByReference, type WompiTransaction } from './wompi.js'

/**
 * Conciliación con Bold. El aviso de Bold (webhook) es la vía normal de confirmación, pero a veces no llega (o llega tarde). Para que un
 * pago aprobado no dependa solo de él, cada pocos minutos se le pregunta a Bold por el estado de NUESTROS links pendientes.
 *
 *  - Solo consulta el link (LNK_…) guardado en cada reserva de Parasail Cartagena. Nunca lista los pagos de la cuenta de Bold, que también
 *    recibe los de otros comercios: esos ni se ven ni se tocan.
 *  - Confirma únicamente si Bold dice PAID y TODO cuadra: es el mismo link, la referencia es esta reserva, el monto es el cobrado y
 *    no es un pago de pruebas en producción. Si algo no cuadra no confirma y deja el caso a revisión manual.
 *  - Es idempotente y no pisa al webhook: la escritura es condicional (solo si la reserva sigue sin pagar).
 */

/** Inicio del aviso que deja la conciliación; el webhook lo da por resuelto si llega después (ver bold-webhook.ts). */
export const RECONCILED_WARNING = 'Pago confirmado consultando a Bold'

/** No se consulta antes: al aviso normal de Bold se le da tiempo de llegar solo. */
const MIN_AGE_MS = 2 * 60_000
/** Un link de Bold dura 30 min; se sigue mirando 2 h por si el servicio de Bold o el nuestro estuvo caído. */
const MAX_AGE_MS = 2 * 60 * 60_000
const MAX_PER_RUN = 30
const CONCURRENCY = 5
/** La tarea del cron tiene 60 s: se corta antes y lo que falte se ve en la siguiente ejecución (5 min). */
const DEADLINE_MS = 25_000

export interface ReconcileResult {
  checked: number
  confirmed: number
  refused: number
  failed: number
}

/** Evita repetir en la bitácora el mismo rechazo cada 5 minutos (por instancia; la bitácora es solo ayuda para el equipo). */
const alreadyReported = new Set<string>()

type Refusal = 'sandbox_en_produccion' | 'link_distinto' | 'referencia_distinta' | 'monto_distinto' | 'monto_desconocido'

function refusalFor(b: BookingRow, link: BoldLink, expected: number): Refusal | null {
  if (env.boldMode() === 'live' && link.sandbox === true) return 'sandbox_en_produccion'
  if (link.id && link.id !== b.bold_link_id) return 'link_distinto'
  if (link.reference && link.reference !== b.id) return 'referencia_distinta'
  if (link.total === null) return 'monto_desconocido'
  if (link.total !== expected) return 'monto_distinto'
  return null
}

const REFUSAL_TEXT: Record<Refusal, string> = {
  sandbox_en_produccion: 'Bold dice que el link está pagado pero es un pago de PRUEBAS',
  link_distinto: 'Bold respondió con un link distinto al de la reserva',
  referencia_distinta: 'Bold dice que el link está pagado pero su referencia no es esta reserva',
  monto_distinto: 'Bold dice que el link está pagado pero por un monto distinto al cobrado',
  monto_desconocido: 'Bold dice que el link está pagado pero no informó el monto',
}

async function reconcileOne(b: BookingRow, link: BoldLink, out: ReconcileResult): Promise<void> {
  // Con varias actividades el link cobra la suma de los anticipos de la compra.
  const group = b.group_id ? await getGroup(b) : [b]
  const expected = groupDue(group)
  const refusal = refusalFor(b, link, expected)
  if (refusal) {
    out.refused++
    if (refusal === 'monto_distinto' && link.total) await recordUnverifiedPayment(b, `link:${link.id ?? b.bold_link_id}`, link.transactionId, link.total, expected)
    const key = `${b.id}:${refusal}`
    if (!alreadyReported.has(key)) {
      alreadyReported.add(key)
      await logIntegration('bold', 'error', `${REFUSAL_TEXT[refusal]}: NO se confirmó; requiere revisión manual (Pagos / detalle de la reserva)`, {
        bookingId: b.id,
        detail: { reason: refusal, linkStatus: link.status, reported: link.total, expected },
      })
    }
    return
  }
  // Escritura condicional: si el aviso de Bold (o el administrador) la pagó justo antes, devuelve null y no se hace nada más.
  const patch = { paid_at: new Date().toISOString(), ...(link.transactionId ? { bold_payment_id: link.transactionId } : {}) }
  const updated = await markPaidIfUnpaid(b.id, patch)
  if (!updated) return
  out.confirmed++
  const others = await markGroupMembersPaid(updated, patch)
  await annotateOnlinePayment(b.id, { verification_result: 'confirmado_consultando_bold', note: 'Confirmado consultando a Bold: el link figura PAGADO y el aviso (webhook) no llegó.' })
  await logIntegration('bold', 'warning', `${RECONCILED_WARNING}: el link figura pagado y su aviso (webhook) no llegó. Si se repite, revisar el webhook.`, {
    bookingId: b.id,
    detail: { linkStatus: link.status, transactionId: link.transactionId },
  })
  for (const paid of [updated, ...others]) await runPaidEffects(paid, 'RECONCILED')
}

/**
 * Wompi: se consultan las transacciones de la referencia guardada en la reserva (`<id>-w…`). Puede haber varias (un rechazo y luego un
 * reintento aprobado): basta una APROBADA por el monto cobrado. Mismas garantías que con Bold (escritura condicional, monto exacto).
 */
async function reconcileWompiOne(b: BookingRow, approved: WompiTransaction, out: ReconcileResult): Promise<void> {
  const group = b.group_id ? await getGroup(b) : [b]
  const expected = groupDue(group)
  if (approved.amount !== expected) {
    out.refused++
    if (approved.amount) await recordUnverifiedPayment(b, `wompi:${approved.id}:APPROVED`, `wompi:${approved.id}`, approved.amount, expected)
    const key = `${b.id}:wompi_monto`
    if (!alreadyReported.has(key)) {
      alreadyReported.add(key)
      await logIntegration('wompi', 'error', 'Wompi dice que la transacción está aprobada pero por un monto distinto al cobrado: NO se confirmó; requiere revisión manual (Pagos / detalle de la reserva)', {
        bookingId: b.id,
        detail: { transaction: approved.id, reported: approved.amount, expected },
      })
    }
    return
  }
  const patch = { paid_at: new Date().toISOString(), bold_payment_id: `wompi:${approved.id}` }
  const updated = await markPaidIfUnpaid(b.id, patch)
  if (!updated) return
  out.confirmed++
  const others = await markGroupMembersPaid(updated, patch)
  await annotateOnlinePayment(b.id, { verification_result: 'confirmado_consultando_wompi', note: 'Confirmado consultando a Wompi: la transacción figura APROBADA y el aviso (evento) no llegó.' })
  await logIntegration('wompi', 'warning', `${RECONCILED_WARNING.replace('Bold', 'Wompi')}: la transacción figura aprobada y su aviso (evento) no llegó. Si se repite, revisar la URL de Eventos en Wompi.`, {
    bookingId: b.id,
    detail: { transaction: approved.id },
  })
  for (const paid of [updated, ...others]) await runPaidEffects(paid, 'RECONCILED')
}

export async function reconcileBoldPayments(now = Date.now()): Promise<ReconcileResult> {
  const out: ReconcileResult = { checked: 0, confirmed: 0, refused: 0, failed: 0 }
  const bold = !!env.boldApiKey()
  const wompi = !!env.wompiPrivateKey()
  if (!bold && !wompi) return out
  const candidates = (await listUnconfirmedLinks(MIN_AGE_MS, MAX_AGE_MS, MAX_PER_RUN, now)).filter(
    (b) => b.bold_link_id && (b.pay_provider === 'wompi' ? wompi : bold),
  )
  const reasons = new Map<string, number>()
  for (let i = 0; i < candidates.length; i += CONCURRENCY) {
    if (Date.now() - now > DEADLINE_MS) break
    await Promise.all(
      candidates.slice(i, i + CONCURRENCY).map(async (b) => {
        if (b.pay_provider === 'wompi') {
          const w = await transactionsByReference(b.bold_link_id!)
          out.checked++
          if (!w.ok) {
            out.failed++
            reasons.set(`wompi_${w.reason}`, (reasons.get(`wompi_${w.reason}`) ?? 0) + 1)
            return
          }
          const approved = w.transactions.find((t) => t.status === 'APPROVED')
          if (approved) await reconcileWompiOne(b, approved, out)
          return
        }
        const r = await getPaymentLink(b.bold_link_id!)
        out.checked++
        if (!r.ok) {
          out.failed++
          reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1)
          return
        }
        if (r.link.status !== 'PAID') return // ACTIVE, PROCESSING, REJECTED, CANCELLED o EXPIRED: no hay nada que confirmar
        await reconcileOne(b, r.link, out)
      }),
    )
  }
  if (reasons.size) {
    const text = [...reasons].map(([k, n]) => `${k}×${n}`).join(', ')
    console.warn(`[reconcile] no se pudo consultar a Bold: ${text}`)
    // Credenciales mal puestas o sin permiso: es lo único que el equipo debe saber; lo demás (red, 5xx) suele ser pasajero.
    if ([...reasons.keys()].some((k) => k === 'wompi_http_401' || k === 'wompi_http_403') && !alreadyReported.has('wompi_auth')) {
      alreadyReported.add('wompi_auth')
      await logIntegration('wompi', 'error', 'Wompi rechazó la consulta de transacciones (401/403): revisa WOMPI_PRIVATE_KEY (debe ser del mismo ambiente que la pública). Los pagos aprobados sin aviso no se confirmarán solos.')
    }
    if ([...reasons.keys()].some((k) => k === 'http_401' || k === 'http_403') && !alreadyReported.has('auth')) {
      alreadyReported.add('auth')
      await logIntegration('bold', 'error', 'Bold rechazó la consulta del estado de un link (401/403): revisa BOLD_API_KEY. Los pagos aprobados sin aviso no se confirmarán solos.')
    }
  }
  return out
}
