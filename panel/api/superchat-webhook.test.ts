import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './superchat-webhook.js'
import { parseDate, prospectFromContact } from './_lib/prospects.js'
import { todayInColombia } from './_lib/validate.js'
import { suggestRecontact } from '../src/lib/recontact.js'

type Call = { url: string; method: string; body?: Record<string, unknown> }
let calls: Call[]
let contact: Record<string, unknown> | null
let superchatStatus: number
/** Las conversaciones del contacto en Superchat (de ahí sale el dueño del potencial). */
let convs: unknown[]
let convsStatus: number

const TOKEN = 'token-secreto-de-prueba-123'
const CID = 'ct_abc123XYZ'
const baseContact = () => ({
  id: CID,
  first_name: 'Ana',
  last_name: 'Pérez',
  handles: [{ id: 'ch_1', type: 'phone', value: '+57 300 111 2233' }, { id: 'ch_2', type: 'mail', value: 'ana@x.co' }, { id: 'ch_3', type: 'whats_app_username', value: '@anap' }],
  // Por defecto (env.ts) los atributos se buscan por su nombre: Potencial, Fecha Xperiences, Documento y Pasajeros (los ids son de prueba).
  custom_attributes: [
    { id: 'ca_potencial', name: 'Potencial', type: 'single_select', value: 'SI' },
    { id: 'ca_experiencia', name: 'Selección de experiencia', type: 'single_select', value: 'Parasail' },
    { id: 'ca_fecha', name: 'Fecha Xperiences', type: 'dateonly', value: '2099-12-20' },
    { id: 'ca_documento', name: 'Documento', type: 'number', value: 1020304050 },
    { id: 'ca_pasajeros', name: 'Pasajeros', type: 'number', value: 4 },
    { id: 'ca_nota', name: 'Nota de seguimiento', type: 'text', value: 'Viene con 2 niños' },
  ],
})
const hook = (body: unknown, token = TOKEN) =>
  new Request(`https://parasailcartagena.com/api/superchat-webhook?token=${token}`, { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => {
  calls = []
  contact = baseContact()
  superchatStatus = 200
  convsStatus = 200
  convs = [{ id: 'cv_1', status: 'open', channel: { id: 'mc_parasail', type: 'whats_app' }, assigned_users: [{ id: 'us_1', email: 'Laura@Parasail.co' }] }]
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k',
    SUPERCHAT_API_KEY: 'sc', SUPERCHAT_WEBHOOK_TOKEN: TOKEN, CRON_SECRET: 'cron', SUPERCHAT_CHANNEL_ID: 'mc_parasail',
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.startsWith('https://api.superchat.com/v1.0/contacts/') && url.includes('/conversations')) return convsStatus === 200 ? new Response(JSON.stringify({ results: convs }), { status: 200 }) : new Response('{}', { status: convsStatus })
    if (url.endsWith('/rest/v1/rpc/prospect_owner_from_superchat')) return new Response(JSON.stringify({ action: 'assigned' }), { status: 200 })
    if (url.startsWith('https://api.superchat.com/v1.0/contacts/')) {
      return superchatStatus === 200 && contact ? new Response(JSON.stringify(contact), { status: 200 }) : new Response('{}', { status: superchatStatus })
    }
    if (url.endsWith('/rest/v1/rpc/upsert_superchat_prospect')) return new Response(JSON.stringify({ id: 'p1', action: 'created' }), { status: 200 })
    if (url.endsWith('/rest/v1/integration_log')) return new Response('', { status: 201 })
    if (url.startsWith('https://api.superchat.com/v1.0/webhooks') && method === 'GET') return new Response(JSON.stringify({ results: [] }), { status: 200 })
    if (url.startsWith('https://api.superchat.com/v1.0/webhooks') && method === 'POST') {
      return new Response(JSON.stringify({ id: 'wh_1', target_url: JSON.parse(init.body!).target_url, events: [{ type: 'contact_created' }, { type: 'contact_updated' }] }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/superchat-webhook', () => {
  it('sin la clave correcta no hace nada (401), y sin clave configurada responde 503', async () => {
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }, 'otra-clave-cualquiera-xx'))).status).toBe(401)
    vi.stubEnv('SUPERCHAT_WEBHOOK_TOKEN', '')
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).status).toBe(503)
    expect(calls).toHaveLength(0)
  })

  it('vuelve a leer el contacto en Superchat (no usa los datos del aviso) y lo guarda como potencial', async () => {
    const res = await POST(hook({ event: 'contact_updated', contact: { id: CID, first_name: 'Falso', custom_attributes: [] } }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, action: 'created' })
    expect(calls[0]!.url).toBe(`https://api.superchat.com/v1.0/contacts/${CID}`)
    const rpc = calls.find((c) => c.url.endsWith('rpc/upsert_superchat_prospect'))!
    expect(rpc.body).toEqual({ p_contact: CID, p_name: 'Ana Pérez', p_phone: '+573001112233', p_wa_user: '@anap', p_plan: 'Parasail', p_plan_date: '2099-12-20', p_pax: 4, p_followup: null, p_notes: 'Viene con 2 niños', p_suggested: suggestRecontact('2099-12-20', todayInColombia()).date, p_handle: 'ch_3' })
    // La fecha es la de la experiencia: es en temporada de fin de año → el recontacto es un mes antes (no mañana).
    expect(rpc.body!.p_suggested).toMatch(/^2099-11-(1\d|20)$/)
  })

  it('nombre, apellido y documento van aparte; si no se pueden guardar, el potencial igual queda', async () => {
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).status).toBe(200) // el simulado responde 404 al PATCH
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.url).toBe(`https://x.supabase.co/rest/v1/prospects?superchat_contact_id=eq.${CID}`)
    expect(patch.body).toEqual({ first_name: 'Ana', last_name: 'Pérez', document: '1020304050' })
    // Sin documento (o uno que no sirve) no se manda: es opcional y no borra el que ya había.
    calls = []
    const c = baseContact()
    c.custom_attributes = c.custom_attributes.filter((a) => a.id !== 'ca_documento')
    contact = c
    await POST(hook({ event: 'contact_updated', contact: { id: CID } }))
    expect(calls.find((x) => x.method === 'PATCH')!.body).toEqual({ first_name: 'Ana', last_name: 'Pérez' })
  })

  it('sin «Potencial: SI» no es un potencial: no se guarda nada (aunque tenga experiencia y fecha)', async () => {
    for (const value of ['NO', '', null]) {
      const c = baseContact()
      c.custom_attributes[0]!.value = value as string
      contact = c
      expect(await (await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).json()).toMatchObject({ action: 'ignored', reason: 'not_potential' })
    }
    contact = { ...baseContact(), custom_attributes: baseContact().custom_attributes.slice(1) }
    expect(await (await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).json()).toMatchObject({ action: 'ignored', reason: 'not_potential' })
    expect(calls.some((c) => c.url.includes('/rest/v1/rpc/'))).toBe(false)
  })

  it('«Sí» con tilde o en minúsculas también dispara; los pasajeros escritos como texto se leen', async () => {
    const c = baseContact()
    c.custom_attributes[0]!.value = 'sí'
    ;(c.custom_attributes[4] as { value: unknown }).value = '6 personas'
    const p = prospectFromContact(c as never, '2099-01-01')
    expect(p).toMatchObject({ plan: 'Parasail', planDate: '2099-12-20', pax: 6, waUser: '@anap' })
  })

  it('otros eventos o ids raros se ignoran con 200 (Superchat no reintenta)', async () => {
    expect(await (await POST(hook({ event: 'message_inbound', message: {} }))).json()).toMatchObject({ action: 'ignored', reason: 'event' })
    expect(await (await POST(hook({ event: 'contact_updated', contact: { id: '../../x' } }))).json()).toMatchObject({ action: 'ignored' })
    expect(calls).toHaveLength(0)
  })

  it('si Superchat falla responde 502 (para que reintente) y lo deja en Errores de integración', async () => {
    superchatStatus = 500
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).status).toBe(502)
    expect(calls.some((c) => c.url.endsWith('/integration_log'))).toBe(true)
  })

  it('su dueño: quien tiene asignada la conversación en Superchat (por correo, en el canal de Parasail Cartagena)', async () => {
    convs = [
      { id: 'cv_otra', status: 'open', channel: { id: 'mc_otra_marca' }, assigned_users: [{ email: 'otro@otra.co' }] },
      { id: 'cv_1', status: 'open', channel: { id: 'mc_parasail', type: 'whats_app' }, assigned_users: [{ id: 'us_1', email: 'Laura@Parasail.co' }] },
    ]
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).status).toBe(200)
    expect(calls.some((c) => c.url === `https://api.superchat.com/v1.0/contacts/${CID}/conversations?limit=20`)).toBe(true)
    expect(calls.find((c) => c.url.endsWith('/rpc/prospect_owner_from_superchat'))!.body).toEqual({ p_contact: CID, p_email: 'laura@parasail.co', p_ok: true })
  })

  it('contacto de OTRA marca (la cuenta de Superchat es compartida): con «Potencial: SI» pero sin conversación en Parasail Cartagena, no se guarda', async () => {
    convs = [
      { id: 'cv_w', status: 'open', channel: { id: 'mc_f14QdGt2VHnomTzX5eI17', type: 'whats_app' }, assigned_users: [{ email: 'otro@wayuu.co' }] },
      { id: 'cv_v', status: 'done', channel: { id: 'mc_Sb9sL0neRz7CenlC252V5', type: 'whats_app' } },
    ]
    const res = await POST(hook({ event: 'contact_updated', contact: { id: CID } }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, action: 'ignored', reason: 'other_channel' })
    expect(calls.some((c) => c.url.endsWith('rpc/upsert_superchat_prospect'))).toBe(false)
    expect(calls.some((c) => c.url.includes('/rest/v1/rpc/'))).toBe(false)
    // Sin conversaciones tampoco entra.
    convs = []
    expect(await (await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).json()).toMatchObject({ action: 'ignored', reason: 'other_channel' })
  })

  it('el Instagram de Parasail Cartagena (en SUPERCHAT_EXTRA_CHANNEL_IDS) también cuenta; las conversaciones se leen una sola vez', async () => {
    vi.stubEnv('SUPERCHAT_EXTRA_CHANNEL_IDS', 'mc_IGparasail, no-es-un-canal')
    convs = [{ id: 'cv_ig', status: 'open', channel: { id: 'mc_IGparasail', type: 'instagram' } }]
    expect(await (await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).json()).toMatchObject({ ok: true, action: 'created' })
    expect(calls.filter((c) => c.url.includes('/conversations'))).toHaveLength(1)
    // Con SUPERCHAT_EXTRA_CHANNEL_IDS vacío, solo el WhatsApp.
    vi.stubEnv('SUPERCHAT_EXTRA_CHANNEL_IDS', '')
    expect(await (await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).json()).toMatchObject({ action: 'ignored', reason: 'other_channel' })
  })

  it('sin SUPERCHAT_CHANNEL_ID no se filtra por canal (no se leen las conversaciones antes de guardar)', async () => {
    vi.stubEnv('SUPERCHAT_CHANNEL_ID', '')
    convs = [{ id: 'cv_w', status: 'open', channel: { id: 'mc_otra_marca' } }]
    expect(await (await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).json()).toMatchObject({ ok: true, action: 'created' })
  })

  it('si Superchat no deja leer las conversaciones: 502 (error) o 503 si limita (aviso), y no se guarda', async () => {
    convsStatus = 500
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).status).toBe(502)
    expect(calls.find((c) => c.url.endsWith('/integration_log'))!.body).toMatchObject({ level: 'error' })
    calls = []
    convsStatus = 429
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).status).toBe(503)
    expect(calls.find((c) => c.url.endsWith('/integration_log'))!.body).toMatchObject({ level: 'warning' })
    expect(calls.some((c) => c.url.endsWith('rpc/upsert_superchat_prospect'))).toBe(false)
  })

  it('si Superchat limita (429) reintenta y, si se recupera, guarda el potencial', async () => {
    let n = 0
    const base = globalThis.fetch
    vi.stubGlobal('fetch', (url: string, init?: never) =>
      String(url).startsWith('https://api.superchat.com/v1.0/contacts/') && !String(url).includes('/conversations') && ++n < 2 ? Promise.resolve(new Response('{}', { status: 429, headers: { 'retry-after': '0.01' } })) : base(url, init),
    )
    const res = await POST(hook({ event: 'contact_updated', contact: { id: CID } }))
    expect(res.status).toBe(200)
    expect(n).toBe(2)
  })

  it('si el 429 persiste responde 503 y queda como aviso (no error) en la auditoría', async () => {
    superchatStatus = 429
    expect((await POST(hook({ event: 'contact_updated', contact: { id: CID } }))).status).toBe(503)
    const log = calls.find((c) => c.url.endsWith('/integration_log'))!
    expect(log.body).toMatchObject({ level: 'warning' })
  })

  it('los atributos se pueden cambiar por variable de entorno, por id o por nombre', async () => {
    vi.stubEnv('SUPERCHAT_ATTR_PLAN', 'Fecha Xperiences') // por nombre
    vi.stubEnv('SUPERCHAT_ATTR_DATE', 'ca_experiencia') // por id
    const p = prospectFromContact(baseContact() as never, '2099-01-01')
    expect(p?.plan).toBe('2099-12-20')
    expect(p?.planDate).toBeNull() // «Parasail» no es una fecha
  })

  it('«unknown» (Superchat no conoce el usuario) no se guarda como usuario ni como nombre; su chat sí', () => {
    const c = { ...baseContact(), first_name: null, last_name: null, handles: [{ id: 'ch_3', type: 'whats_app_username', value: 'unknown' }] }
    expect(prospectFromContact(c as never, '2099-01-01')).toMatchObject({ name: 'Sin nombre', waUser: '', waHandleId: 'ch_3' })
  })

  it('sin teléfono visible queda el usuario de WhatsApp (y como nombre si no hay otro)', () => {
    const c = { ...baseContact(), first_name: null, last_name: null, handles: [{ id: 'ch_3', type: 'whats_app_username', value: '@anap' }] }
    expect(prospectFromContact(c as never, '2099-01-01')).toMatchObject({ name: '@anap', phone: '', waUser: '@anap' })
  })
})

