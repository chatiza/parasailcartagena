import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import AdminApp from './AdminApp'
import { SLOT_TIME } from './labels'

/** «Operación» (asesores y proveedores): el producto y la hora de una venta manual tienen que verse, no quedar en blanco. */

const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1', date: '2030-01-15', slot_id: 'manual', experience_id: 'otro', pax: 2, adults: 2, children: 0, infants: 0, holder_name: 'Ana Pérez', holder_phone: null, lodging: null,
  provider_name: null, payable_cop: null, paid_cop: null, balance_due_cop: null, booking_status: 'confirmed', attendance_status: 'pending', notes: null, original_date: null,
  reschedule_count: 0, pending_changes: 0, sale_channel: 'whatsapp', plan_name: 'Tour Cabo de la Vela', hotel_name: null, start_time: '07:00', ...over,
})

function openOperation(rows: Record<string, unknown>[]) {
  window.location.hash = '#/admin/operacion'
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'b1', role: 'advisor', full_name: 'Asesora', provider_id: null, provider_name: null } }), { status: 200 })
    if (u.includes('ops-bookings')) return new Response(JSON.stringify({ rows, total: rows.length, page: 1, size: 20 }), { status: 200 })
    return new Response('{}', { status: 200 })
  })
  render(<AdminApp />)
}

describe('Operación: ventas manuales', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('un producto propio (que no es de la web) muestra su nombre y la hora escrita', async () => {
    openOperation([row()])
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    expect(within(card).getByText('Tour Cabo de la Vela')).toBeInTheDocument()
    expect(within(card).getByLabelText('Hora: 7:00 a. m.')).toHaveTextContent('7:00a. m.')
  })

  it('sin hora escrita muestra solo el producto, sin un «·» colgando', async () => {
    openOperation([row({ start_time: null })])
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    expect(within(card).getByText('Tour Cabo de la Vela')).toBeInTheDocument()
    expect(within(card).getByText('Sin hora')).toBeInTheDocument()
    expect(card).not.toHaveTextContent('·')
  })

  it('un producto que sí es una experiencia de la web (Parasail) vendido a mano también muestra su hora', async () => {
    openOperation([row({ experience_id: 'parasail', plan_name: 'Parasail', start_time: '17:30' })])
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    expect(within(card).getByText('Parasail')).toBeInTheDocument()
    expect(within(card).getByLabelText('Hora: 5:30 p. m.')).toBeInTheDocument()
  })

  it('una reserva de la web: experiencia · horario, y su hora en la ficha', async () => {
    // Los horarios de la web de Parasail están PENDIENTES (SLOT_TIME.parasail vacío): la prueba pone uno y deja el real al final.
    const real = SLOT_TIME.parasail!
    SLOT_TIME.parasail = { afternoon: '5:00 p. m.' }
    try {
      openOperation([row({ slot_id: 'afternoon', experience_id: 'parasail', plan_name: null, start_time: null, sale_channel: 'web' })])
      const card = (await screen.findByText('Ana Pérez')).closest('li')!
      expect(card).toHaveTextContent('Parasail · Tarde')
      expect(within(card).getByLabelText('Hora: 5:00 p. m.')).toBeInTheDocument()
    } finally {
      SLOT_TIME.parasail = real
    }
  })
})
