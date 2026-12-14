import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import BookingDetail from './pages/BookingDetail'
import type { Me } from './api'

/** Botón «Confirmar pago de Bold»: solo para el administrador y solo cuando el pago en línea sigue sin confirmarse. */

const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
const booking = (over: Record<string, unknown> = {}) => ({
  id: ID, holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', holder_email: 'a@x.co', lodging: 'Hotel Sol', experience_id: 'cabalgata', date: '2026-11-07', slot_id: 'afternoon',
  adults: 2, children: 0, pax: 2, booking_status: 'pending_confirmation', attendance_status: 'pending', payment_status: 'pending', online_status: 'pending_payment',
  total_cop: 260000, discount_cop: 0, payable_cop: 260000, deposit_cop: 52000, received_cop: 0, refunded_cop: 0, net_paid_cop: 0, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: null, advisor_name: null,
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'web', bold_payment_id: null, created_at: '2026-11-06T22:32:00Z', source: 'web',
  ...over,
})
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
let posts: { path: string; body: Record<string, unknown> }[]
let current: Record<string, unknown>

beforeEach(() => {
  posts = []
  current = booking()
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') {
      posts.push({ path: String(url).replace('/api/admin/', ''), body: JSON.parse(init.body ?? '{}') })
      return new Response(JSON.stringify({ ok: true, status: 'paid', whatsapp: [{ kind: 'paidCustomer', ok: true }, { kind: 'paidAdvisor', ok: true }] }), { status: 200 })
    }
    return new Response(JSON.stringify({ booking: current, payments: [], changes: [], audit: [] }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const open = (me: Me = ADMIN) =>
  render(
    <AdminProvider me={me} signOut={() => undefined}>
      <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
    </AdminProvider>,
  )

describe('Confirmar pago de Bold (panel)', () => {
  it('el administrador ve el botón en una reserva pendiente de pago en línea', async () => {
    open()
    expect(await screen.findByRole('button', { name: /Confirmar pago de Bold/ })).toBeInTheDocument()
  })

  it('no aparece si la reserva ya está pagada, si el vencimiento ya la canceló o si quien mira no es administrador', async () => {
    current = booking({ online_status: 'paid', booking_status: 'confirmed' })
    const { unmount } = open()
    await screen.findByText(/Alvaro Rodriguez/)
    expect(screen.queryByRole('button', { name: /Confirmar pago de Bold/ })).not.toBeInTheDocument()
    unmount()
    current = booking()
    open({ ...ADMIN, role: 'advisor' })
    await screen.findByText(/Alvaro Rodriguez/)
    expect(screen.queryByRole('button', { name: /Confirmar pago de Bold/ })).not.toBeInTheDocument()
  })

  it('pide confirmar, manda la orden con el motivo y avisa que el WhatsApp salió', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: /Confirmar pago de Bold/ }))
    expect(screen.getByText(/no registres además un abono manual/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/ID del pago en Bold/), 'PAY123')
    await user.click(screen.getByRole('button', { name: 'Confirmar pago' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ path: 'bookings/confirm-online', body: { booking_id: ID, reason: 'Bold aprobó el pago pero el aviso no llegó', bold_payment_id: 'PAY123' } })
    expect(await screen.findByText(/El WhatsApp de confirmación se envió al cliente/)).toBeInTheDocument()
  })

  it('si el WhatsApp al cliente falla, lo dice claro para que el administrador le escriba', async () => {
    vi.stubGlobal('fetch', async (_url: string, init?: { method?: string }) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ ok: true, status: 'paid', whatsapp: [{ kind: 'paidCustomer', ok: false }, { kind: 'paidAdvisor', ok: true }] }), { status: 200 })
        : new Response(JSON.stringify({ booking: current, payments: [], changes: [], audit: [] }), { status: 200 }),
    )
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: /Confirmar pago de Bold/ }))
    await user.click(screen.getByRole('button', { name: 'Confirmar pago' }))
    expect(await screen.findByText(/NO se pudo enviar/)).toBeInTheDocument()
  })
})
