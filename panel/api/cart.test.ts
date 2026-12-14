import { createHmac, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as checkout } from './checkout.js'
import { POST as webhook } from './bold-webhook.js'
import type { BookingRow } from './_lib/store.js'

// La web aún no tiene tarifas ni horarios del parasail (datos pendientes): se prueba la lógica del servidor con un catálogo de prueba
// (el vuelo al atardecer con tarifa propia, para que las dos actividades del carrito tengan precios distintos).
vi.mock('../src/config/experiences.js', () => {
  const experiences = [
    {
      id: 'parasail', photo: '/photos/parasail.jpg', artPosition: 'center', photoPosition: 'center 40%',
      durations: [{ id: 'vuelo', minutes: 60, rates: { adult: 140000, child: 140000, group: null }, slotRates: { sunset: { adult: 200000, child: 200000 } } }],
      slots: [
        { id: 'morning_0530', startTime: '05:30', closesHoursBefore: 9.5 },
        { id: 'sunset', startTime: '17:00', closesHoursBefore: 3 },
      ],
      maxPassengers: null, childMaxAge: null, extras: [],
    },
  ]
  return { experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

// Una «base» en memoria: lo justo de PostgREST para probar una compra con varias actividades y un solo pago.
let rows: BookingRow[]
let boldBodies: { amount: { total_amount: number }; reference: string }[]
let ledger: Record<string, unknown>[]

const manana = { experienceId: 'parasail', date: '2099-01-15', slotId: 'morning_0530', durationId: 'vuelo', adults: 1, children: 0 } // 140.000 → anticipo 28.000
const atardecer = { experienceId: 'parasail', date: '2099-01-16', slotId: 'sunset', durationId: 'vuelo', adults: 1, children: 0 } // 200.000 → anticipo 40.000
const holder = { fullName: 'Ana Pérez', email: 'ana@correo.com', phoneCountry: 'CO', phone: '3001234567', lodging: 'Hotel Sol' }
const checkoutRequest = (body: unknown) =>
  new Request('https://parasailcartagena.com/api/checkout', { method: 'POST', headers: { origin: 'https://parasailcartagena.com', 'x-real-ip': '203.0.113.9' }, body: JSON.stringify(body) })

const matches = (r: BookingRow, query: string): boolean =>
  query
    .split('&')
    .filter((c) => /^(id|group_id|status)=/.test(c))
    .every((c) => {
      const [k, v] = [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]
      const val = (r as unknown as Record<string, unknown>)[k]
      if (v.startsWith('eq.')) return val === v.slice(3)
      if (v.startsWith('neq.')) return val !== v.slice(4)
      if (v.startsWith('in.(')) return v.slice(4, -1).split(',').includes(String(val))
      return true
    })

beforeEach(() => {
  rows = []
  boldBodies = []
  ledger = []
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com',
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    BOLD_API_KEY: 'bold',
    WEB_CHECKOUT: 'on',
    BOLD_SECRET_KEY: 'secreto',
    RATE_LIMIT_SALT: 'sal',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    const query = url.split('/rest/v1/bookings?')[1] ?? ''
    if (url.includes('/rest/v1/bookings') && method === 'POST') {
      const row = { id: randomUUID(), created_at: new Date().toISOString(), paid_at: null, bold_link_id: null, ...JSON.parse(init.body!) } as BookingRow
      rows.push(row)
      return new Response(JSON.stringify([row]), { status: 201 })
    }
    if (url.includes('/rest/v1/bookings') && method === 'GET') {
      // El conteo de límites filtra por huella, correo o celular: aquí no hay nada previo.
      if (/client_hash|holder_email|holder_phone/.test(query)) return new Response('[]', { status: 200 })
      return new Response(JSON.stringify(rows.filter((r) => matches(r, query))), { status: 200 })
    }
    if (url.includes('/rest/v1/bookings') && method === 'PATCH') {
      const hit = rows.filter((r) => matches(r, query))
      for (const r of hit) Object.assign(r, JSON.parse(init.body!))
      return new Response(JSON.stringify(hit), { status: 200 })
    }
    if (url.includes('/rest/v1/payments')) {
      ledger.push(JSON.parse(init.body ?? '{}'))
      return new Response('', { status: 201 })
    }
    if (url.includes('integrations.api.bold.co')) {
      boldBodies.push(JSON.parse(init.body!))
      return new Response(JSON.stringify({ payload: { payment_link: 'LNK_X', url: 'https://checkout.bold.co/LNK_X' }, errors: [] }), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('infantes (0-4 años)', () => {
  it('se registran en la reserva pero no cambian el precio ni el anticipo', async () => {
    const res = await checkout(checkoutRequest({ ...manana, infants: 2, lang: 'es', holder, consent: true }))
    expect(res.status).toBe(200)
    expect(rows[0]!.infants).toBe(2)
    expect(rows[0]!.total_cop).toBe(140000)
    expect(rows[0]!.amount_due_cop).toBe(28000)
    expect(boldBodies[0]!.amount.total_amount).toBe(28000)
  })
  it('sin infantes (o una web anterior que no los envía) la reserva no lleva la columna nueva', async () => {
    await checkout(checkoutRequest({ ...manana, lang: 'es', holder, consent: true }))
    expect(rows[0]).not.toHaveProperty('infants')
  })
  it('rechaza cantidades inválidas', async () => {
    for (const infants of [-1, 11, 1.5, '2']) {
      expect((await checkout(checkoutRequest({ ...manana, infants, lang: 'es', holder, consent: true }))).status).toBe(400)
    }
    expect(rows).toHaveLength(0)
  })
  it('también viajan dentro de cada actividad del carrito', async () => {
    await checkout(checkoutRequest({ items: [{ ...manana, infants: 1 }, atardecer], lang: 'es', holder, consent: true }))
    expect(rows.map((r) => r.infants)).toEqual([1, undefined])
  })
})

describe('compra con varias actividades', () => {
  it('crea una reserva por actividad con el mismo grupo y UN solo link por la suma de los anticipos', async () => {
    const res = await checkout(checkoutRequest({ items: [manana, atardecer], lang: 'es', holder, consent: true }))
    expect(res.status).toBe(200)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => [r.experience_id, r.total_cop, r.amount_due_cop])).toEqual([['parasail', 140000, 28000], ['parasail', 200000, 40000]])
    expect(new Set(rows.map((r) => r.group_id)).size).toBe(1)
    expect(rows[0]!.group_id).toBeTruthy()
    // Bold cobra la suma (68.000) con la primera reserva como referencia, y solo ella guarda el link.
    expect(boldBodies).toHaveLength(1)
    expect(boldBodies[0]!.amount.total_amount).toBe(68000)
    expect(boldBodies[0]!.reference).toBe(rows[0]!.id)
    expect(rows[0]!.bold_link_id).toBe('LNK_X')
    expect(rows[1]!.bold_link_id).toBeNull()
    expect((await res.json()).bookingId).toBe(rows[0]!.id)
  })
  it('una sola actividad sigue igual que siempre: sin grupo', async () => {
    const res = await checkout(checkoutRequest({ ...manana, lang: 'es', holder, consent: true }))
    expect(res.status).toBe(200)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.group_id).toBeUndefined()
    expect(boldBodies[0]!.amount.total_amount).toBe(28000)
  })
  it('rechaza repetir la misma actividad, fecha y horario, y más de 3 actividades', async () => {
    expect((await checkout(checkoutRequest({ items: [manana, manana], lang: 'es', holder, consent: true }))).status).toBe(400)
    expect((await checkout(checkoutRequest({ items: [manana, atardecer, { ...manana, date: '2099-01-17' }, { ...atardecer, date: '2099-01-18' }], lang: 'es', holder, consent: true }))).status).toBe(400)
    expect(rows).toHaveLength(0)
  })

  const approved = (reference: string, amount: number) => {
    const body = JSON.stringify({ id: `evt-${amount}`, type: 'SALE_APPROVED', subject: 'PAY1', data: { payment_id: 'PAY1', amount: { currency: 'COP', total: amount }, metadata: { reference } } })
    const signature = createHmac('sha256', 'secreto').update(Buffer.from(body).toString('base64')).digest('hex')
    return new Request('https://x/api/bold-webhook', { method: 'POST', headers: { 'x-bold-signature': signature }, body })
  }

  it('el pago aprobado por la suma deja pagadas TODAS las actividades de la compra', async () => {
    await checkout(checkoutRequest({ items: [manana, atardecer], lang: 'es', holder, consent: true }))
    const res = await webhook(approved(rows[0]!.id, 68000))
    expect(res.status).toBe(200)
    expect(rows.map((r) => r.status)).toEqual(['paid', 'paid'])
    expect(rows.every((r) => r.bold_payment_id === 'PAY1')).toBe(true)
  })
  it('un monto que no es la suma NO confirma ninguna y queda para revisión', async () => {
    await checkout(checkoutRequest({ items: [manana, atardecer], lang: 'es', holder, consent: true }))
    await webhook(approved(rows[0]!.id, 28000)) // solo el anticipo de la primera
    expect(rows.map((r) => r.status)).toEqual(['pending_payment', 'pending_payment'])
    expect(ledger.some((l) => l.verification_result === 'monto_distinto' && String(l.error).includes('68000'))).toBe(true)
  })
  it('repetir el aviso no vuelve a tocar nada, y completa una actividad que hubiera quedado sin pagar', async () => {
    await checkout(checkoutRequest({ items: [manana, atardecer], lang: 'es', holder, consent: true }))
    await webhook(approved(rows[0]!.id, 68000))
    rows[1]!.status = 'pending_payment' // un aviso anterior se cayó a la mitad
    await webhook(approved(rows[0]!.id, 68000))
    expect(rows.map((r) => r.status)).toEqual(['paid', 'paid'])
  })
})
