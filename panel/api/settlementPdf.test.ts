import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { GET as adminGet } from './admin.js'
import { periodText, renderSettlementPdf, settlementView, type SettlementBooking, type SettlementPayment, type SettlementRecord } from './_lib/settlement-pdf.js'

/* El PDF de una liquidación para el proveedor: la cuenta (Parasail Cartagena solo debe lo que recibió menos su parte), una fila por reserva y cada
 * pago con quién lo recibió; y la ruta del panel (solo el administrador). Base simulada. */

const SB = 'https://x.supabase.co'
const SID = 'a1b2c3d4-1111-4111-8111-111111111111'
const B1 = 'b1000000-0000-4000-8000-000000000001'
const B2 = 'b2000000-0000-4000-8000-000000000002'
const B3 = 'b3000000-0000-4000-8000-000000000003'

const settlement = (over: Partial<SettlementRecord> = {}): SettlementRecord => ({
  id: SID, status: 'draft', period_from: '2026-11-01', period_to: '2026-11-30', commission_total_cop: 1000000, adjustments_cop: 0,
  collected_cop: 510000, net_cop: 490000, total_cop: 1000000, paid_at: null, payment_method: null, payment_reference: null,
  experience_id: 'parasail', only_attended: true, provider: { name: 'Marine Parasail' }, ...over,
})
const booking = (id: string, over: Partial<SettlementBooking> = {}): SettlementBooking => ({
  id, date: '2026-11-08', experience_id: 'parasail', plan_name: null, slot_id: 'amanecer', start_time: '05:30', holder_name: 'Laura Martínez',
  adults: 2, children: 0, infants: 0, payable_cop: 560000, net_paid_cop: 200000, commission_cop: 400000, attendance_status: 'attended',
  booking_status: 'completed', provider_collected_cop: 0, transfer_in_cop: 0, transfer_out_cop: 0, ...over,
})
const pay = (booking_id: string, amount_cop: number, received_by: string, over: Partial<SettlementPayment> = {}): SettlementPayment => ({
  booking_id, kind: 'manual', status: 'approved', amount_cop, method: 'transferencia', received_by, occurred_at: '2026-11-02T15:00:00Z', reference: null, ...over,
})

// El ejemplo de Jaider: parasail de $560.000, neto de Marine Parasail $400.000; Parasail Cartagena recibió $200.000 → Parasail Cartagena le debe $40.000.
// Otra reserva donde Marine Parasail cobró $300.000 de $280.000 netos: Marine Parasail le debe $20.000 a Parasail Cartagena. Y una que se pagó toda a Parasail Cartagena.
const data = () => ({
  settlement: settlement(),
  bookings: [
    booking(B1),
    booking(B2, { holder_name: 'Familia Pérez', date: '2026-11-10', adults: 1, payable_cop: 300000, net_paid_cop: 300000, commission_cop: 280000, provider_collected_cop: 300000 }),
    booking(B3, { holder_name: 'Mateo Ríos', date: '2026-11-12', adults: 2, payable_cop: 560000, net_paid_cop: 560000, commission_cop: 320000 }),
  ],
  payments: [
    pay(B1, 200000, 'us', { reference: 'TRX-881' }),
    pay(B2, 300000, 'provider', { method: 'efectivo' }),
    pay(B3, 560000, 'us', { kind: 'online', method: 'bold' }),
  ],
  adjustments: [],
})

