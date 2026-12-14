import { EXPERIENCES, MANUAL_EXPERIENCES, PAY_METHODS, SALE_CHANNEL, slotClock } from './labels.js'
import { documentText, longDay, money, peopleText, timeLabel } from './format.js'

/**
 * El reporte de una venta para pegar en el grupo de WhatsApp del equipo (el sistema no le escribe a grupos): corto y ordenado, con el
 * formato de WhatsApp (*negrita*). Sale de los mismos datos que ve quien lo copia en el panel (reservas de `ops-bookings/:id` con sus abonos).
 */

export interface ReportBooking {
  id: string
  holder_name: string
  holder_phone: string | null
  experience_id: string
  plan_name?: string | null
  hotel_name?: string | null
  lodging: string | null
  date: string
  slot_id: string
  start_time?: string | null
  adults: number
  children: number
  infants?: number | null
  payable_cop: number | null
  advisor_name: string | null
  sale_channel?: string | null
  notes: string | null
}
export interface ReportPayment { kind: string; status: string; amount_cop: number; method: string | null }

/** «+573001234567» o «3001234567» → «+57 300 123 4567». */
export function phoneText(raw: string | null | undefined): string {
  const d = (raw ?? '').replace(/\D/g, '')
  if (d.length === 10 && d.startsWith('3')) return `+57 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`
  if (d.length === 12 && d.startsWith('57')) return `+57 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`
  return raw?.trim() ?? ''
}

export const productName = (b: ReportBooking): string => b.plan_name?.trim() || EXPERIENCES[b.experience_id] || MANUAL_EXPERIENCES[b.experience_id] || b.experience_id
export const timeOf = (b: ReportBooking): string => (b.slot_id === 'manual' || !b.slot_id ? timeLabel(b.start_time) : slotClock(b.experience_id, b.slot_id) || timeLabel(b.start_time))
export const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** Lo abonado: pagos aprobados y los que esperan verificación, menos reembolsos (los rechazados o vencidos no cuentan). */
export function paidSoFar(payments: ReportPayment[]): { total: number; pending: number } {
  let total = 0
  let pending = 0
  for (const p of payments) {
    if (p.status !== 'approved' && p.status !== 'pending_verification') continue
    const v = p.kind === 'refund' ? -p.amount_cop : p.amount_cop
    total += v
    if (p.status === 'pending_verification') pending += v
  }
  return { total: Math.max(total, 0), pending }
}

/** Un renglón por abono (o reembolso): monto, medio y si está por verificar. */
function paymentLines(payments: ReportPayment[]): string[] {
  return payments
    .filter((p) => p.status === 'approved' || p.status === 'pending_verification')
    .map((p) => {
      const pending = p.status === 'pending_verification' ? ' (por verificar)' : ''
      if (p.kind === 'refund') return `Reembolso: −${money(p.amount_cop)}${pending}`
      const how = p.kind === 'online' ? 'Bold' : PAY_METHODS[p.method ?? ''] ?? p.method ?? ''
      return `Abono: ${money(p.amount_cop)}${how ? ` · ${how}` : ''}${pending}`
    })
}

/** «sábado 21 de noviembre» (con el año solo si no es el de hoy). */
export function dateText(iso: string): string {
  const long = longDay(iso).replace(',', '')
  return iso.slice(0, 4) === new Date().toISOString().slice(0, 4) ? long.replace(/ de \d{4}$/, '') : long
}

/**
 * El mensaje, corto: el cliente, cada actividad, el pago (total, cada abono y el saldo) y quién vendió. Sin etiquetas de más: los íconos
 * dicen qué es cada renglón.
 */
export function buildSaleReport(input: { bookings: ReportBooking[]; payments: ReportPayment[]; document?: string | null; quoteCode?: string | null }): string {
  const list = [...input.bookings].sort((a, b) => a.date.localeCompare(b.date) || (a.start_time ?? '').localeCompare(b.start_time ?? ''))
  const first = list[0]
  if (!first) return ''
  const payable = list.reduce((n, b) => n + (b.payable_cop ?? 0), 0)
  const { total: paid } = paidSoFar(input.payments)
  const balance = Math.max(payable - paid, 0)
  const hotel = first.lodging?.trim() || first.hotel_name?.trim() || ''
  const out: string[] = ['🪂 *NUEVA RESERVA*', '', `👤 *${first.holder_name}*`]
  if (first.holder_phone) out.push(`📱 ${phoneText(first.holder_phone)}`)
  if (input.document) out.push(`🪪 ${documentText(input.document)}`)
  if (hotel) out.push(`🏨 ${hotel}`)

  list.forEach((b, i) => {
    const when = timeOf(b)
    const name = `${list.length > 1 ? `${i + 1}. ` : ''}${productName(b)}${when ? ` · ${when}` : ''}`
    out.push('', `🎯 *${name}*`, `📅 ${upper(dateText(b.date))}`)
    out.push(`👥 ${peopleText(b.adults, b.children, b.infants)}`)
    if (list.length > 1 && b.payable_cop !== null) out.push(`💵 ${money(b.payable_cop)}`)
  })

  const pays = paymentLines(input.payments)
  out.push('', `💰 Total: ${money(payable)}`, ...(pays.length ? pays : [`Abono: ${money(0)}`]), balance > 0 ? `*Saldo: ${money(balance)}*` : `*Saldo: ${money(0)}* ✅`)

  const seller = first.advisor_name?.trim() || (first.sale_channel === 'web' ? 'Web' : '')
  const channel = first.sale_channel ? SALE_CHANNEL[first.sale_channel] ?? first.sale_channel : ''
  out.push('')
  if (seller || channel) out.push(`🧑‍💼 ${[seller, channel && channel !== seller ? channel : ''].filter(Boolean).join(' · ')}`)
  const notes = list.map((b) => b.notes?.trim()).filter((n): n is string => !!n)
  if (notes.length) out.push(`📝 ${[...new Set(notes)].join(' · ')}`)
  out.push(`🔖 ${[input.quoteCode, list.map((b) => b.id.slice(0, 8).toUpperCase()).join(', ')].filter(Boolean).join(' · ')}`)
  return out.join('\n')
}
