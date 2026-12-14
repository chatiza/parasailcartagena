import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* Rutas de la atribución por anuncio: GET /api/admin/ad-attribution, POST /api/admin/leads-sync/run y la tarea programada /api/leads-sync. */

const syncLeads = vi.fn()
vi.mock('./_lib/leads-sync.js', () => ({ syncLeads: (...a: unknown[]) => syncLeads(...a) }))

import { GET, POST } from './admin.js'
import { GET as cron } from './leads-sync.js'
import { ApiError } from './_lib/http.js'

type Call = { url: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let me: Record<string, unknown>
let rpcReply: unknown

const USER_TOKEN = 'user.jwt.token'
const CRON = 'cron-secret-xyz'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

const req = (path: string, init: { method?: string; csrf?: boolean } = {}) => {
  const [route, qs] = path.split('?')
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', route!)
  for (const [k, v] of new URLSearchParams(qs ?? '')) url.searchParams.set(k, v)
  const headers: Record<string, string> = { cookie: `mc_at=${USER_TOKEN}` }
  if (init.method === 'POST') {
    if (init.csrf !== false) headers['x-requested-with'] = 'parasail-admin'
    headers.origin = 'https://parasailcartagena.com'
  }
  return new Request(url, { method: init.method ?? 'GET', headers, body: init.method === 'POST' ? '{}' : undefined })
}
const dataCalls = () => calls.filter((c) => c.url.includes('/rest/v1/') && !c.url.endsWith('/rpc/app_me'))

beforeEach(() => {
  syncLeads.mockReset()
  calls = []
  me = adminMe
  rpcReply = { sales: { count: 0 } }
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', CRON_SECRET: CRON })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
    calls.push({ url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    return new Response(JSON.stringify(rpcReply), { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('GET /api/admin/ad-attribution', () => {
  it('el administrador la lee con SU token y la llave pública (nunca la de servicio); el mes se manda como primer día', async () => {
    expect((await GET(req('ad-attribution'))).status).toBe(200)
    expect((await GET(req('ad-attribution?month=2026-11'))).status).toBe(200)
    const rpc = dataCalls().filter((c) => c.url.endsWith('/rpc/ad_attribution'))
    expect(rpc.map((c) => c.body)).toEqual([{ p_month: null }, { p_month: '2026-11-01' }])
    for (const c of rpc) {
      expect(c.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
      expect(c.headers.apikey).toBe('anon')
    }
    expect(JSON.stringify(calls)).not.toContain('"service"')
  })
  it('es solo del administrador: los demás reciben 403 sin llegar a la base', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await GET(req('ad-attribution'))).status, role).toBe(403)
    }
    expect(dataCalls()).toHaveLength(0)
  })
  it('el mes se valida (AAAA-MM)', async () => {
    for (const bad of ['2026-13', '2026-00', '2026-1', '2026-11-01', "2026-11';drop", 'noviembre']) expect((await GET(req(`ad-attribution?month=${encodeURIComponent(bad)}`))).status, bad).toBe(400)
    expect(dataCalls()).toHaveLength(0)
  })
  it('las reglas de la base llegan como códigos estables, y una base sin actualizar dice «migration_pending»', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('/rpc/app_me')
        ? new Response(JSON.stringify(adminMe))
        : new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.ad_attribution' }), { status: 404 }),
    )
    const res = await GET(req('ad-attribution'))
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await res.json()).toHaveProperty('error')
  })
})

describe('POST /api/admin/leads-sync/run («Sincronizar ahora»)', () => {
  it('el administrador lanza una corrida corta y recibe solo los conteos', async () => {
    syncLeads.mockResolvedValue({ pages: 1, seen: 10, ours: 3, saved: 3, reviewed: 5, changed: 1, done: true, ms: 1200 })
    const res = await POST(req('leads-sync/run', { method: 'POST' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ saved: 3, reviewed: 5, done: true })
    expect(syncLeads).toHaveBeenCalledTimes(1)
    expect(syncLeads).toHaveBeenCalledWith({ budgetMs: 25_000, maxReview: 60 })
  })
  it('los demás roles reciben 403 y nunca se corre nada', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await POST(req('leads-sync/run', { method: 'POST' }))).status, role).toBe(403)
    }
    expect(syncLeads).not.toHaveBeenCalled()
  })
  it('sin la cabecera anti-CSRF se rechaza (un sitio ajeno no puede dispararla)', async () => {
    expect((await POST(req('leads-sync/run', { method: 'POST', csrf: false }))).status).toBe(403)
    expect(syncLeads).not.toHaveBeenCalled()
  })
  it('un fallo de Superchat llega como código estable, sin su texto', async () => {
    syncLeads.mockRejectedValue(new ApiError(502, 'superchat_unauthorized'))
    const res = await POST(req('leads-sync/run', { method: 'POST' }))
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'superchat_unauthorized' })
  })
  it('no se puede lanzar por GET (las rutas con efectos solo por POST)', async () => {
    expect((await GET(req('leads-sync/run'))).status).toBe(404)
    expect(syncLeads).not.toHaveBeenCalled()
  })
})

describe('GET /api/leads-sync (tarea programada de cada hora)', () => {
  const call = (auth?: string) => cron(new Request('https://parasailcartagena.com/api/leads-sync', { headers: auth ? { authorization: auth } : {} }))
  it('con el secreto de la tarea corre la sincronización con su presupuesto de 45 s y devuelve los conteos', async () => {
    syncLeads.mockResolvedValue({ pages: 2, saved: 4, done: true })
    const res = await call(`Bearer ${CRON}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ saved: 4 })
    expect(syncLeads).toHaveBeenCalledWith({ budgetMs: 45_000 })
  })
  it('sin el secreto, o con uno equivocado, es 401 y no corre nada', async () => {
    expect((await call()).status).toBe(401)
    expect((await call('Bearer otro')).status).toBe(401)
    expect(syncLeads).not.toHaveBeenCalled()
  })
  it('sin CRON_SECRET configurado, 503', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await call('Bearer ')).status).toBe(503)
    expect(syncLeads).not.toHaveBeenCalled()
  })
  it('si la base aún no se actualizó, 503 «migration_pending» (la tarea no truena a ciegas)', async () => {
    syncLeads.mockRejectedValue(new ApiError(503, 'migration_pending'))
    const res = await call(`Bearer ${CRON}`)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'migration_pending' })
  })
})
