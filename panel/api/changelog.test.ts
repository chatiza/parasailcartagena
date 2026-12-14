import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* Bitácora de «Anuncios»: GET /api/admin/changelog, POST /api/admin/changelog/sync (cambios de Meta, solo lectura) y la nota del equipo (rpc/ads_add_note). */

const syncLeads = vi.fn()
vi.mock('./_lib/leads-sync.js', () => ({ syncLeads: (...a: unknown[]) => syncLeads(...a) }))

import { GET, POST } from './admin.js'
import { GET as cron } from './leads-sync.js'
import { kindOf, parseActivity } from './_lib/admin/changelog.js'

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let me: Record<string, unknown>
let graphPages: Record<string, unknown>[]
let graphFail: { status: number; body: unknown } | null
let lastStored: string | null
let stored: Map<string, Record<string, unknown>>
let dbFail: Response | null

const USER_TOKEN = 'user.jwt.token'
const META_TOKEN = 'EAAB-secret-meta-token-123'
const CRON = 'cron-secret-xyz'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

const req = (path: string, init: { method?: string; csrf?: boolean; body?: unknown; cookie?: string } = {}) => {
  const [route, qs] = path.split('?')
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', route!)
  for (const [k, v] of new URLSearchParams(qs ?? '')) url.searchParams.set(k, v)
  const headers: Record<string, string> = { cookie: init.cookie ?? `mc_at=${USER_TOKEN}`, 'content-type': 'application/json' }
  if (init.method === 'POST') {
    if (init.csrf !== false) headers['x-requested-with'] = 'parasail-admin'
    headers.origin = 'https://parasailcartagena.com'
  }
  return new Request(url, { method: init.method ?? 'GET', headers, body: init.method === 'POST' ? JSON.stringify(init.body ?? {}) : undefined })
}
const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`/rpc/${name}`))
const graph = () => calls.filter((c) => c.url.startsWith('https://graph.facebook.com'))
const act = (over: Record<string, unknown> = {}) => ({
  event_time: '2026-11-06T15:00:00+0000', event_type: 'update_adset_budget', translated_event_type: 'Presupuesto del conjunto de anuncios actualizado',
  object_id: '120210000001', object_name: 'MC | Velero | 15k', object_type: 'CAMPAIGN', extra_data: JSON.stringify({ old_value: 15000, new_value: 20000 }), ...over,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-09T18:00:00Z'))
  syncLeads.mockReset()
  calls = []
  me = adminMe
  graphPages = [{ data: [act()] }]
  graphFail = null
  lastStored = null
  stored = new Map()
  dbFail = null
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', META_ACCESS_TOKEN: META_TOKEN, META_AD_ACCOUNT_ID: 'act_956176877232422', CRON_SECRET: CRON })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.startsWith('https://graph.facebook.com')) {
      if (graphFail) return new Response(JSON.stringify(graphFail.body), { status: graphFail.status })
      // La página la dice el parámetro `after` (p1, p2…); sin él, la primera.
      const after = new URL(url).searchParams.get('after')
      return new Response(JSON.stringify(graphPages[after ? Number(after.slice(1)) : 0] ?? { data: [] }), { status: 200 })
    }
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (url.includes('/rest/v1/rpc/')) return new Response(JSON.stringify(url.endsWith('/ads_add_note') ? 42 : { total: 0, rows: [] }), { status: 200 })
    if (url.includes('/rest/v1/ads_changelog')) {
      if (dbFail) return dbFail
      if (method === 'GET') return new Response(JSON.stringify(lastStored ? [{ happened_at: lastStored }] : []), { status: 200 })
      // POST con «ignorar duplicados»: devuelve solo las filas nuevas.
      const fresh = (JSON.parse(init.body ?? '[]') as Record<string, unknown>[]).filter((r) => !stored.has(r.meta_key as string))
      for (const r of fresh) stored.set(r.meta_key as string, r)
      return new Response(JSON.stringify(fresh.map((_, i) => ({ id: i + 1 }))), { status: 201 })
    }
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('lectura de una actividad de Meta', () => {
  it('el tipo de cambio sale del tipo de evento', () => {
    const cases: [string, string][] = [['update_adset_budget', 'presupuesto'], ['update_campaign_spend_cap', 'presupuesto'], ['update_ad_run_status', 'estado'], ['update_adset_targeting', 'publico'], ['update_adset_optimization_goal', 'meta_optimizacion'],
      ['update_adset_bid_amount', 'puja'], ['update_ad_creative', 'creativo'], ['update_ad_name', 'nombre'], ['create_ad', 'creacion'], ['algo_raro', 'otro']]
    for (const [event, kind] of cases) expect(kindOf(event), event).toBe(kind)
  })
  it('un cambio trae su objeto, «viejo → nuevo» y una llave única; los objetos de Meta se llaman campaña, conjunto y anuncio', () => {
    expect(parseActivity(act())).toMatchObject({
      happened_at: '2026-11-06T15:00:00.000Z', source: 'meta', kind: 'presupuesto', description: 'Presupuesto del conjunto de anuncios actualizado: 15000 → 20000',
      affected: 'MC | Velero | 15k', object_id: '120210000001', object_type: 'adset', meta_key: 'meta:2026-11-06T15:00:00.000Z|120210000001|update_adset_budget', detail: { event: 'update_adset_budget', old: '15000', new: '20000' },
    })
    expect(parseActivity(act({ object_type: 'CAMPAIGN_GROUP' }))?.object_type).toBe('campaign')
    expect(parseActivity(act({ object_type: 'ADGROUP' }))?.object_type).toBe('ad')
    expect(parseActivity(act({ object_type: 'AD_ACCOUNT' }))?.object_type).toBe('account')
    expect(parseActivity(act({ object_type: 'OTRA_COSA' }))?.object_type).toBeNull()
  })
  it('el ruido (facturación, imágenes de la biblioteca, primera entrega) se descarta, y lo que no se entiende no rompe', () => {
    for (const event of ['ad_account_billing_charge', 'ad_account_update_billing', 'create_ad_images', 'first_delivery_event']) expect(parseActivity(act({ event_type: event })), event).toBeNull()
    expect(parseActivity(act({ event_time: 'no es una fecha' }))).toBeNull()
    expect(parseActivity(act({ event_type: '' }))).toBeNull()
    expect(parseActivity(act({ extra_data: '{no es json' }))?.description).toBe('Presupuesto del conjunto de anuncios actualizado')
    expect(parseActivity(act({ extra_data: JSON.stringify(['lista']) }))?.description).toBe('Presupuesto del conjunto de anuncios actualizado')
    expect(parseActivity(act({ extra_data: JSON.stringify({ old_value: { a: 1 }, new_value: { b: 2 } }) }))?.description).toBe('Presupuesto del conjunto de anuncios actualizado')
    expect(parseActivity(act({ translated_event_type: undefined }))?.description).toContain('update_adset_budget')
  })
  it('lo que manda Meta no es de fiar: sin saltos de línea ni caracteres de control, con tope de largo, y un id que no son dígitos no se guarda', () => {
    const row = parseActivity(act({ translated_event_type: `Cambio\n\u0000con   saltos${'x'.repeat(600)}`, object_name: `Nombre\tcon <b>marcas</b>${'y'.repeat(400)}`, object_id: '12; drop table' }))!
    expect(row.description.length).toBeLessThanOrEqual(400)
    expect(row.affected!.length).toBeLessThanOrEqual(200)
    expect([...`${row.description}${row.affected}`].some((ch) => ch.charCodeAt(0) < 32)).toBe(false)
    expect(row.object_id).toBeNull()
    expect(row.meta_key.length).toBeLessThanOrEqual(200)
    // El valor viejo/nuevo muy largo no se muestra en la descripción.
    expect(parseActivity(act({ extra_data: JSON.stringify({ old_value: 'a'.repeat(200), new_value: 'b' }) }))?.description).not.toContain('→')
  })
  it('nunca se guarda ni se pide quién hizo el cambio (el nombre de una persona)', () => {
    const row = parseActivity({ ...act(), actor_name: 'Persona Secreta' } as never)!
    expect(JSON.stringify(row)).not.toContain('Secreta')
  })
})

describe('POST /api/admin/changelog/sync', () => {
  it('lee de Meta solo lectura, con la llave en la cabecera y NUNCA en la URL, y pide solo los campos sin el nombre de la persona', async () => {
    const res = await POST(req('changelog/sync', { method: 'POST' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ read: 1, added: 1 })
    expect(graph()).toHaveLength(1)
    const g = graph()[0]!
    const u = new URL(g.url)
    expect(u.origin + u.pathname).toBe('https://graph.facebook.com/v21.0/act_956176877232422/activities')
    expect(g.headers.authorization).toBe(`Bearer ${META_TOKEN}`)
    expect(g.url).not.toContain(META_TOKEN)
    expect(g.url).not.toMatch(/access_token/i)
    expect(g.method).toBe('GET')
    expect(u.searchParams.get('fields')!.split(',').sort()).toEqual(['event_time', 'event_type', 'extra_data', 'object_id', 'object_name', 'object_type', 'translated_event_type'])
    expect(u.searchParams.get('fields')).not.toMatch(/actor/)
  })
  it('la primera vez arranca el 1-nov-2026; después, desde el último cambio guardado menos un día', async () => {
    await POST(req('changelog/sync', { method: 'POST' }))
    expect(new URL(graph()[0]!.url).searchParams.get('since')).toBe(String(Math.floor(Date.parse('2026-11-01T05:00:00Z') / 1000)))
    calls = []
    lastStored = '2026-11-08T12:00:00.000Z'
    await POST(req('changelog/sync', { method: 'POST' }))
    expect(new URL(graph()[0]!.url).searchParams.get('since')).toBe(String(Math.floor(Date.parse('2026-11-07T12:00:00Z') / 1000)))
  })
  it('guarda con la llave de servicio, en lotes, ignorando los que ya están: volver a leer no duplica', async () => {
    graphPages = [{ data: [act(), act({ event_type: 'update_ad_run_status', object_id: '120210000002', translated_event_type: 'Estado', extra_data: undefined }), act({ event_type: 'ad_account_billing_charge' })] }]
    const first = await (await POST(req('changelog/sync', { method: 'POST' }))).json()
    expect(first).toMatchObject({ read: 3, added: 2 }) // el ruido se leyó pero no se guarda
    const post = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/ads_changelog'))!
    expect(post.url).toContain('on_conflict=meta_key')
    expect(post.headers.prefer).toBe('resolution=ignore-duplicates,return=representation')
    expect(post.headers.authorization).toBe('Bearer service')
    expect((post.body as unknown[]).every((r) => !('actor_name' in (r as object)))).toBe(true)
    graphPages = [{ data: [act(), act({ event_type: 'update_ad_run_status', object_id: '120210000002', translated_event_type: 'Estado', extra_data: undefined })] }]
    calls = []
    expect(await (await POST(req('changelog/sync', { method: 'POST' }))).json()).toMatchObject({ read: 2, added: 0 })
    expect(stored.size).toBe(2)
  })
  it('sigue las páginas de Meta, pero nunca a otro sitio', async () => {
    graphPages = [{ data: [act()], paging: { next: 'https://graph.facebook.com/v21.0/act_1/activities?after=p1' } }, { data: [act({ event_time: '2026-11-07T15:00:00+0000' })] }]
    expect(await (await POST(req('changelog/sync', { method: 'POST' }))).json()).toMatchObject({ read: 2, added: 2 })
    expect(graph()).toHaveLength(2)
    expect(graph()[1]!.headers.authorization).toBe(`Bearer ${META_TOKEN}`)
    calls = []
    graphPages = [{ data: [act()], paging: { next: 'https://evil.example.com/steal' } }]
    const res = await POST(req('changelog/sync', { method: 'POST' }))
    expect(res.status).toBe(502)
    expect(calls.some((c) => c.url.includes('evil.example.com'))).toBe(false)
  })
  it('un fallo de Meta llega como código estable, sin su texto ni la llave', async () => {
    graphFail = { status: 400, body: { error: { message: `Invalid OAuth token ${META_TOKEN}`, code: 190 } } }
    const res = await POST(req('changelog/sync', { method: 'POST' }))
    expect(res.status).toBe(502)
    const body = JSON.stringify(await res.json())
    expect(body).toBe('{"error":"meta_token_invalid"}')
    expect(body).not.toContain(META_TOKEN)
  })
  it('sin llave de Meta: 503 «meta_not_configured» y no se llama a Meta', async () => {
    vi.stubEnv('META_ACCESS_TOKEN', '')
    const res = await POST(req('changelog/sync', { method: 'POST' }))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'meta_not_configured' })
    expect(graph()).toHaveLength(0)
  })
  it('si la tabla aún no existe en la base: «migration_pending»', async () => {
    dbFail = new Response(JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.ads_changelog'" }), { status: 404 })
    const res = await POST(req('changelog/sync', { method: 'POST' }))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'migration_pending' })
  })
  it('solo el administrador, con la cabecera anti-CSRF y por POST (nunca por GET)', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await POST(req('changelog/sync', { method: 'POST' }))).status, role).toBe(403)
    }
    me = adminMe
    expect((await POST(req('changelog/sync', { method: 'POST', csrf: false }))).status).toBe(403)
    expect((await GET(req('changelog/sync'))).status).toBe(404)
    expect(graph()).toHaveLength(0)
  })
})

