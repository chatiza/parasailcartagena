import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './checkout.js'

// La web aún no tiene tarifas ni horarios del parasail (datos pendientes): se prueba la lógica del servidor con un catálogo de prueba.
vi.mock('../src/config/experiences.js', () => {
  const experiences = [
    {
      id: 'parasail', photo: '/photos/parasail.jpg', artPosition: 'center', photoPosition: 'center 40%',
      durations: [{ id: 'vuelo', minutes: 60, rates: { adult: 140000, child: 140000, group: null } }],
      slots: [{ id: 'morning_0530', startTime: '05:30', closesHoursBefore: 9.5 }],
      maxPassengers: null, childMaxAge: null, extras: [],
    },
  ]
  return { experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

type Call = { url: string; method: string; body?: Record<string, unknown> }
let calls: Call[]
let insertFails: number

const good = {
  experienceId: 'parasail',
  date: '2099-01-15',
  slotId: 'morning_0530',
  durationId: 'vuelo',
  adults: 1,
  children: 0,
  lang: 'es',
  holder: { fullName: 'Ana Pérez', email: 'ana@correo.com', phoneCountry: 'CO', phone: '3001234567', lodging: 'Hotel Sol' },
  consent: true,
}
const request = (body: unknown = good, headers: Record<string, string> = { origin: 'https://parasailcartagena.com' }) =>
  new Request('https://parasailcartagena.com/api/checkout', { method: 'POST', headers: { 'x-real-ip': '203.0.113.9', ...headers }, body: JSON.stringify(body) })

beforeEach(() => {
  calls = []
  insertFails = 0
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com',
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    BOLD_API_KEY: 'bold',
    WEB_CHECKOUT: 'on',
    RATE_LIMIT_SALT: 'sal',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.includes('/rest/v1/bookings') && method === 'GET') return new Response('[]', { status: 200 })
    if (url.includes('/rest/v1/bookings') && method === 'POST') {
      if (insertFails-- > 0) return new Response('{"message":"column client_hash does not exist"}', { status: 400 })
      return new Response(JSON.stringify([{ id: '11111111-1111-1111-1111-111111111111' }]), { status: 201 })
    }
    if (url.includes('/rest/v1/bookings') && method === 'PATCH') return new Response(JSON.stringify([{ id: '11111111-1111-1111-1111-111111111111' }]), { status: 200 })
    if (url.includes('integrations.api.bold.co')) return new Response(JSON.stringify({ payload: { payment_link: 'LNK_X', url: 'https://checkout.bold.co/LNK_X' }, errors: [] }), { status: 200 })
    return new Response('{}', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/checkout', () => {
  it('sin WEB_CHECKOUT=on está apagado: 404 y no crea reserva ni link de Bold', async () => {
    for (const off of [undefined, '', 'off', 'true']) {
      vi.stubEnv('WEB_CHECKOUT', off as string)
      calls = []
      const res = await POST(request())
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'web_checkout_disabled' })
      expect(calls).toEqual([])
    }
  })

  it('crea la reserva con huella anónima y un link de Bold SIN enviar el correo del cliente a Bold', async () => {
    const res = await POST(request())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bookingId: '11111111-1111-1111-1111-111111111111', paymentUrl: 'https://checkout.bold.co/LNK_X' })
    const insert = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/bookings'))!
    expect(insert.body!.client_hash).toMatch(/^[0-9a-f]{32}$/)
    // La IP en claro solo se guarda dentro de `attribution`, para la API de Conversiones de Meta; nunca en client_hash.
    expect(insert.body!.client_hash).not.toContain('203.0.113.9')
    expect(insert.body!.attribution).toMatchObject({ ip: '203.0.113.9' })
    const bold = calls.find((c) => c.url.includes('integrations.api.bold.co'))!
    expect(bold.body).not.toHaveProperty('payer_email')
    expect((bold.body!.amount as { total_amount: number }).total_amount).toBe(28000) // 20 % de 140.000
  })
  it('rechaza solicitudes que no vienen de la web, sin tocar la base de datos ni a Bold', async () => {
    const res = await POST(request(good, {}))
    expect(res.status).toBe(403)
    expect(calls).toHaveLength(0)
  })
  it('responde 429 si el visitante ya llegó al límite', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ id: i }))), { status: 200 }))
    const res = await POST(request())
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'rate_limited' })
  })
  it('si falta la columna attribution, crea la reserva igual sin ella (conserva client_hash)', async () => {
    insertFails = 1
    const res = await POST(request({ ...good, attribution: { utm_source: 'facebook', utm_campaign: 'verano' } }))
    expect(res.status).toBe(200)
    const inserts = calls.filter((c) => c.method === 'POST' && c.url.includes('/rest/v1/bookings'))
    expect(inserts).toHaveLength(2)
    expect(inserts[0]!.body).toMatchObject({ attribution: { utm_source: 'facebook', utm_campaign: 'verano', ip: '203.0.113.9' } })
    expect(inserts[1]!.body).not.toHaveProperty('attribution')
    expect(inserts[1]!.body).toHaveProperty('client_hash')
  })
  it('si tampoco existe client_hash, crea la reserva igual sin ninguna de las dos', async () => {
    insertFails = 2
    const res = await POST(request())
    expect(res.status).toBe(200)
    const inserts = calls.filter((c) => c.method === 'POST' && c.url.includes('/rest/v1/bookings'))
    expect(inserts).toHaveLength(3)
    expect(inserts[2]!.body).not.toHaveProperty('client_hash')
    expect(inserts[2]!.body).not.toHaveProperty('attribution')
  })
  it('rechaza cuerpos enormes', async () => {
    const res = await POST(request({ ...good, junk: 'x'.repeat(9000) }))
    expect(res.status).toBe(413)
  })
})
