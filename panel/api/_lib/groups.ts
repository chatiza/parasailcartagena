import { rest, type BookingRow, type PaymentStatus } from './store.js'

// Compras con varias actividades y un solo pago (columna group_id, migración 20261128000000).
// Cada actividad es una reserva; las del mismo carrito comparten `group_id` (el id de la primera, que lleva el link de Bold).

/** Las reservas de la misma compra (incluida la que lleva el link). Una reserva suelta devuelve solo sí misma. */
export async function getGroup(b: BookingRow): Promise<BookingRow[]> {
  if (!b.group_id) return [b]
  const rows = (await (await rest(`bookings?group_id=eq.${b.group_id}&select=*&order=created_at.asc`)).json().catch(() => null)) as unknown
  return Array.isArray(rows) && rows.length ? (rows as BookingRow[]) : [b]
}

/** Lo que Bold debe haber cobrado por esta compra: la suma de los anticipos de todas sus reservas. */
export const groupDue = (group: BookingRow[]): number => group.reduce((sum, r) => sum + r.amount_due_cop, 0)

/**
 * Pasa a «pagada» las demás reservas de la compra (la que lleva el link ya se marcó aparte) que todavía no lo estén. Es atómico por fila: solo
 * devuelve las que ESTE llamado cambió, así dos avisos casi simultáneos no repiten correos ni WhatsApp. Una reserva suelta no tiene grupo → [].
 */
export async function markGroupMembersPaid(b: BookingRow, patch: { paid_at: string; bold_payment_id?: string | null }): Promise<BookingRow[]> {
  if (!b.group_id) return []
  const res = await rest(`bookings?group_id=eq.${b.group_id}&id=neq.${b.id}&status=neq.paid`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'paid', ...patch }),
    prefer: 'return=representation',
  })
  const rows = (await res.json().catch(() => [])) as unknown
  return Array.isArray(rows) ? (rows as BookingRow[]) : []
}

/** Cambia de estado a las demás reservas de la compra que estén en uno de `from` (rechazo o anulación del cobro). Mejor esfuerzo: nunca lanza. */
export async function updateGroupMembers(b: BookingRow, from: PaymentStatus[], patch: Partial<BookingRow>): Promise<BookingRow[]> {
  if (!b.group_id) return []
  try {
    const res = await rest(`bookings?group_id=eq.${b.group_id}&id=neq.${b.id}&status=in.(${from.join(',')})`, { method: 'PATCH', body: JSON.stringify(patch), prefer: 'return=representation' })
    const rows = (await res.json().catch(() => [])) as unknown
    return Array.isArray(rows) ? (rows as BookingRow[]) : []
  } catch (e) {
    console.error('[store] no se pudo actualizar el resto de la compra', e)
    return []
  }
}