describe('GET /api/admin/changelog y la nota del equipo', () => {
  it('lista los cambios del periodo con SU token y la llave pública (nunca la de servicio)', async () => {
    expect((await GET(req('changelog?from=2026-11-03&to=2026-11-09'))).status).toBe(200)
    expect((await GET(req('changelog'))).status).toBe(200)
    expect(rpc('ads_changelog_list').map((c) => c.body)).toEqual([{ p_from: '2026-11-03', p_to: '2026-11-09' }, { p_from: '2026-11-01', p_to: '2026-11-09' }])
    for (const c of rpc('ads_changelog_list')) {
      expect(c.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
      expect(c.headers.apikey).toBe('anon')
    }
  })
  it('es solo del administrador y el periodo se valida antes de llegar a la base', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await GET(req('changelog'))).status, role).toBe(403)
    }
    me = adminMe
    for (const q of ['from=2026-11-10&to=2026-11-10', 'from=2026-11-03', 'month=2026-13']) expect((await GET(req(`changelog?${q}`))).status, q).toBe(400)
    expect(rpc('ads_changelog_list')).toHaveLength(0)
  })
  it('una nota del equipo va a la base con el token del administrador (la base valida el texto y la fecha); los demás no', async () => {
    const res = await POST(req('rpc/ads_add_note', { method: 'POST', body: { p_text: 'Subimos el presupuesto del velero', p_at: '2026-11-09T14:00:00Z' } }))
    expect(res.status).toBe(200)
    expect(rpc('ads_add_note').map((c) => c.body)).toEqual([{ p_text: 'Subimos el presupuesto del velero', p_at: '2026-11-09T14:00:00Z' }])
    expect(rpc('ads_add_note')[0]!.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
    calls = []
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await POST(req('rpc/ads_add_note', { method: 'POST', body: { p_text: 'Nota de otro rol' } }))).status, role).toBe(403)
    }
    expect(rpc('ads_add_note')).toHaveLength(0)
  })
  it('la nota sin texto, o con una fecha que no es fecha, se rechaza antes de llegar a la base', async () => {
    for (const body of [{}, { p_text: 123 }, { p_text: 'Nota', p_at: 'ayer' }]) expect((await POST(req('rpc/ads_add_note', { method: 'POST', body }))).status, JSON.stringify(body)).toBe(400)
    expect(rpc('ads_add_note')).toHaveLength(0)
  })
})

