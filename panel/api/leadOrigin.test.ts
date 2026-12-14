import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './admin.js'
import { buildAttributePatch, lostAfterPatch, resetLeadOriginCache, valuesOf } from './_lib/admin/leadOrigin.js'
import type { SuperchatContact } from './_lib/superchat.js'

/*
 * Anuncios → Ventas: el «Origen del Lead» (atributo de Superchat de selección múltiple; su id viene de SUPERCHAT_ATTR_LEAD_ORIGIN) se lee y se cambia desde el panel.
 * Superchat deja SOLO los campos que se le mandan al actualizar un contacto: se reenvía todo lo demás tal cual, se comprueba y, si algo se pierde,
 * se intenta devolver y se frena la función.
 */

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let me: Record<string, unknown>
let booking: { holder_phone: string | null }[]
let contact: Record<string, unknown>
let patchReply: (body: Record<string, unknown>, n: number) => Response | Record<string, unknown>
let state: { key: string; value: string }[]
let leadRows: unknown[]

const USER_TOKEN = 'user.jwt.token'
const BOOKING = 'a0000000-0000-4000-8000-000000000001'
const ORIGIN = 'ca_ORIGEN_DEL_LEAD'
const SC = 'https://api.superchat.com/v1.0'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Jaider Admin', provider_id: null, provider_name: null }
const ANA = {
  id: 'ct_ana',
  first_name: 'Ana',
  last_name: 'Ruiz',
  gender: null,
  handles: [{ id: 'ch_1', type: 'phone', value: '+573001112233' }, { id: 'ch_2', type: 'whats_app_username', value: 'ana' }],
  custom_attributes: [
    { id: ORIGIN, name: 'Origen del Lead', type: 'multi_select', value: ['Web'] },
    { id: 'ca_wayira', name: 'Interés Wayira', type: 'single_select', value: 'Sí' },
    { id: 'ca_vacio', name: 'Vacío', type: 'text', value: null },
  ],
}
const DEF = { id: ORIGIN, name: 'Origen del Lead', type: 'multi_select', resource: 'contact', option_values: [{ id: 'co_web', value: 'Web' }, { id: 'co_112', value: 'AD112' }, { id: 'co_212', value: 'AD212' }, { id: 'co_org', value: 'Orgánico' }] }

const get = (route: string, cookie = `mc_at=${USER_TOKEN}`) =>
  GET(new Request(`https://parasailcartagena.com/api/admin?route=${encodeURIComponent(route)}`, { method: 'GET', headers: { cookie } }))
