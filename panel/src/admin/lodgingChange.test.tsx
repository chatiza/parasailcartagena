import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { LodgingModal } from './LodgingChange'
import BookingDetail from './pages/BookingDetail'
import type { Me } from './api'

/**
 * Cambiar el hotel (lugar de recogida) de una reserva: directo, sin aprobación, y por defecto también en las otras reservas próximas del
 * mismo cliente (una venta de dos productos son dos reservas).
 */

const ID = 'aaaaaaaa-0000-0000-0000-0000000000c1'
const OTHER = 'aaaaaaaa-0000-0000-0000-0000000000c2'
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const booking = {
  id: ID, holder_name: 'Ana Pérez', holder_phone: '+573001112233', holder_email: '', lodging: 'Hotel Viejo', experience_id: 'velero', date: '2026-12-12', slot_id: 'afternoon',
  adults: 2, children: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'partial', online_status: 'none',
  total_cop: 480000, discount_cop: 0, payable_cop: 480000, deposit_cop: 0, received_cop: 200000, refunded_cop: 0, net_paid_cop: 200000, unverified_cop: 0, balance_due_cop: 280000,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: 'u2', advisor_name: 'Laura',
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'manual', bold_payment_id: null, created_at: '2026-12-01T15:00:00Z', source: 'manual', start_time: null,
}

let calls: { url: string; body: Record<string, unknown> }[]
let siblings: unknown[]
let changed: string[]

beforeEach(() => {
  calls = []
  siblings = [{ id: OTHER, experience_id: 'otro', plan_name: 'Tour Cabo de la Vela', hotel_name: null, date: '2026-12-13', lodging: 'Hotel Viejo' }]
  changed = [ID, OTHER]
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} })
    if (u.endsWith('rpc/booking_lodging_siblings')) return new Response(JSON.stringify({ ok: true, result: siblings }), { status: 200 })
    if (u.endsWith('rpc/set_booking_lodging')) return new Response(JSON.stringify({ ok: true, result: changed }), { status: 200 })
    if (u.includes('/rpc/')) return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
    if (u.includes(`/bookings/${ID}`)) return new Response(JSON.stringify({ booking, payments: [], changes: [], audit: [], operator_loss: null }), { status: 200 })
    return new Response(JSON.stringify({ rows: [], total: 0 }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`rpc/${name}`)).map((c) => c.body)

describe('cambiar el hotel de una reserva', () => {
  it('muestra las otras reservas del cliente y por defecto las cambia también', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<LodgingModal bookingId={ID} name="Ana Pérez" current="Hotel Viejo" onClose={() => {}} onDone={onDone} />)
    const form = screen.getByRole('dialog', { name: /Cambiar hotel · Ana Pérez/ })
    expect(await within(form).findByText(/Tour Cabo de la Vela/)).toBeInTheDocument()
    const box = within(form).getByRole('checkbox', { name: /Cambiarlo también en sus otras reservas/ })
    expect(box).toBeChecked()
    const input = within(form).getByLabelText('Hotel o alojamiento del cliente')
    await user.clear(input)
    await user.type(input, 'Hotel Decameron')
    await user.click(within(form).getByRole('button', { name: 'Guardar hotel' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(rpc('set_booking_lodging')).toEqual([{ p_booking: ID, p_lodging: 'Hotel Decameron', p_others: true }])
    expect(await screen.findByText(/2 reservas/)).toBeInTheDocument()
  })

  it('se puede cambiar solo esta reserva', async () => {
    const user = userEvent.setup()
    changed = [ID]
    render(<LodgingModal bookingId={ID} name="Ana Pérez" current="Hotel Viejo" onClose={() => {}} onDone={() => {}} />)
    const form = screen.getByRole('dialog', { name: /Cambiar hotel/ })
    await user.click(await within(form).findByRole('checkbox'))
    const input = within(form).getByLabelText('Hotel o alojamiento del cliente')
    await user.clear(input)
    await user.type(input, 'Posada Miss Trinie')
    await user.click(within(form).getByRole('button', { name: 'Guardar hotel' }))
    await waitFor(() => expect(rpc('set_booking_lodging')).toEqual([{ p_booking: ID, p_lodging: 'Posada Miss Trinie', p_others: false }]))
    expect(await screen.findByText(/la recogida ahora es en/)).toBeInTheDocument()
  })

  it('sin otras reservas no muestra la casilla, y no deja guardar el mismo hotel', async () => {
    siblings = []
    render(<LodgingModal bookingId={ID} name="Ana Pérez" current="Hotel Viejo" onClose={() => {}} onDone={() => {}} />)
    await waitFor(() => expect(rpc('booking_lodging_siblings')).toHaveLength(1))
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar hotel' })).toBeDisabled()
  })

  it('la ficha de la reserva tiene «Cambiar hotel» junto al hotel', async () => {
    const user = userEvent.setup()
    render(<AdminProvider me={ADMIN} signOut={() => undefined}><BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} /></AdminProvider>)
    await user.click(await screen.findByRole('button', { name: /Cambiar hotel/ }))
    expect(screen.getByRole('dialog', { name: /Cambiar hotel · Ana Pérez/ })).toBeInTheDocument()
  })
})