describe('la cuenta de la liquidación', () => {
  it('por reserva: neto − lo que ya cobró el proveedor − el saldo del cliente que cobra él', () => {
    const v = settlementView(data(), '2026-12-03')
    const [r1, r2, r3] = v.rows
    expect(r1).toMatchObject({ commission: 400000, collected: 0, unpaid: 360000, owes: 40000, perPax: ' (2 × $200.000)', attendance: 'Asistió' })
    expect(r1!.payments).toEqual(['2 nov · $200.000 · Transferencia · lo recibió Parasail Cartagena · ref. TRX-881'])
    expect(r2).toMatchObject({ collected: 300000, unpaid: 0, owes: -20000 })
    expect(r2!.payments[0]).toContain('lo recibió Marine Parasail')
    expect(r3).toMatchObject({ collected: 0, unpaid: 0, owes: 320000 })
    expect(r3!.payments[0]).toContain('Bold')
    expect(v.totals).toMatchObject({ n: 3, pax: 5, commission: 1000000, collected: 300000, unpaid: 360000, live: 340000, net: 340000, stored: 490000 })
    expect(v.scope).toBe('Parasail · solo las que asistieron')
    expect(v.period).toBe('del 1 al 30 de noviembre de 2026')
    expect(v.fileName).toBe('Liquidacion-Marine-Parasail-Parasail-2026-11-01.pdf')
  })

  it('lo que recibió cada uno (Parasail Cartagena y Marine Parasail) por transferencia, efectivo y otros medios; lo que el proveedor ya tenía por un traslado, en su propia línea de la cuenta', () => {
    const d = data()
    d.payments.push(pay(B2, 50000, 'provider', { method: 'nequi' }), pay(B3, 40000, 'us', { kind: 'refund', method: 'transferencia' }), pay(B1, 70000, 'provider', { status: 'pending_verification' }))
    d.bookings[1] = { ...d.bookings[1]!, provider_collected_cop: 350000 } // la base ya cuenta el efectivo y el Nequi de Marine Parasail
    const v = settlementView(d, '2026-12-03')
    // Solo quienes recibieron dinero (en Parasail no hay un dueño aparte que reciba pagos).
    expect(v.received.filter((r) => r.total > 0)).toEqual([
      // Las transferencias y lo de Bold no se listan por reserva; el efectivo y lo demás a mano, sí (para saber de dónde sale cada valor).
      { who: 'us', name: 'Parasail Cartagena', transfer: 200000, cash: 0, other: 560000, otherDetail: 'Bold $560.000', total: 760000, n: 2, items: [] },
      {
        who: 'provider', name: 'Marine Parasail', transfer: 0, cash: 300000, other: 50000, otherDetail: 'Nequi $50.000', total: 350000, n: 2,
        items: [{ method: 'Efectivo', holder: 'Familia Pérez', date: '2026-11-10', amount: 300000 }, { method: 'Nequi', holder: 'Familia Pérez', date: '2026-11-10', amount: 50000 }],
      },
    ])
    expect(v.unverified).toBe(70000) // por verificar: aparte, no en el cuadro
    expect(v.refunds).toBe(40000)
    expect(v.totals).toMatchObject({ byProvider: 350000, byTransfer: 0, collected: 350000 })
    // Dinero de Marine Parasail que llegó por un traslado de otra actividad: va en su propia línea de la cuenta.
    d.bookings[1] = { ...d.bookings[1]!, provider_collected_cop: 400000 }
    expect(settlementView(d, '2026-12-03').totals).toMatchObject({ byProvider: 350000, byTransfer: 50000 })
  })

  it('el saldo no se le carga al proveedor si el cliente no asistió o la actividad aún no pasa; los pagos por verificar cuentan como pagados', () => {
    const d = data()
    d.bookings[0] = booking(B1, { attendance_status: 'no_show' })
    expect(settlementView(d, '2026-12-03').rows[0]).toMatchObject({ unpaid: 0, owes: 400000, attendance: 'No asistió' })
    d.bookings[0] = booking(B1, { date: '2026-12-10' })
    expect(settlementView(d, '2026-12-03').rows[0]).toMatchObject({ unpaid: 0 })
    d.bookings[0] = booking(B1)
    d.payments.push(pay(B1, 100000, 'us', { status: 'pending_verification' }))
    const r = settlementView(d, '2026-12-03').rows[0]!
    expect(r).toMatchObject({ unpaid: 260000, owes: 140000 })
    expect(r.payments[1]).toMatch(/\(por verificar\)$/)
  })

  it('los ajustes entran en el total; una pagada muestra lo que se pagó, con fecha, medio y referencia', () => {
    const d = { ...data(), adjustments: [{ amount_cop: -50000, reason: 'Descuento acordado', created_at: '2026-12-01T15:00:00Z' }] }
    expect(settlementView(d, '2026-12-03').totals).toMatchObject({ adjustments: -50000, live: 290000, net: 290000 })
    d.settlement = settlement({ status: 'paid', net_cop: 290000, paid_at: '2026-12-03T20:00:00Z', payment_method: 'transferencia', payment_reference: 'BAN-1' })
    const v = settlementView(d, '2026-12-03')
    expect(v.totals.net).toBe(290000)
    expect(v.paid).toBe('3 dic 2026 · Transferencia · ref. BAN-1')
  })

  it('escribe el periodo como se lee', () => {
    expect(periodText('2026-11-08', '2026-11-08')).toBe('del 8 de noviembre de 2026')
    expect(periodText('2026-10-28', '2026-11-03')).toBe('del 28 de octubre al 3 de noviembre de 2026')
    expect(periodText('2025-12-28', '2026-01-03')).toBe('del 28 de diciembre de 2025 al 3 de enero de 2026')
  })

  it('arma un PDF; con muchas reservas sigue en más páginas', async () => {
    const one = await PDFDocument.load(await renderSettlementPdf(settlementView(data(), '2026-12-03')))
    expect(one.getTitle()).toContain('Liquidación Marine Parasail')
    const d = data()
    d.bookings = Array.from({ length: 30 }, (_, i) => booking(`b${String(i).padStart(7, '0')}-0000-4000-8000-000000000000`, { holder_name: `Cliente ${i + 1}` }))
    const many = await PDFDocument.load(await renderSettlementPdf(settlementView(d, '2026-12-03')))
    expect(many.getPageCount()).toBeGreaterThan(one.getPageCount())
  })
})