const post = (route: string, body: unknown) =>
  POST(new Request(`https://parasailcartagena.com/api/admin?route=${encodeURIComponent(route)}`, {
    method: 'POST',
    headers: { cookie: `mc_at=${USER_TOKEN}`, origin: 'https://parasailcartagena.com', 'x-requested-with': 'parasail-admin', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
const patches = () => calls.filter((c) => c.method === 'PATCH' && c.url.startsWith(`${SC}/contacts/`))
const reply = (v: unknown) => (v instanceof Response ? v : new Response(JSON.stringify(v), { status: 200 }))

beforeEach(() => {
  calls = []
  me = adminMe
  booking = [{ holder_phone: '+57 300 111 2233' }]
  contact = structuredClone(ANA)
  state = []
  leadRows = [{ contact_id: 'ct_ana' }]
  // Por defecto Superchat guarda lo que se le manda (y deja los teléfonos como estaban).
  patchReply = (body) => {
    contact = { ...contact, first_name: body.first_name, last_name: body.last_name, gender: body.gender, custom_attributes: body.custom_attributes }
    return contact
  }
  resetLeadOriginCache()
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc-key', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SUPERCHAT_ATTR_LEAD_ORIGIN: ORIGIN })) vi.stubEnv(k, v)
  let n = 0
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ url, method, headers: init.headers ?? {}, body })
    if (url.endsWith('/rest/v1/rpc/app_me')) return reply(me)
    if (url.includes('/rest/v1/bookings?')) return reply(booking)
    if (url.includes('/rest/v1/superchat_sync_state')) {
      if (method === 'POST') state.push({ key: body.key, value: body.value })
      return reply(method === 'GET' ? state.filter((s) => url.includes(`key=eq.${s.key}`)) : [])
    }
    if (url.includes('/rest/v1/superchat_leads?select=')) return reply([])
    if (url.includes('/rest/v1/superchat_leads?contact_id=eq.')) return reply(leadRows)
    if (url.includes('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    if (url.startsWith(`${SC}/custom-attributes`)) return reply({ results: [{ id: 'ca_otro', name: 'Otro', type: 'text', resource: 'contact' }, DEF], pagination: { next_cursor: null } })
    if (url.startsWith(`${SC}/contacts/search`)) return reply({ results: [{ id: 'ct_ana' }] })
    if (url === `${SC}/contacts/ct_ana` && method === 'GET') return reply(structuredClone(contact))
    if (url === `${SC}/contacts/ct_ana` && method === 'PATCH') return reply(patchReply(body, ++n))
    return new Response('{}', { status: 404 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('el cuerpo que se le manda a Superchat', () => {
  it('reenvía nombre, género y TODOS los otros campos tal cual, cambia solo el origen y no toca teléfonos ni usuario de WhatsApp', () => {
    const plan = buildAttributePatch(ANA as SuperchatContact, ORIGIN, ['AD212'])
    expect(plan).toEqual({
      body: { first_name: 'Ana', last_name: 'Ruiz', gender: null, custom_attributes: [{ id: 'ca_wayira', value: 'Sí' }, { id: ORIGIN, value: ['AD212'] }] },
      kept: [{ id: 'ca_wayira', value: 'Sí' }],
    })
    expect('body' in plan && 'handles' in plan.body).toBe(false)
  })
  it('un contacto que no se puede reenviar tal cual se salta', () => {
    const noGender: Partial<typeof ANA> = { ...ANA }
    delete noGender.gender
    expect(buildAttributePatch(noGender as SuperchatContact, ORIGIN, ['Web'])).toEqual({ unsafe: 'sin_genero' })
    expect(buildAttributePatch({ ...ANA, custom_attributes: [{ value: 'x' }] } as SuperchatContact, ORIGIN, ['Web'])).toEqual({ unsafe: 'campo_sin_id' })
  })
  it('detecta si Superchat borró un teléfono o un campo', () => {
    const kept = [{ id: 'ca_wayira', value: 'Sí' }]
    expect(lostAfterPatch(ANA as SuperchatContact, ANA as SuperchatContact, kept)).toBeNull()
    expect(lostAfterPatch(ANA as SuperchatContact, { ...ANA, handles: [ANA.handles[0]!] } as SuperchatContact, kept)).toBe('handles')
    expect(lostAfterPatch(ANA as SuperchatContact, { ...ANA, custom_attributes: [] } as SuperchatContact, kept)).toBe('fields')
  })
  it('lee la selección múltiple como lista de textos', () => {
    expect(valuesOf(ANA as SuperchatContact, ORIGIN)).toEqual(['Web'])
    expect(valuesOf({ id: 'x', custom_attributes: [{ id: ORIGIN, value: [{ id: 'co_1', value: 'AD112' }, 'Web', ''] }] }, ORIGIN)).toEqual(['AD112', 'Web'])
    expect(valuesOf({ id: 'x' }, ORIGIN)).toEqual([])
  })
})

describe('GET /api/admin/ads-sale-lead/<venta>', () => {
  it('trae las opciones del atributo y lo que tiene marcado el cliente (por el celular de la venta, con la sesión de quien mira)', async () => {
    const res = await get(`ads-sale-lead/${BOOKING}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ attribute: { id: ORIGIN, name: 'Origen del Lead' }, options: ['Web', 'AD112', 'AD212', 'Orgánico'], contact: true, selected: ['Web'], paused: null })
    const read = calls.find((c) => c.url.includes('/rest/v1/bookings?'))!
    expect(read.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(calls.find((c) => c.url.startsWith(`${SC}/contacts/search`))!.body).toEqual({ query: { value: [{ field: 'phone', operator: '=', value: '+573001112233' }] } })
    expect(patches()).toEqual([])
  })
  it('sin celular o fuera de Superchat: contact false', async () => {
    booking = [{ holder_phone: null }]
    expect(await (await get(`ads-sale-lead/${BOOKING}`)).json()).toMatchObject({ contact: false, selected: [] })
  })
  it('solo el administrador; una venta inválida o inexistente no llega a Superchat', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await get(`ads-sale-lead/${BOOKING}`)).status, role).toBe(403)
    }
    me = adminMe
    expect((await get('ads-sale-lead/no-es-uuid')).status).toBe(400)
    booking = []
    expect((await get(`ads-sale-lead/${BOOKING}`)).status).toBe(404)
    expect(calls.filter((c) => c.url.startsWith(`${SC}/contacts`))).toEqual([])
  })
})

describe('POST /api/admin/ads-sale-lead/<venta>', () => {
  it('cambia el origen en Superchat (reenviando lo demás), comprueba, y el panel lo toma de inmediato', async () => {
    const res = await post(`ads-sale-lead/${BOOKING}`, { values: ['AD212', 'Orgánico'] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, selected: ['AD212', 'Orgánico'], origin: 'PC-AD212', ad_code: 'PC-AD212', label: 'AD212, Orgánico', linked: true })
    expect(patches()).toHaveLength(1)
    expect(patches()[0]!.body).toEqual({ first_name: 'Ana', last_name: 'Ruiz', gender: null, custom_attributes: [{ id: 'ca_wayira', value: 'Sí' }, { id: ORIGIN, value: ['AD212', 'Orgánico'] }] })
    // La fila del cliente en el panel (con la llave del servidor): toma el origen nuevo aunque sea una corrección.
    const lead = calls.find((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/superchat_leads?contact_id=eq.ct_ana'))!
    expect(lead.body).toMatchObject({ origin: 'PC-AD212', ad_code: 'PC-AD212', origin_label: 'AD212, Orgánico' })
    expect(lead.headers.authorization).toBe('Bearer service')
    // Queda en la bitácora con quién lo cambió.
    const log = calls.find((c) => c.url.includes('/rest/v1/integration_log'))!
    expect(log.body).toMatchObject({ source: 'superchat', level: 'info', booking_id: BOOKING })
    expect(JSON.stringify(log.body)).toContain('Jaider Admin')
  })
  it('de un anuncio a «Web»: el panel baja el código (es una corrección a mano)', async () => {
    contact = { ...contact, custom_attributes: [{ id: ORIGIN, value: ['AD112'] }] }
    expect(await (await post(`ads-sale-lead/${BOOKING}`, { values: ['Web'] })).json()).toMatchObject({ origin: 'Web', ad_code: null })
    expect(calls.find((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/superchat_leads?contact_id=eq.ct_ana'))!.body).toMatchObject({ origin: 'Web', ad_code: null, origin_label: 'Web' })
  })
  it('si Superchat no toma los textos, lo intenta con los ids de las opciones', async () => {
    patchReply = (body, n) => {
      if (n === 1) return new Response('{"message":"invalid"}', { status: 400 })
      const ids = (body.custom_attributes as { id: string; value: string[] }[]).find((a) => a.id === ORIGIN)!.value
      contact = { ...contact, custom_attributes: [{ id: 'ca_wayira', value: 'Sí' }, { id: ORIGIN, value: ids.map((id) => DEF.option_values.find((o) => o.id === id)!.value) }] }
      return contact
    }
    expect((await post(`ads-sale-lead/${BOOKING}`, { values: ['AD112'] })).status).toBe(200)
    expect(patches().map((p) => (p.body as { custom_attributes: { id: string; value: unknown }[] }).custom_attributes.at(-1))).toEqual([{ id: ORIGIN, value: ['AD112'] }, { id: ORIGIN, value: ['co_112'] }])
  })
  it('si Superchat borra otros datos: intenta devolverlos, FRENA la función y lo dice; el siguiente intento ni llega a Superchat', async () => {
    patchReply = (body, n) => {
      if (n === 1) contact = { ...contact, handles: [ANA.handles[0]], custom_attributes: [{ id: ORIGIN, value: (body.custom_attributes as { id: string; value: unknown }[]).at(-1)!.value }] }
      return contact
    }
    const res = await post(`ads-sale-lead/${BOOKING}`, { values: ['AD212'] })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'lead_origin_lost_data' })
    // Restauración: todos los campos de antes (con su origen) y sus teléfonos/correos.
    expect(patches()[1]!.body).toEqual({
      first_name: 'Ana', last_name: 'Ruiz', gender: null,
      custom_attributes: [{ id: ORIGIN, value: ['Web'] }, { id: 'ca_wayira', value: 'Sí' }],
      handles: [{ id: null, type: 'phone', value: '+573001112233' }],
    })
    expect(state.map((s) => s.key)).toEqual(['lead_origin_paused'])
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('superchat_leads'))).toBe(false)
    calls = []
    const again = await post(`ads-sale-lead/${BOOKING}`, { values: ['AD212'] })
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'lead_origin_paused' })
    expect(patches()).toEqual([])
    expect(await (await get(`ads-sale-lead/${BOOKING}`)).json()).toMatchObject({ paused: expect.stringContaining('Superchat borró') })
  })
  it('si Superchat responde bien pero el origen no queda, se devuelve el de antes y se avisa', async () => {
    patchReply = (body) => {
      const others = (body.custom_attributes as { id: string; value: unknown }[]).filter((a) => a.id !== ORIGIN)
      contact = { ...contact, custom_attributes: [...others, { id: ORIGIN, value: ['Web'] }] }
      return contact
    }
    const res = await post(`ads-sale-lead/${BOOKING}`, { values: ['AD112'] })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'lead_origin_not_saved' })
    expect((patches().at(-1)!.body as { custom_attributes: unknown[] }).custom_attributes).toContainEqual({ id: ORIGIN, value: ['Web'] })
    expect(state).toEqual([])
  })
  it('solo opciones que existen hoy en Superchat; vacío o mal formado no se acepta; nada llega al contacto', async () => {
    for (const values of [['AD999'], [], 'Web', [1], Array.from({ length: 21 }, (_, i) => `x${i}`)]) {
      const res = await post(`ads-sale-lead/${BOOKING}`, { values })
      expect(res.status, JSON.stringify(values)).toBe(400)
    }
    expect(patches()).toEqual([])
  })
  it('es solo del administrador', async () => {
    me = { ...adminMe, role: 'advisor' }
    expect((await post(`ads-sale-lead/${BOOKING}`, { values: ['Web'] })).status).toBe(403)
    expect(patches()).toEqual([])
  })
})
