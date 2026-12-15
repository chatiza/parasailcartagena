import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './provider-sheet.js'
import { hourLabel, isRealBooking, stateOf, toPartnerSales, toSheetBooking, type RawBooking } from './_lib/provider-sheet.js'

/* Hoja de respaldo del proveedor (Marine Parasail, el parasail): solo lectura, con secreto por producto y una base (PostgREST) simulada en memoria. */

// La web aún no tiene horarios del parasail (datos pendientes): un catálogo de prueba con dos salidas para ver la hora de las reservas web.
vi.mock('../src/config/experiences.js', () => {
  const experiences = [
    {
      id: 'parasail', photo: '/photos/parasail.jpg', artPosition: 'center', photoPosition: 'center 40%',
      durations: [{ id: 'vuelo', minutes: 60, rates: { adult: null, child: null, group: null } }],
      slots: [{ id: 'morning_0530', startTime: '05:30' }, { id: 'afternoon_1600', startTime: '16:00' }],
      maxPassengers: null, childMaxAge: null, extras: [],
    },
  ]
  return { experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

const SECRET = 'parasail-secret-0123456789-abcdef'
const B1 = '11111111-1111-1111-1111-111111111111'
const B2 = '22222222-2222-2222-2222-222222222222'
const B3 = '33333333-3333-3333-3333-333333333333'
const B4 = '44444444-4444-4444-4444-444444444444'
const M1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const M2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const ADJ = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const SELLER = 'dddddddd-dddd-dddd-dddd-dddddddddddd'

const booking = (over: Partial<RawBooking>): RawBooking => ({
  id: B1, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z', status: 'paid', source: 'manual', sale_channel: 'whatsapp',
  date: '2026-11-20', original_date: null, slot_id: 'morning_0530', start_time: null, adults: 2, children: 1, infants: 0,
  total_cop: 480_000, discount_cop: 0, holder_name: 'Ana Pérez', holder_phone: '+57 300 111 2233',
  booking_status: 'confirmed', attendance_status: 'pending', ...over,
})

let tables: Record<string, Record<string, unknown>[]>
let calls: { url: string; method: string }[]

beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'https://db.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key')
  vi.stubEnv('PROVIDER_SHEET_SECRET_PARASAIL', SECRET)
  calls = []
  tables = {
    bookings: [
      booking({ id: B1 }) as unknown as Record<string, unknown>,
      // Web pagada, con su hora por el horario de la web.
      booking({ id: B2, source: 'web', sale_channel: null, status: 'paid', date: '2026-11-25', total_cop: 160_000, adults: 1, children: 0 }) as unknown as Record<string, unknown>,
      // Web sin pagar: no es una reserva.
      booking({ id: B3, source: 'web', status: 'expired', booking_status: 'pending_confirmation' }) as unknown as Record<string, unknown>,
      // Manual cancelada: se respalda, sin saldo.
      booking({ id: B4, booking_status: 'cancelled', date: '2026-11-10', start_time: '05:30' }) as unknown as Record<string, unknown>,
    ],
    booking_finance_def: [
      { booking_id: B1, received_cop: 100_000, refunded_cop: 0 },
      { booking_id: B2, received_cop: 32_000, refunded_cop: 0 },
    ],
    inventory_movements: [
      { id: M1, created_at: '2026-11-02T10:00:00Z', created_by: SELLER, activity_date: '2026-11-20', turn: '05:30', units: 4, kind: 'sale', corrects_id: null, customer_name: 'Luis', note: null },
      { id: M2, created_at: '2026-11-03T10:00:00Z', created_by: SELLER, activity_date: '2026-11-21', turn: '05:30', units: 2, kind: 'sale', corrects_id: null, customer_name: 'Mía', note: 'grupo' },
      { id: ADJ, created_at: '2026-11-03T11:00:00Z', created_by: SELLER, activity_date: '2026-11-21', turn: '05:30', units: -2, kind: 'adjustment', corrects_id: M2, customer_name: null, note: 'error' },
    ],
    inventory_sale_contacts: [{ movement_id: M1, contact: '3001234567' }],
    staff: [{ user_id: SELLER, full_name: 'Sara (Marine Parasail)' }],
  }
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    calls.push({ url: input, method: init?.method ?? 'GET' })
    const table = url.pathname.replace('/rest/v1/', '')
    const offset = Number(url.searchParams.get('offset') ?? 0)
    let rows = tables[table] ?? []
    // Filtro `col=in.(…)` como lo hace PostgREST.
    for (const [k, v] of url.searchParams) {
      const m = /^in\.\((.*)\)$/.exec(v)
      if (m) { const set = new Set(m[1]!.split(',')); rows = rows.filter((r) => set.has(String(r[k]))) }
      // Filtro `fulfillment=eq.…` (operador alternativo); sin la columna en la fila cuenta como 'regular'.
      if (k === 'fulfillment' && v.startsWith('eq.')) rows = rows.filter((r) => (r.fulfillment ?? 'regular') === v.slice(3))
    }
    return new Response(JSON.stringify(offset ? [] : rows), { status: 200 })
  }))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