describe('tarea programada: de paso trae los cambios de Meta', () => {
  const call = (auth?: string) => cron(new Request('https://parasailcartagena.com/api/leads-sync', { headers: auth ? { authorization: auth } : {} }))
  it('con el secreto, sincroniza los clientes y los cambios de Meta, y responde ambas cuentas', async () => {
    syncLeads.mockResolvedValue({ pages: 2, saved: 4, done: true })
    const res = await call(`Bearer ${CRON}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ saved: 4, changelog: { read: 1, added: 1 } })
    expect(syncLeads).toHaveBeenCalledWith({ budgetMs: 45_000 })
  })
  it('si Meta no está conectada o falla, los clientes igual quedan guardados (200) y se dice por qué', async () => {
    syncLeads.mockResolvedValue({ pages: 2, saved: 4, done: true })
    vi.stubEnv('META_ACCESS_TOKEN', '')
    expect(await (await call(`Bearer ${CRON}`)).json()).toMatchObject({ saved: 4, changelog: { error: 'meta_not_configured' } })
    vi.stubEnv('META_ACCESS_TOKEN', META_TOKEN)
    graphFail = { status: 500, body: { error: { message: 'boom', code: 2 } } }
    const res = await call(`Bearer ${CRON}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ saved: 4, changelog: { error: 'meta_error' } })
  })
  it('sin el secreto, 401 y no se llama a nadie', async () => {
    expect((await call()).status).toBe(401)
    expect(syncLeads).not.toHaveBeenCalled()
    expect(graph()).toHaveLength(0)
  })
})