describe('GET /api/admin/settlements/:id/pdf', () => {
  let me: Record<string, unknown>
  let urls: string[]
  beforeEach(() => {
    me = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
    urls = []
    for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' })) vi.stubEnv(k, v)
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      const d = data()
      const reply = (rows: unknown) => new Response(JSON.stringify(rows), { status: 200, headers: { 'content-range': '0-0/1' } })
      if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
      if (url.includes('/rest/v1/provider_settlements')) return reply(url.includes(`id=eq.${SID}`) ? [d.settlement] : [])
      if (url.includes('/rest/v1/admin_bookings')) return reply(d.bookings)
      if (url.includes('/rest/v1/payments')) return reply(d.payments)
      return reply([])
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
  const get = (route: string) => {
    const url = new URL('https://parasailcartagena.com/api/admin')
    url.searchParams.set('route', route)
    return adminGet(new Request(url, { headers: { cookie: 'mc_at=user.jwt' } }))
  }

  it('el administrador lo descarga con el nombre del proveedor; lee los pagos de esas reservas', async () => {
    const res = await get(`settlements/${SID}/pdf`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toBe('inline; filename="Liquidacion-Marine-Parasail-Parasail-2026-11-01.pdf"')
    const pdf = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()))
    expect(pdf.getPageCount()).toBeGreaterThan(0)
    const pays = urls.find((u) => u.includes('/rest/v1/payments'))!
    expect(decodeURIComponent(pays)).toContain(`booking_id=in.(${B1},${B2},${B3})`)
    expect(decodeURIComponent(pays)).toContain('status=in.(approved,pending_verification)')
  })

  it('la ficha sigue igual y una liquidación que no existe da 404', async () => {
    expect((await get(`settlements/${SID}`)).status).toBe(200)
    expect((await get('settlements/b0000000-0000-4000-8000-000000000000/pdf')).status).toBe(404)
    expect((await get('settlements/otra/pdf')).status).toBe(404)
  })

  it('solo el administrador', async () => {
    for (const role of ['advisor', 'provider']) {
      me = { ...me, role }
      expect((await get(`settlements/${SID}/pdf`)).status, role).toBe(403)
    }
  })
})
