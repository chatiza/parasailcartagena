import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as leadPost, sameCustomerLeadId } from './lead.js'
import { onePerPhone } from './_lib/pending.js'
import { saleDuplicates } from './_lib/admin/duplicates.js'
import { validateItems } from './_lib/validate.js'
import type { Session } from './_lib/admin/session.js'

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

// Dos fuentes que quedaban: «Sin pagar» repetido (el cliente recarga y vuelve a llenar) y la venta manual registrada encima de una que ya existe.

const NOW = Date.parse('2099-01-10T15:00:00Z')
const MINE = '22222222-2222-4222-8222-222222222222'
const OLD = '33333333-3333-4333-8333-333333333333'
const lead = { experienceId: 'parasail', date: '2099-01-15', slotId: 'morning_0530', durationId: 'vuelo', adults: 2, children: 0 }
const items = () => validateItems(lead, NOW)

type Call = { url: string; method: string; body?: Record<string, unknown> }
let calls: Call[]
let db: unknown[] | 'down'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  calls = []
  db = []
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', RATE_LIMIT_SALT: 'sal' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url: decodeURIComponent(url), method, body: init.body ? JSON.parse(init.body) : undefined })
    if (method !== 'GET') return new Response('', { status: 201 })
    if (db === 'down') return new Response('caída', { status: 500 })
    // Los contadores de abuso (select=id) ven la base vacía; la búsqueda del cliente ve `db`.
    return new Response(JSON.stringify(url.includes('select=id&') ? [] : db), { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('«Sin pagar»: el mismo cliente queda una sola vez', () => {
  const row = (over: Record<string, unknown> = {}) => ({ id: OLD, status: 'open', items: [{ experience_id: 'parasail', date: '2099-01-15' }], ...over })

  it('recargó y volvió a llenar la misma actividad ese día: se actualiza su registro anterior, no se crea otro', async () => {
    db = [row()]
    expect(await sameCustomerLeadId(MINE, '+57 3001234567', items(), NOW)).toBe(OLD)
    const lookup = calls.find((c) => c.url.includes('booking_leads?select=id,status,items'))!
    expect(lookup.url).toContain('holder_phone=eq.+57 3001234567')
    expect(lookup.url).toContain(`created_at=gte.${new Date(NOW - 12 * 3600_000).toISOString()}`)
  })
  it('POST /api/lead guarda con el id del registro que ya existía (cambió de 1 a 2 adultos: se actualiza, sin tocar estado ni aviso)', async () => {
    db = [row()]
    const res = await leadPost(
      new Request('https://parasailcartagena.com/api/lead', {
        method: 'POST',
        headers: { origin: 'https://parasailcartagena.com', 'x-real-ip': '203.0.113.9' },
        body: JSON.stringify({ leadId: MINE, ...lead, lang: 'es', consent: true, holder: { fullName: 'María del Mar Gómez', email: 'maria@correo.com', phoneCountry: 'CO', phone: '3001234567', lodging: 'Hotel Sol' } }),
      }),
    )
    expect(res.status).toBe(200)
    const up = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/booking_leads'))!
    expect(up.body).toMatchObject({ id: OLD, summary: expect.stringContaining('2 adultos') })
    expect(up.body).not.toHaveProperty('status')
    expect(up.body).not.toHaveProperty('reminded_at')
  })
  it('ya contactado por un asesor: también se reusa (sigue «contactado», no vuelve a recibir recordatorio)', async () => {
    db = [row({ status: 'contacted' })]
    expect(await sameCustomerLeadId(MINE, '+57 3001234567', items(), NOW)).toBe(OLD)
  })
  it('la misma visita reenviando su solicitud se actualiza a sí misma', async () => {
    db = [row(), row({ id: MINE })]
    expect(await sameCustomerLeadId(MINE, '+57 3001234567', items(), NOW)).toBe(MINE)
  })
  it('otra actividad u otro día, descartado o que ya pulsó pagar: registro nuevo (es otra intención)', async () => {
    for (const other of [
      // Otra actividad: cualquier producto distinto del parasail (p. ej. un plan «Otro»).
      row({ items: [{ experience_id: 'tour-islas', date: '2099-01-15' }] }),
      row({ items: [{ experience_id: 'parasail', date: '2099-01-16' }] }),
      row({ status: 'discarded' }),
      row({ status: 'checkout' }),
    ]) {
      db = [other]
      expect(await sameCustomerLeadId(MINE, '+57 3001234567', items(), NOW)).toBe(MINE)
    }
  })
  it('si la base no responde, se guarda con el id de la web (nunca se pierde el cliente)', async () => {
    db = 'down'
    expect(await sameCustomerLeadId(MINE, '+57 3001234567', items(), NOW)).toBe(MINE)
  })
  it('recordatorios: uno solo por celular, el más reciente, aunque el cliente esté repetido', () => {
    const a = { id: 'a', holder_phone: '+57 3001234567', updated_at: '2099-01-10T14:00:00Z' }
    const b = { id: 'b', holder_phone: '+573001234567', updated_at: '2099-01-10T14:30:00Z' }
    const c = { id: 'c', holder_phone: '+57 3109998877', updated_at: '2099-01-10T13:00:00Z' }
    expect(onePerPhone([a, b, c]).map((r) => r.id)).toEqual(['b', 'c'])
  })
})

describe('Nueva venta: aviso si el celular ya tiene esa actividad ese día', () => {
  const session = (role: string): Session => ({ token: 't', me: { id: 'u', role, full_name: 'Asesor', provider_id: null, provider_name: null } as Session['me'], setCookies: [] })
  const ask = (role = 'advisor', q = 'phone=3001234567&experience=parasail&date=2099-01-15') => saleDuplicates(session(role), new URLSearchParams(q), NOW)
  const booking = (over: Record<string, unknown> = {}) => ({
    id: 'abcdef12-0000-4000-8000-000000000000',
    holder_phone: '+57 3001234567',
    status: 'paid',
    booking_status: 'confirmed',
    sale_channel: null,
    adults: 2,
    children: 1,
    start_time: null,
    created_at: new Date(NOW - 5 * 3600_000).toISOString(),
    ...over,
  })

  it('pagada en la web con el celular escrito distinto: la encuentra y devuelve solo lo mínimo (sin nombre, correo ni dinero)', async () => {
    db = [booking(), booking({ id: 'ffffffff-0000-4000-8000-000000000000', holder_phone: '+57 3109998877' })]
    const res = await ask()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ rows: [{ ref: 'ABCDEF12', channel: 'web', paid: true, pax: 3, time: null }] })
    const q = calls.find((c) => c.url.includes('/rest/v1/bookings'))!
    expect(q.url).toContain('experience_id=eq.parasail')
    expect(q.url).toContain('date=eq.2099-01-15')
    expect(q.url).toContain('booking_status=neq.cancelled')
    expect(q.url).toContain('status=in.(paid,pending_payment)')
    expect(q.url).not.toContain('holder_name')
    expect(q.url).not.toContain('holder_email')
  })
  it('venta manual de otro asesor: también avisa, con su canal y hora', async () => {
    db = [booking({ sale_channel: 'whatsapp', start_time: '17:00', holder_phone: '3001234567' })]
    expect(await (await ask()).json()).toEqual({ rows: [{ ref: 'ABCDEF12', channel: 'whatsapp', paid: true, pax: 3, time: '17:00' }] })
  })
  it('compra web sin pagar: avisa solo mientras el cliente puede estar pagando (link abierto); un intento viejo no cuenta', async () => {
    db = [booking({ status: 'pending_payment', created_at: new Date(NOW - 10 * 60_000).toISOString() })]
    expect(await (await ask()).json()).toMatchObject({ rows: [{ paid: false }] })
    db = [booking({ status: 'pending_payment', created_at: new Date(NOW - 2 * 3600_000).toISOString() })]
    expect(await (await ask()).json()).toEqual({ rows: [] })
  })
  it('solo administrador y asesores; datos inválidos se rechazan sin consultar la base', async () => {
    await expect(ask('provider')).rejects.toMatchObject({ status: 403 })
    await expect(ask('advisor', 'phone=12&experience=parasail&date=2099-01-15')).rejects.toMatchObject({ status: 400 })
    await expect(ask('advisor', 'phone=3001234567&experience=otro&date=2099-01-15')).rejects.toMatchObject({ status: 400 })
    await expect(ask('advisor', 'phone=3001234567&experience=parasail&date=mañana')).rejects.toMatchObject({ status: 400 })
    expect(calls).toHaveLength(0)
  })
})