describe('GET /api/superchat-webhook (puesta en marcha)', () => {
  it('exige CRON_SECRET', async () => {
    expect((await GET(new Request('https://parasailcartagena.com/api/superchat-webhook'))).status).toBe(401)
  })
  it('?setup=1 registra el webhook con la clave en la URL y no la devuelve en claro', async () => {
    const res = await GET(new Request('https://parasailcartagena.com/api/superchat-webhook?setup=1', { headers: { authorization: 'Bearer cron' } }))
    const body = (await res.json()) as { created: boolean; target_url: string }
    expect(body.created).toBe(true)
    expect(body.target_url).toBe('https://parasailcartagena.com/api/superchat-webhook?token=***')
    const post = calls.find((c) => c.method === 'POST' && c.url.includes('/webhooks'))!
    expect(post.body).toEqual({ target_url: `https://parasailcartagena.com/api/superchat-webhook?token=${TOKEN}`, events: [{ type: 'contact_created' }, { type: 'contact_updated' }] })
  })
})

describe('fechas de los atributos', () => {
  const today = '2026-11-08'
  it('acepta solo fecha, fecha y hora (en hora de Colombia) y texto escrito a mano', () => {
    expect(parseDate('2026-12-20', today)).toBe('2026-12-20')
    expect(parseDate('2026-12-21T03:00:00Z', today)).toBe('2026-12-20') // 10 p. m. del 20 en Colombia
    expect(parseDate('20/12/2026', today)).toBe('2026-12-20')
    expect(parseDate('20-12-26', today)).toBe('2026-12-20')
    expect(parseDate('20/12', today)).toBe('2026-12-20')
    expect(parseDate('5/1', today)).toBe('2027-01-05') // sin año: la próxima vez que llegue ese día
  })
  it('rechaza lo que no es una fecha real', () => {
    expect(parseDate('31/02/2027', today)).toBeNull()
    expect(parseDate('mañana', today)).toBeNull()
    expect(parseDate(20, today)).toBeNull()
  })
})
