import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import BookingDetail from './pages/BookingDetail'
import type { Me } from './api'

/**
 * «Reservas con proveedor sin valor neto definido»: una reserva queda sin valor a pagarle al proveedor cuando ese día no había uno
 * vigente (p. ej. el valor empezó a regir después). El administrador lo pone a mano desde la ficha de la reserva.
 */

const ID = 'bbbbbbbb-0000-0000-0000-00000000000b'
const booking = {
  id: ID, holder_name: 'Valentina Cove', holder_phone: '+573001234567', holder_email: 'v@x.co', lodging: null, experience_id: 'paddle', date: '2026-11-03', slot_id: 'manual',
  adults: 2, children: 0, pax: 2, booking_status: 'completed', attendance_status: 'attended', payment_status: 'paid', online_status: 'paid',
  total_cop: 230000, discount_cop: 0, payable_cop: 230000, deposit_cop: 0, received_cop: 230000, refunded_cop: 0, net_paid_cop: 230000, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: 'p1', provider_name: 'Discovery', advisor_id: null, advisor_name: null,
  commission_cop: null as number | null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'directo', bold_payment_id: null, created_at: '2026-11-02T22:32:00Z', source: 'manual', start_time: '18:15',
  sale_channel: 'whatsapp', plan_name: 'Paddle nocturno *por pareja',
}
const person = (role: Me['role']): Me => ({ id: 'a1', role, full_name: 'Persona', provider_id: null, provider_name: null })

let current: typeof booking
let rpcs: { name: string; body: Record<string, unknown> }[]
beforeEach(() => {
  current = { ...booking }
  rpcs = []
  vi.stubGlobal('fetch', async (input: string, init: { method?: string; body?: string } = {}) => {
    const u = String(input)
    if (u.includes('/rpc/')) {
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      rpcs.push({ name: u.split('/rpc/')[1]!, body })
      if (u.endsWith('set_booking_commission')) current = { ...current, commission_cop: Number(body.p_amount), commission_status: 'pending' }
      return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
    }
    return new Response(JSON.stringify({ booking: current, payments: [], changes: [], audit: [] }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const open = (role: Me['role'] = 'admin') =>
  render(
    <AdminProvider me={person(role)} signOut={() => undefined}>
      <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
    </AdminProvider>,
  )
const pago = async () => within((await screen.findByRole('heading', { name: /Pago al proveedor/ })).closest('section')!)

describe('valor a pagar al proveedor, puesto a mano', () => {
  it('una reserva con proveedor y sin valor lo explica y ofrece ponerlo', async () => {
    open()
    const s = await pago()
    expect(s.getByText(/no tenía un valor neto vigente/)).toBeInTheDocument()
    expect(s.getByText(/un valor nuevo en Proveedores no cambia las reservas que ya existen/)).toBeInTheDocument()
    expect(s.getByRole('button', { name: 'Poner el valor a pagar' })).toBeInTheDocument()
  })

  it('se guarda el total con su motivo; sin valor o sin motivo no deja guardar', async () => {
    const user = userEvent.setup()
    open()
    await user.click((await pago()).getByRole('button', { name: 'Poner el valor a pagar' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Valor a pagar al proveedor' }))
    expect(dialog.getByText('Discovery')).toBeInTheDocument()
    const guardar = dialog.getByRole('button', { name: 'Guardar' })
    expect(guardar).toBeDisabled()
    await user.type(dialog.getByLabelText('Valor a pagar (COP)'), '400.000')
    expect(guardar).toBeDisabled() // falta el motivo
    await user.type(dialog.getByLabelText('Motivo'), 'ok')
    expect(guardar).toBeDisabled() // muy corto
    await user.clear(dialog.getByLabelText('Motivo'))
    await user.type(dialog.getByLabelText('Motivo'), 'La tarifa del paddle empezó un día después')
    await user.click(guardar)
    await waitFor(() => expect(rpcs).toEqual([{ name: 'set_booking_commission', body: { p_id: ID, p_amount: 400000, p_reason: 'La tarifa del paddle empezó un día después' } }]))
    // La ficha se actualiza: ya tiene valor y el botón pasa a «Cambiar».
    const s = await pago()
    await waitFor(() => expect(s.getByText('Valor a pagar').nextElementSibling).toHaveTextContent(/400\.000/))
    expect(s.getByRole('button', { name: 'Cambiar valor' })).toBeInTheDocument()
    expect(s.queryByText(/no tenía un valor neto vigente/)).not.toBeInTheDocument()
  })

  it('no se ofrece si ya está liquidada, si la reserva está cancelada o si no es el administrador', async () => {
    current = { ...booking, commission_cop: 400000, commission_status: 'paid' }
    const a = open()
    expect((await pago()).queryByRole('button', { name: /valor/ })).not.toBeInTheDocument()
    a.unmount()
    current = { ...booking, booking_status: 'cancelled' }
    const b = open()
    expect((await pago()).queryByRole('button', { name: /valor/ })).not.toBeInTheDocument()
    b.unmount()
    current = { ...booking }
    open('advisor')
    await screen.findByText('Valentina Cove')
    expect(screen.queryByRole('button', { name: 'Poner el valor a pagar' })).not.toBeInTheDocument()
  })
})
