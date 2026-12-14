import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import AdminApp from './AdminApp'

/** Cada venta (reserva) se muestra con la hora a la que se registró, en hora de Colombia, en las listas y no solo en la ficha. */
const CREATED = '2026-11-06T22:32:00Z' // 5:32 p. m. del 6 de noviembre en Colombia
const row = {
  id: 'r1', created_at: CREATED, date: '2026-11-20', slot_id: 'afternoon_1600', experience_id: 'cabalgata', pax: 2, adults: 2, children: 0, start_time: null,
  holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', lodging: 'Hotel Sol', provider_name: 'Discovery', advisor_name: 'Karen Ríos', sale_channel: 'whatsapp', plan_name: null, hotel_name: null, check_out: null,
  booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'partial', online_status: 'paid', payable_cop: 260000, paid_cop: 52000, balance_due_cop: 208000, net_paid_cop: 52000,
  notes: null, original_date: null, reschedule_count: 0, pending_changes: 0, commission_cop: 0, commission_status: 'none', origin: null, is_sale: true, provider_id: null, cancel_reason: null,
}

describe('hora de registro de cada venta', () => {
  let role: 'admin' | 'advisor'
  beforeEach(() => {
    role = 'advisor'
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role, full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('ops-bookings') || /\/bookings(\?|$)/.test(u)) return new Response(JSON.stringify({ rows: [row], total: 1, page: 1, size: 25 }), { status: 200 })
      return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 25, providers: [], experiences: [] }), { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
  })

  it('la lista de Reservas del asesor trae la columna «Registrada» con el día y la hora', async () => {
    window.location.hash = '#/admin/consulta'
    render(<AdminApp />)
    const th = await screen.findByRole('columnheader', { name: 'Registrada' })
    expect(th).toBeInTheDocument()
    expect(within(th.closest('table')!).getAllByText('6 de nov, 5:32 p. m.').length).toBeGreaterThan(0)
  })

  it('la lista de Reservas del administrador también, y se puede ordenar por ella', async () => {
    role = 'admin'
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const th = await screen.findByRole('columnheader', { name: /Registrada/ })
    expect(within(th).getByRole('button')).toBeInTheDocument() // cabecera ordenable
    expect(within(th.closest('table')!).getAllByText('6 de nov, 5:32 p. m.').length).toBeGreaterThan(0)
  })
})
