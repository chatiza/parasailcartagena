import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './lead.js'
import { claimLeadsToRemind, type LeadRow } from './_lib/store.js'
import { buildLeadMessages, EXPECTED_VARIABLES } from './_lib/whatsapp-notify.js'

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

type Call = { url: string; method: string; body?: Record<string, unknown>; prefer?: string }
let calls: Call[]
let existing: number

const ID = '22222222-2222-4222-8222-222222222222'
const good = {
  leadId: ID,
  experienceId: 'parasail',
  date: '2099-01-15',
  slotId: 'morning_0530',
  durationId: 'vuelo',
  adults: 2,
  children: 1,
  lang: 'es',
  holder: { fullName: 'Ana Pérez', email: 'ana@correo.com', phoneCountry: 'CO', phone: '3001234567', lodging: 'Hotel Sol' },
  consent: true,
}
const request = (body: unknown = good, headers: Record<string, string> = { origin: 'https://parasailcartagena.com' }) =>
  new Request('https://parasailcartagena.com/api/lead', { method: 'POST', headers: { 'x-real-ip': '203.0.113.9', ...headers }, body: JSON.stringify(body) })

beforeEach(() => {
  calls = []
  existing = 0
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', RATE_LIMIT_SALT: 'sal' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined, prefer: init.headers?.prefer })
    if (method === 'GET') return new Response(JSON.stringify(Array.from({ length: existing }, (_, i) => ({ id: i }))), { status: 200 })
    if (method === 'PATCH') return new Response(JSON.stringify([{ id: ID }]), { status: 200 })
    return new Response('', { status: 201 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/lead', () => {
  it('guarda lo que el cliente dejó, con precio recalculado por el servidor y sin estado (un reenvío no reabre el caso)', async () => {
    const res = await POST(request())
    expect(res.status).toBe(200)
    const up = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/booking_leads'))!
    expect(up.url).toContain('on_conflict=id')
    expect(up.prefer).toContain('merge-duplicates')
    expect(up.body).toMatchObject({ id: ID, total_cop: 420000, holder_name: 'Ana Pérez', activity_date: '2099-01-15' })
    expect(up.body).not.toHaveProperty('status')
    expect(up.body).not.toHaveProperty('reminded_at')
    expect(up.body!.summary).toMatch(/^Parasail · .* · 2 adultos \+ 1 niño$/)
    expect(up.body!.client_hash).toMatch(/^[0-9a-f]{32}$/)
  })
  it('el resumen para el equipo incluye los infantes', async () => {
    await POST(request({ ...good, infants: 2 }))
    const up = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/booking_leads'))!
    expect(up.body!.summary).toMatch(/2 adultos \+ 1 niño \+ 2 infantes$/)
    expect(up.body!.total_cop).toBe(420000) // los infantes no suman
  })
  it('exige consentimiento, id válido y origen de la propia web', async () => {
    expect((await POST(request({ ...good, consent: false }))).status).toBe(400)
    expect((await POST(request({ ...good, leadId: 'x' }))).status).toBe(400)
    expect((await POST(request(good, {}))).status).toBe(403)
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })
  it('limita las solicitudes nuevas por visitante', async () => {
    existing = 20
    expect((await POST(request())).status).toBe(429)
  })
})

describe('aviso de clientes que no pagaron', () => {
  const lead: LeadRow = {
    id: ID, created_at: '', updated_at: '', status: 'open', items: [], summary: 'Parasail · vie 30 oct · 2 adultos', activity_date: '2099-01-15', total_cop: 260000, lang: 'es',
    holder_name: 'Ana María Pérez', holder_email: 'a@b.co', holder_phone: '+57 3001234567', lodging: 'Hotel Sol',
  }
  it('escribe al cliente y avisa a cada asesor, con las variables que esperan las plantillas', () => {
    const msgs = buildLeadMessages(lead, ['+573101112233'])
    expect(msgs.map((m) => [m.kind, m.to])).toEqual([['leadCustomer', '+573001234567'], ['pendingAdvisor', '+573101112233']])
    expect(msgs[0]!.variables).toEqual(['Ana', 'Parasail · vie 30 oct · 2 adultos'])
    expect(msgs[1]!.variables).toEqual(['Ana María Pérez · +57 3001234567', 'Dejó sus datos y no pagó · Parasail · vie 30 oct · 2 adultos · Total $260.000 · Hotel: Hotel Sol · Correo: a@b.co', '573001234567'])
    for (const m of msgs) expect(m.variables).toHaveLength(EXPECTED_VARIABLES[m.kind].body + EXPECTED_VARIABLES[m.kind].buttons)
  })
  it('varias actividades: cada asesor solo con las que tiene encendidas, con su total', () => {
    // El parasail y un producto fuera de la matriz (columna «Otros productos»).
    const two: LeadRow = {
      ...lead,
      summary: 'Parasail · vie 27 nov · 2 adultos + Tour Islas · sáb 28 nov · 2 adultos',
      total_cop: 580000,
      items: [
        { experience_id: 'parasail', date: '2026-11-27', slot_id: 'sunset', duration_id: 'd', adults: 2, children: 0, total_cop: 200000 },
        { experience_id: 'tour-islas', date: '2026-11-28', slot_id: 'morning', duration_id: 'd', adults: 2, children: 0, total_cop: 380000 },
      ],
    }
    const msgs = buildLeadMessages(two, [{ phone: '+573101112233', products: null }, { phone: '+573104445566', products: ['parasail'] }, { phone: '+573207778899', products: ['otro'] }])
    expect(msgs.map((m) => m.to)).toEqual(['+573001234567', '+573101112233', '+573104445566', '+573207778899'])
    expect(msgs[0]!.variables[1]).toBe(two.summary) // el cliente, todo
    expect(msgs[1]!.variables[1]).toContain('Parasail · vie 27 nov · 2 adultos + Tour Islas · sáb 28 nov · 2 adultos · Total $580.000')
    expect(msgs[2]!.variables[1]).toBe('Dejó sus datos y no pagó · Parasail · vie 27 nov · 2 adultos · Total $200.000 · Hotel: Hotel Sol · Correo: a@b.co')
    expect(msgs[3]!.variables[1]).toContain('Total $380.000')
    expect(msgs[3]!.variables[1]).not.toContain('Parasail')
    // Quien no tiene encendida ninguna de las actividades de la solicitud no recibe el aviso.
    const solo: LeadRow = { ...two, items: [two.items![0]!], total_cop: 200000 }
    expect(buildLeadMessages(solo, [{ phone: '+573207778899', products: ['otro'] }]).map((m) => m.to)).toEqual(['+573001234567'])
  })
  it('reclama solo a quien sigue abierto, sin aviso previo y con la actividad por venir', async () => {
    const rows = await claimLeadsToRemind(20 * 60_000, 12 * 3600_000, '2026-11-08', Date.parse('2026-11-08T15:00:00Z'))
    expect(rows).toHaveLength(1)
    const c = calls.at(-1)!
    expect(c.method).toBe('PATCH')
    expect(c.url).toContain('status=eq.open')
    expect(c.url).toContain('reminded_at=is.null')
    expect(c.url).toContain('activity_date=gte.2026-11-08')
    expect(c.url).toContain('updated_at=lte.2026-11-08T14%3A40')
  })
})
