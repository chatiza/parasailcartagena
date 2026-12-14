import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* «Anuncios» · ventas «otros»: POST /api/admin/rpc/ads_mark_sale y rpc/ads_unmark_sale (solo el administrador; la base valida el resto). */

const syncLeads = vi.fn()
vi.mock('./_lib/leads-sync.js', () => ({ syncLeads: (...a: unknown[]) => syncLeads(...a) }))

import { POST } from './admin.js'

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let me: Record<string, unknown>
let dbReply: { status: number; body: unknown } | null

const USER_TOKEN = 'user.jwt.token'
const ID = 'ad8b0000-0000-0000-0000-000000000002'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

const req = (path: string, init: { csrf?: boolean; body?: unknown } = {}) => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', path)
  const headers: Record<string, string> = { cookie: `mc_at=${USER_TOKEN}`, 'content-type': 'application/json', origin: 'https://parasailcartagena.com' }
  if (init.csrf !== false) headers['x-requested-with'] = 'parasail-admin'
  return new Request(url, { method: 'POST', headers, body: JSON.stringify(init.body ?? {}) })
}
const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`/rest/v1/rpc/${name}`))

beforeEach(() => {
  calls = []
  me = adminMe
  dbReply = null
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (url.includes('/rest/v1/rpc/')) return dbReply ? new Response(JSON.stringify(dbReply.body), { status: dbReply.status }) : new Response('null', { status: 200 })
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('marcar y deshacer una venta como «otros»', () => {
  it('el administrador marca con SU token y la llave pública (nunca la de servicio); solo viaja el id de la venta', async () => {
    const res = await POST(req('rpc/ads_mark_sale', { body: { p_booking: ID } }))
    expect(res.status).toBe(200)
    expect(rpc('ads_mark_sale').map((c) => c.body)).toEqual([{ p_booking: ID }])
    expect(rpc('ads_mark_sale')[0]!.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(rpc('ads_mark_sale')[0]!.headers.apikey).toBe('anon')
  })

  it('deshacer va a su propia función', async () => {
    expect((await POST(req('rpc/ads_unmark_sale', { body: { p_booking: ID } }))).status).toBe(200)
    expect(rpc('ads_unmark_sale').map((c) => c.body)).toEqual([{ p_booking: ID }])
    expect(rpc('ads_mark_sale')).toHaveLength(0)
  })

  it('los demás roles no pueden, y no se llama a la base', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await POST(req('rpc/ads_mark_sale', { body: { p_booking: ID } }))).status, `${role} marcar`).toBe(403)
      expect((await POST(req('rpc/ads_unmark_sale', { body: { p_booking: ID } }))).status, `${role} deshacer`).toBe(403)
    }
    expect(rpc('ads_mark_sale')).toHaveLength(0)
    expect(rpc('ads_unmark_sale')).toHaveLength(0)
  })

  it('sin la cabecera anti-CSRF no corre nada', async () => {
    expect((await POST(req('rpc/ads_mark_sale', { csrf: false, body: { p_booking: ID } }))).status).toBe(403)
    expect(rpc('ads_mark_sale')).toHaveLength(0)
  })

  it('un id que no es un id, o sin id, se rechaza antes de llegar a la base; y no se aceptan campos de más', async () => {
    for (const body of [{}, { p_booking: 123 }, { p_booking: 'no-es-un-id' }, { p_booking: "x'; drop table bookings;--" }]) {
      expect((await POST(req('rpc/ads_mark_sale', { body }))).status, JSON.stringify(body)).toBe(400)
    }
    await POST(req('rpc/ads_mark_sale', { body: { p_booking: ID, p_kind: 'web', p_note: 'x' } }))
    for (const c of rpc('ads_mark_sale')) expect(c.body).toEqual({ p_booking: ID })
  })

  it('los motivos de la base llegan como códigos estables: ya tiene anuncio, no se encontró, es de la web', async () => {
    dbReply = { status: 400, body: { code: 'P0001', message: 'already_attributed' } }
    const a = await POST(req('rpc/ads_mark_sale', { body: { p_booking: ID } }))
    expect(a.status).toBe(400)
    expect(await a.json()).toEqual({ error: 'already_attributed' })
    dbReply = { status: 400, body: { code: 'P0001', message: 'not_found' } }
    expect((await POST(req('rpc/ads_mark_sale', { body: { p_booking: ID } }))).status).toBe(404)
    dbReply = { status: 400, body: { code: 'P0001', message: 'invalid_data' } }
    expect((await POST(req('rpc/ads_mark_sale', { body: { p_booking: ID } }))).status).toBe(400)
  })

  it('si falta aplicar la actualización de la base: «migration_pending»', async () => {
    dbReply = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.ads_mark_sale(p_booking) in the schema cache' } }
    const res = await POST(req('rpc/ads_mark_sale', { body: { p_booking: ID } }))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'migration_pending' })
  })
})