const call = (product: string, auth?: string) =>
  GET(new Request(`https://x.test/api/provider-sheet?product=${product}`, auth ? { headers: { authorization: auth } } : {}))

describe('GET /api/provider-sheet', () => {
  it('exige el secreto del producto', async () => {
    expect((await call('parasail')).status).toBe(401)
    expect((await call('parasail', 'Bearer otro-secreto-0123456789-abcdef')).status).toBe(401)
    expect(calls).toHaveLength(0)
  })

  it('un producto sin secreto configurado (o con uno muy corto) no responde datos, y un producto que no tiene hoja no se lee', async () => {
    vi.stubEnv('PROVIDER_SHEET_SECRET_PARASAIL', '')
    expect((await call('parasail', `Bearer ${SECRET}`)).status).toBe(503)
    vi.stubEnv('PROVIDER_SHEET_SECRET_PARASAIL', 'corto-123')
    expect((await call('parasail', 'Bearer corto-123')).status).toBe(503)
    vi.stubEnv('PROVIDER_SHEET_SECRET_PARASAIL', SECRET)
    expect((await call('velero', `Bearer ${SECRET}`)).status).toBe(400)
    expect((await call('club', `Bearer ${SECRET}`)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('devuelve solo reservas reales del parasail y las ventas de aliados, sin escribir nada', async () => {
    const res = await call('parasail', `Bearer ${SECRET}`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { product: string; product_name: string; bookings: Record<string, unknown>[]; partner_sales: Record<string, unknown>[] }
    expect(body.product).toBe('parasail')
    expect(body.product_name).toBe('Parasail')
    // Más reciente (por fecha de actividad) primero; la web vencida no sale.
    expect(body.bookings.map((b) => b.id)).toEqual([B2, B1, B4])
    const b1 = body.bookings.find((b) => b.id === B1)!
    expect(b1).toMatchObject({ state: 'confirmed', time: '5:30 a. m.', pax: 3, payable_cop: 480_000, paid_cop: 100_000, balance_cop: 380_000, channel: 'WhatsApp' })
    // Parasail no lleva hospedaje ni recogida: la hoja no tiene alojamiento ni hora de recogida.
    expect(b1).not.toHaveProperty('lodging')
    expect(b1).not.toHaveProperty('pickup_time')
    expect(body.bookings.find((b) => b.id === B2)).toMatchObject({ channel: 'Web (pago en línea)', balance_cop: 128_000 })
    expect(body.bookings.find((b) => b.id === B4)).toMatchObject({ state: 'cancelled', balance_cop: 0 })
    // Sin datos que el proveedor no necesita.
    expect(JSON.stringify(body)).not.toMatch(/holder_email|bold_|commission|document|lodging|hotel|pickup/)
    expect(body.partner_sales).toEqual([
      expect.objectContaining({ id: M2, state: 'voided', units: 0, seller: 'Sara (Marine Parasail)', note: 'grupo' }),
      expect.objectContaining({ id: M1, state: 'active', units: 4, contact: '3001234567', customer: 'Luis' }),
    ])
    // Solo lectura: todas las llamadas a la base son GET y filtran por el producto.
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
    expect(calls.find((c) => c.url.includes('/bookings?'))!.url).toContain('experience_id=eq.parasail')
    expect(calls.find((c) => c.url.includes('/bookings?'))!.url).not.toMatch(/lodging|hotel_name/)
    expect(calls.find((c) => c.url.includes('/inventory_movements?'))!.url).toContain('experience_id=eq.parasail')
    // Ni recogidas ni hotel: no lee booking_pickups y de los contactos de los aliados solo pide el contacto.
    expect(calls.some((c) => c.url.includes('/booking_pickups'))).toBe(false)
    expect(calls.find((c) => c.url.includes('/inventory_sale_contacts?'))!.url).toContain('select=movement_id,contact&')
  })

  it('una reserva con operador alternativo no le sale al proveedor (no la opera); sin la migración, la hoja sale igual', async () => {
    const B5 = '55555555-5555-5555-5555-555555555555'
    tables.bookings!.push(booking({ id: B5, fulfillment: 'alternative' } as never) as unknown as Record<string, unknown>)
    const body = (await (await call('parasail', `Bearer ${SECRET}`)).json()) as { bookings: { id: string }[] }
    expect(body.bookings.map((b) => b.id)).toEqual([B2, B1, B4])
    // La base aún sin la columna: la consulta de alternativas falla y no se oculta nada.
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) =>
      input.includes('fulfillment=eq.alternative') ? new Response('{"code":"42703"}', { status: 400 }) : base(input, init))
    const again = (await (await call('parasail', `Bearer ${SECRET}`)).json()) as { bookings: { id: string }[] }
    expect(again.bookings.map((b) => b.id)).toContain(B5)
  })
})

describe('transformaciones', () => {
  it('estados, horas y reservas reales', () => {
    expect(hourLabel('05:30')).toBe('5:30 a. m.')
    expect(hourLabel('17:30')).toBe('5:30 p. m.')
    expect(hourLabel(null)).toBe('')
    expect(stateOf({ status: 'paid', booking_status: 'completed', attendance_status: 'attended' })).toBe('attended')
    expect(stateOf({ status: 'paid', booking_status: 'completed', attendance_status: 'no_show' })).toBe('no_show')
    expect(stateOf({ status: 'refunded', booking_status: 'cancelled', attendance_status: 'pending' })).toBe('refunded')
    expect(isRealBooking({ source: 'web', status: 'pending_payment' })).toBe(false)
    expect(isRealBooking({ source: 'web', status: 'refunded' })).toBe(true)
    expect(isRealBooking({ source: 'manual', status: 'paid' })).toBe(true)
  })

  it('una reprogramada guarda la fecha original y el descuento baja el total', () => {
    const r = toSheetBooking('parasail', booking({ original_date: '2026-11-15', discount_cop: 30_000, booking_status: 'rescheduled' }))
    expect(r).toMatchObject({ state: 'rescheduled', original_date: '2026-11-15', payable_cop: 450_000, paid_cop: 0, balance_cop: 450_000 })
  })

  it('un horario antiguo de la web sale en español', () => {
    expect(toSheetBooking('parasail', booking({ slot_id: 'morning' })).time).toBe('Mañana')
    expect(toSheetBooking('parasail', booking({ slot_id: 'afternoon_1600' })).time).toBe('4:00 p. m.')
  })

  it('ventas de aliados: cupos netos con los ajustes', () => {
    const sales = toPartnerSales(
      [
        { id: M1, created_at: 'x', activity_date: '2026-11-20', turn: '05:30', units: 5, kind: 'sale' },
        { id: ADJ, created_at: 'y', activity_date: '2026-11-20', turn: '05:30', units: -1, kind: 'adjustment', corrects_id: M1 },
      ],
      [],
      new Map(),
    )
    expect(sales).toEqual([expect.objectContaining({ id: M1, units: 4, state: 'active', time: '5:30 a. m.' })])
  })
})
