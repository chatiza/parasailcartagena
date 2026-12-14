import { PAY_METHODS, SALE_CHANNEL } from '../labels.js'
import { documentText, money, peopleText, todayIso } from '../format.js'
import { dateText, paidSoFar, phoneText, productName, timeOf, upper, type ReportBooking, type ReportPayment } from '../saleReport.js'

/**
 * El cierre de una reserva para pegar en el grupo de WhatsApp con el proveedor (el sistema no le escribe a grupos; las fotos de los
 * comprobantes las adjunta quien lo pega). Pensado para que cualquiera del grupo entienda la reserva sin abrir nada:
 *  · el cliente, la actividad, el día, cuántas personas y si asistió;
 *  · cada pago del cliente: fecha, valor, medio, QUIÉN lo recibió (Parasail Cartagena, el proveedor o el dueño) y la referencia; el saldo;
 *  · las cuentas con el proveedor: su valor neto (por persona si aplica), lo que ya cobró él o el dueño, el saldo del cliente que cobra él
 *    (actividad ya pasada: Parasail Cartagena solo le debe lo que Parasail Cartagena recibió menos su parte) y quién le paga a quién;
 *  · si ya se liquidó: cuándo, con qué medio y la referencia de la transferencia.
 * Sale de la ficha del administrador (`bookings/:id`: admin_bookings y sus pagos) y, si está liquidada, de su liquidación.
 */

export interface ClosingBooking extends ReportBooking {
  holder_document?: string | null
  booking_status?: string | null
  attendance_status: string
  provider_name: string | null
  commission_cop: number | null
  commission_status: string
  provider_collected_cop?: number | null
  settlement_id?: string | null
  transfer_in_cop?: number | null
  transfer_out_cop?: number | null
}
export interface ClosingPayment extends ReportPayment { received_by?: string | null; occurred_at?: string | null; reference?: string | null }
/** La liquidación en la que quedó la reserva (si ya se liquidó). */
export interface ClosingSettlement {
  status: string
  paid_at: string | null
  payment_method: string | null
  payment_reference: string | null
  net_cop?: number | null
  bookings_n?: number
}

/**
 * El saldo del cliente que se da por cobrado por el proveedor (la misma regla de client_unpaid_cop, migración 20270304000000): Parasail Cartagena
 * solo le debe al proveedor lo que Parasail Cartagena recibió menos su parte; lo que el cliente no le pagó a Parasail Cartagena lo paga allá. Solo si la
 * actividad ya pasó, el cliente no faltó (si no asistió, nadie le cobró el resto) y no está cancelada. `paid`: lo pagado por el cliente
 * contando los pagos por verificar y los traslados.
 */
export function clientUnpaidCop(b: { booking_status?: string | null; date: string; attendance_status: string; payable_cop: number | null }, paid: number, today: string = todayIso()): number {
  if (b.booking_status === 'cancelled' || b.attendance_status === 'no_show' || b.date > today) return 0
  return Math.max((b.payable_cop ?? 0) - paid, 0)
}

const ATTENDED: Record<string, string> = { attended: '✅ Asistió', no_show: '❌ No asistió', incident: '⚠️ Incidencia operativa', pending: '⏳ Asistencia sin marcar' }
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** Quién recibió el dinero, como se dice en el grupo. */
export function receiverName(rb: string | null | undefined, provider: string | null | undefined): string {
  if (rb === 'owner') return 'Dueño de la embarcación'
  if (rb === 'provider') return provider?.trim() || 'el proveedor'
  return 'Parasail Cartagena'
}

