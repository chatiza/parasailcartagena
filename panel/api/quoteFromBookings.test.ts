import { describe, expect, it } from 'vitest'
import { fromBookings } from './_lib/admin/quotes.js'

const item = (o: Partial<Parameters<typeof fromBookings>[0][number]> = {}) => ({
  booking_id: 'b1', name: 'Paddle', date: '2026-11-25', start_time: '08:00', adults: 2, children: 0, infants: 0,
  per_person: true, unit_price_cop: 100000, discount_cop: 0, total_cop: 200000, ...o,
})

describe('cotización vendida: los productos como están sus reservas', () => {
  it('toma fecha, hora, personas y valor de la reserva', () => {
    const [it0] = fromBookings([item()], [{ id: 'b1', plan_name: 'Paddle', date: '2026-11-27', start_time: '09:00', adults: 3, children: 0, infants: 1, payable_cop: 300000 }])
    expect(it0).toMatchObject({ date: '2026-11-27', start_time: '09:00', adults: 3, infants: 1, per_person: true, unit_price_cop: 100000, total_cop: 300000 })
  })
  it('sin reserva, el producto queda como se cotizó', () => {
    expect(fromBookings([item({ booking_id: null })], [])[0]).toEqual(item({ booking_id: null }))
  })
  it('un valor que no se reparte exacto por persona pasa a precio del plan', () => {
    const [it0] = fromBookings([item()], [{ id: 'b1', plan_name: null, date: '2026-11-28', start_time: null, adults: 3, children: 0, infants: null, payable_cop: 250000 }])
    expect(it0).toMatchObject({ name: 'Paddle', start_time: '08:00', per_person: false, unit_price_cop: 250000, total_cop: 250000 })
  })
})
