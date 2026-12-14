import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildDateChangeMessages, whenChanged, whenOf } from './_lib/dateChangeNotify.js'
import type { BookingRow } from './_lib/store.js'

/** Cambio de fecha de una reserva: la cotización sigue a la reserva y el equipo (proveedor incluido) recibe el antes y el ahora. */

const DISCOVERY = '11111111-0000-0000-0000-000000000001'
const VELAS = '11111111-0000-0000-0000-000000000003'
const DISC = { phone: '+573151112233', products: null, providerId: DISCOVERY }
const ADMIN = { phone: '+573001112233', products: null }

const booking = (over: Partial<BookingRow> = {}): BookingRow => ({
  id: 'aaaaaaaa-0000-0000-0000-00000000000a', experience_id: 'velero', date: '2030-03-12', start_time: '05:00', adults: 2, children: 0,
  holder_name: 'Caro Tres', holder_phone: '3001112235', plan_name: 'Velero al amanecer', total_cop: 360000, amount_due_cop: 100000,
  discount_cop: 0, lodging: 'Hotel', source: 'manual', sale_channel: 'whatsapp', booking_status: 'rescheduled', lang: 'es', status: 'paid',
  slot_id: 'manual', duration_id: 'manual', ...over,
} as BookingRow)

describe('aviso de cambio de fecha', () => {
  const before = { date: '2030-03-10', slot_id: 'manual', start_time: '05:00' }

  it('lleva el antes y el ahora, a cada número que recibe las ventas del producto (proveedor incluido)', () => {
    const list = buildDateChangeMessages(booking(), before, [ADMIN, DISC], 'Cliente pidió cambiar')
    expect(list.map((m) => m.to)).toEqual([ADMIN.phone, DISC.phone])
    const detail = list[0]!.variables[1]!
    expect(list[0]!.kind).toBe('paidAdvisor')
    expect(detail).toMatch(/^📅 CAMBIO DE FECHA · Antes: \S+ 10 mar · 5:00 a\. m\. · AHORA: \S+ 12 mar · 5:00 a\. m\. · Velero al amanecer/)
    expect(detail).toContain('Motivo: Cliente pidió cambiar')
    expect(list[0]!.variables[2]).toBe('573001112235')
  })
  it('sin abono sale como aviso de pago pendiente', () => {
    expect(buildDateChangeMessages(booking({ amount_due_cop: 0 }), before, [ADMIN])[0]!.kind).toBe('pendingAdvisor')
  })
  it('una reserva con operador alternativo no le llega al proveedor habitual', () => {
    const alt = booking({ fulfillment: 'alternative', provider_id: VELAS, operator_id: VELAS })
    expect(buildDateChangeMessages(alt, before, [ADMIN, DISC]).map((m) => m.to)).toEqual([ADMIN.phone])
  })
  it('quien tiene apagado el producto no lo recibe', () => {
    expect(buildDateChangeMessages(booking(), before, [{ ...DISC, products: ['cabalgata'] }])).toEqual([])
  })
  it('detecta si cambió la fecha o la hora', () => {
    expect(whenChanged(before, whenOf(booking()))).toBe(true)
    expect(whenChanged(before, { ...before, start_time: '06:00' })).toBe(true)
    expect(whenChanged(before, { ...before })).toBe(false)
  })
})

describe('la cotización sigue la fecha de su reserva (migración)', () => {
  const sql = readFileSync('supabase/migrations/20270226000000_quote_items_follow_booking_date.sql', 'utf8')
  it('un disparador copia fecha y hora de la reserva a su producto de la cotización', () => {
    expect(sql).toMatch(/create trigger bookings_quote_items_follow after update of date, start_time on public\.bookings/)
    expect(sql).toMatch(/update public\.quote_items i\s+set date = new\.date/)
  })
  it('corrige una vez los productos que ya quedaron con la fecha vieja', () => {
    expect(sql).toMatch(/from public\.bookings b\s+where b\.id = i\.booking_id/)
  })
})