/** Un instante → «10 nov» en hora de Colombia (sin depender del idioma del navegador). */
function shortStamp(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const d = new Date(t - 5 * 3_600_000).toISOString()
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`
}

const methodName = (p: ClosingPayment): string => (p.kind === 'online' ? PAY_METHODS[p.method ?? ''] ?? 'Bold' : PAY_METHODS[p.method ?? ''] ?? p.method ?? '')

export function buildClosingReport({ booking: b, payments, settlement, today = todayIso() }: { booking: ClosingBooking; payments: ClosingPayment[]; settlement?: ClosingSettlement | null; today?: string }): string {
  const prov = b.provider_name?.trim() || 'el proveedor'
  // Estado de la liquidación: la de la liquidación si la tenemos; si no, el de la reserva.
  const state: 'paid' | 'draft' | 'open' = settlement
    ? settlement.status === 'paid' ? 'paid' : settlement.status === 'draft' ? 'draft' : 'open'
    : b.commission_status === 'paid' ? 'paid' : b.commission_status === 'in_settlement' ? 'draft' : 'open'
  const title = state === 'paid' ? '🪂 *RESERVA LIQUIDADA* ✅' : state === 'draft' ? '🪂 *RESERVA EN LIQUIDACIÓN*' : '🪂 *CIERRE DE RESERVA*'
  const hotel = b.lodging?.trim() || b.hotel_name?.trim() || ''
  const out: string[] = [title, '', `👤 *${b.holder_name}*`]
  if (b.holder_phone) out.push(`📱 ${phoneText(b.holder_phone)}`)
  if (b.holder_document) out.push(`🪪 ${documentText(b.holder_document)}`)
  if (hotel) out.push(`🏨 ${hotel}`)

  const when = timeOf(b)
  out.push('', `🎯 *${productName(b)}${when ? ` · ${when}` : ''}*`, `📅 ${upper(dateText(b.date))}`, `👥 ${peopleText(b.adults, b.children, b.infants)}`)
  out.push(ATTENDED[b.attendance_status] ?? ATTENDED.pending!)

  // ---------- Los pagos del cliente: cada uno con su fecha, medio, quién lo recibió y la referencia ----------
  const payable = b.payable_cop ?? 0
  const live = payments.filter((p) => p.status === 'approved' || p.status === 'pending_verification')
  const tIn = b.transfer_in_cop ?? 0
  const tOut = b.transfer_out_cop ?? 0
  const paid = Math.max(paidSoFar(live).total + tIn - tOut, 0)
  const balance = Math.max(payable - paid, 0)
  const hasNet = b.commission_cop !== null && b.commission_cop !== undefined
  const unpaid = hasNet ? clientUnpaidCop(b, paid, today) : 0
  out.push('', '💰 *Pagos del cliente*', `Valor de la reserva: ${money(payable)}`)
  if (!live.length && !tIn) out.push('Sin pagos registrados')
  live.forEach((p, i) => {
    const bits = [shortStamp(p.occurred_at), p.kind === 'refund' ? `Reembolso −${money(p.amount_cop)}` : money(p.amount_cop), methodName(p)]
    if (p.kind !== 'refund') bits.push(`lo recibió ${receiverName(p.received_by, b.provider_name)}`)
    if (p.reference?.trim()) bits.push(`ref. ${p.reference.trim()}`)
    out.push(`${i + 1}. ${bits.filter(Boolean).join(' · ')}${p.status === 'pending_verification' ? ' (por verificar)' : ''}`)
  })
  if (tIn) out.push(`Saldo traído de otra actividad: ${money(tIn)}`)
  if (tOut) out.push(`Pasado a otra actividad: −${money(tOut)}`)
  out.push(balance > 0 ? `*Saldo del cliente: ${money(balance)}*${unpaid > 0 ? ` · lo cobra ${prov}` : ''}` : `*Saldo del cliente: ${money(0)}* ✅`)

  // ---------- Las cuentas con el proveedor: su neto, lo que ya cobró él o el dueño, y quién le paga a quién ----------
  if (b.commission_cop !== null && b.commission_cop !== undefined) {
    const sumBy = (rb: string) => payments.filter((p) => p.status === 'approved' && p.kind !== 'refund' && p.received_by === rb).reduce((s, p) => s + p.amount_cop, 0)
    const byProvider = sumBy('provider')
    const byOwner = sumBy('owner')
    const collected = b.provider_collected_cop ?? byProvider + byOwner
    const byTransfer = collected - byProvider - byOwner // dinero del proveedor que llegó por un traslado de otra actividad
    const net = b.commission_cop - collected - unpaid
    const pax = b.adults + b.children
    const each = pax > 1 && b.commission_cop % pax === 0 ? ` (${pax} × ${money(b.commission_cop / pax)})` : ''
    out.push('', `🤝 *Cuentas con ${prov}*`, `Valor neto de ${prov}: ${money(b.commission_cop)}${each}`)
    if (byProvider) out.push(`${prov} ya cobró: −${money(byProvider)}`)
    if (byOwner) out.push(`El dueño ya cobró: −${money(byOwner)}`)
    if (byTransfer) out.push(`${prov} ya lo tiene de otra actividad: ${byTransfer > 0 ? '−' : '+'}${money(Math.abs(byTransfer))}`)
    if (unpaid) out.push(`Saldo del cliente, lo cobra ${prov}: −${money(unpaid)}`)

    if (net === 0) out.push(state === 'paid' ? `*Quedan a paz y salvo: ${money(0)}* ✅` : `*Nadie le debe a nadie: ${money(0)}*`)
    else if (net > 0) out.push(state === 'paid' ? `*Parasail Cartagena le transfirió a ${prov}: ${money(net)}*` : `*Parasail Cartagena le debe a ${prov}: ${money(net)}*`)
    else out.push(state === 'paid' ? `*${prov} le pagó a Parasail Cartagena: ${money(-net)}*` : `*${prov} le debe a Parasail Cartagena: ${money(-net)}*`)

    if (state === 'paid' && net !== 0) {
      const how = [shortStamp(settlement?.paid_at), PAY_METHODS[settlement?.payment_method ?? ''] ?? settlement?.payment_method ?? '', settlement?.payment_reference ? `ref. ${settlement.payment_reference}` : '']
      out.push(`✅ Pagado${how.some(Boolean) ? ` · ${how.filter(Boolean).join(' · ')}` : ''}`)
    } else if (state === 'draft') out.push('⏳ En liquidación: pendiente de pago')
    if (settlement && (settlement.bookings_n ?? 1) > 1 && settlement.net_cop !== null && settlement.net_cop !== undefined) {
      out.push(`📎 Va en una liquidación de ${settlement.bookings_n} reservas: ${settlement.net_cop < 0 ? `${prov} le paga a Parasail Cartagena` : `Parasail Cartagena le paga a ${prov}`} ${money(Math.abs(settlement.net_cop))} en total`)
    }
  }

  const seller = b.advisor_name?.trim() || (b.sale_channel === 'web' ? 'Web' : '')
  const channel = b.sale_channel ? SALE_CHANNEL[b.sale_channel] ?? b.sale_channel : ''
  out.push('')
  if (seller || channel) out.push(`🧑‍💼 Vendió: ${[seller, channel && channel !== seller ? channel : ''].filter(Boolean).join(' · ')}`)
  if (b.notes?.trim()) out.push(`📝 ${b.notes.trim()}`)
  out.push(`🔖 ${b.id.slice(0, 8).toUpperCase()}`)
  return out.join('\n')
}
