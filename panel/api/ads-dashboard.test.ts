import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './admin.js'
import { parsePeriod } from './_lib/admin/period.js'

/* Tablero por periodo de «Anuncios»: GET /api/admin/ads-summary, /ads-sales y /ad-attribution con un rango. Solo el administrador, con SU token. */

type Call = { url: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let me: Record<string, unknown>
let rpcReply: unknown

const USER_TOKEN = 'user.jwt.token'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

const req = (path: string, cookie = `mc_at=${USER_TOKEN}`) => {
  const [route, qs] = path.split('?')
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', route!)
  for (const [k, v] of new URLSearchParams(qs ?? '')) url.searchParams.set(k, v)
  return new Request(url, { method: 'GET', headers: { cookie } })
}
const dataCalls = () => calls.filter((c) => c.url.includes('/rest/v1/') && !c.url.endsWith('/rpc/app_me'))
const rpc = (name: string) => dataCalls().filter((c) => c.url.endsWith(`/rpc/${name}`))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-09T18:00:00Z')) // hoy en Colombia: 2026-11-09
  calls = []
  me = adminMe
  rpcReply = { sales: { count: 0 } }
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
    calls.push({ url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    return new Response(JSON.stringify(rpcReply), { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('el periodo (parsePeriod)', () => {
  const p = (q: string, today = '2026-11-09') => parsePeriod(new URLSearchParams(q), today)
  it('un mes calendario: el mes en curso llega hasta hoy, uno pasado hasta su último día; sin parámetros, el mes en curso', () => {
    expect(p('')).toEqual({ from: '2026-11-01', to: '2026-11-09', month: '2026-11', isMonth: true })
    expect(p('month=2026-11')).toEqual({ from: '2026-11-01', to: '2026-11-09', month: '2026-11', isMonth: true })
    expect(p('month=2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28', month: '2026-02', isMonth: true })
    expect(p('month=2028-02', '2028-03-05')).toEqual({ from: '2028-02-01', to: '2028-02-29', month: '2028-02', isMonth: true }) // bisiesto
  })
  it('un rango: tal cual, y «month» es el mes en que empieza', () => {
    expect(p('from=2026-10-27&to=2026-11-02')).toEqual({ from: '2026-10-27', to: '2026-11-02', month: '2026-10', isMonth: false })
    expect(p('from=2026-11-09&to=2026-11-09')).toEqual({ from: '2026-11-09', to: '2026-11-09', month: '2026-11', isMonth: false })
  })
  it('lo mal escrito es invalid_data; lo que se sale de los límites, invalid_date', () => {
    const code = (q: string): string => { try { p(q); return 'ok' } catch (e) { return (e as { code: string }).code } }
    for (const q of ['month=2026-13', 'from=2026-11-01', 'to=2026-11-09', 'from=2026-02-30&to=2026-03-01', 'month=2026-11&from=2026-11-01&to=2026-11-09', 'from=a&to=b']) expect(code(q), q).toBe('invalid_data')
    for (const q of ['month=2026-12', 'month=2024-10', 'from=2026-11-10&to=2026-11-10', 'from=2026-11-05&to=2026-11-04', 'from=2025-10-04&to=2026-11-09']) expect(code(q), q).toBe('invalid_date')
    expect(code('from=2025-10-05&to=2026-11-09')).toBe('ok')
  })
})

describe('GET /api/admin/ads-summary, /ads-sales y /ads-leads', () => {
  it('el administrador las lee con SU token y la llave pública (nunca la de servicio); el periodo se manda como fechas', async () => {
    expect((await GET(req('ads-summary?from=2026-11-03&to=2026-11-09'))).status).toBe(200)
    expect((await GET(req('ads-sales?month=2026-10'))).status).toBe(200)
    expect((await GET(req('ads-summary'))).status).toBe(200)
    expect(rpc('ads_summary').map((c) => c.body)).toEqual([{ p_from: '2026-11-03', p_to: '2026-11-09' }, { p_from: '2026-11-01', p_to: '2026-11-09' }])
    expect(rpc('ads_sales').map((c) => c.body)).toEqual([{ p_from: '2026-10-01', p_to: '2026-10-31' }])
    expect((await GET(req('ads-leads?from=2026-11-09&to=2026-11-09'))).status).toBe(200)
    expect(rpc('ads_leads').map((c) => c.body)).toEqual([{ p_from: '2026-11-09', p_to: '2026-11-09' }])
    for (const c of dataCalls()) {
      expect(c.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
      expect(c.headers.apikey).toBe('anon')
    }
    expect(JSON.stringify(calls)).not.toContain('"service"')
  })
  it('ventas: cada fila trae el celular de su reserva (para abrir su conversación en Superchat); si no se puede leer, sale sin él', async () => {
    const A = 'a0000000-0000-4000-8000-000000000001'
    const B = 'a0000000-0000-4000-8000-000000000002'
    vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
      calls.push({ url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
      if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
      if (url.endsWith('/rpc/ads_sales')) return new Response(JSON.stringify({ total: 2, rows: [{ id: A, name: 'Ana' }, { id: B, name: 'Luis' }] }), { status: 200 })
      if (url.includes('/rest/v1/bookings?')) return new Response(JSON.stringify([{ id: A, holder_phone: '+573001112233', canal: 'instagram', utm_source: 'instagram' }]), { status: 200 })
      return new Response('{}', { status: 200 })
    })
    const res = (await (await GET(req('ads-sales?month=2026-10'))).json()) as { rows: { id: string; phone: string | null }[] }
    expect(res.rows).toEqual([{ id: A, name: 'Ana', phone: '+573001112233', web_origin: 'instagram' }, { id: B, name: 'Luis', phone: null, web_origin: null }])
    const read = dataCalls().find((c) => c.url.includes('/rest/v1/bookings?'))!
    expect(decodeURIComponent(read.url)).toContain(`id=in.(${A},${B})&select=id,holder_phone`)
    expect(read.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)

    vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
      calls.push({ url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
      if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
      if (url.endsWith('/rpc/ads_sales')) return new Response(JSON.stringify({ total: 1, rows: [{ id: A, name: 'Ana' }] }), { status: 200 })
      return new Response(JSON.stringify({ message: 'boom' }), { status: 500 })
    })
    const res2 = await GET(req('ads-sales?month=2026-10'))
    expect(res2.status).toBe(200)
    expect(((await res2.json()) as { rows: unknown[] }).rows).toEqual([{ id: A, name: 'Ana', phone: null, web_origin: null }])
  })
  it('es solo del administrador: los demás reciben 403 sin llegar a la base, y sin sesión 401', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      for (const route of ['ads-summary', 'ads-sales', 'ads-leads', 'ad-attribution?from=2026-11-01&to=2026-11-09']) expect((await GET(req(route))).status, `${role} ${route}`).toBe(403)
    }
    expect((await GET(req('ads-summary', ''))).status).toBe(401)
    expect(dataCalls()).toHaveLength(0)
  })
  it('el periodo se valida antes de llegar a la base', async () => {
    for (const q of ['from=2026-11-10&to=2026-11-10', 'from=2026-11-03', 'month=2026-13', 'month=2026-11&from=2026-11-01&to=2026-11-09', "from=2026-11-01';drop&to=2026-11-09"])
      for (const route of ['ads-summary', 'ads-sales', 'ads-leads']) expect((await GET(req(`${route}?${q}`))).status, `${route}?${q}`).toBe(400)
    expect(dataCalls()).toHaveLength(0)
  })
  it('devuelve lo que responde la base, sin tocarlo', async () => {
    rpcReply = { sales: { count: 7 }, by_origin: [] }
    expect(await (await GET(req('ads-summary'))).json()).toEqual({ sales: { count: 7 }, by_origin: [] })
  })
  it('no se pueden lanzar por POST (solo lectura)', async () => {
    const r = new Request('https://parasailcartagena.com/api/admin?route=ads-summary', { method: 'POST', headers: { cookie: `mc_at=${USER_TOKEN}`, origin: 'https://parasailcartagena.com', 'x-requested-with': 'parasail-admin' }, body: '{}' })
    const { POST } = await import('./admin.js')
    expect((await POST(r)).status).toBe(404)
    expect(dataCalls()).toHaveLength(0)
  })
})

describe('GET /api/admin/ad-attribution con un rango', () => {
  it('un rango usa ad_attribution_range; un mes (o nada) sigue usando ad_attribution como siempre', async () => {
    await GET(req('ad-attribution?from=2026-11-03&to=2026-11-09'))
    await GET(req('ad-attribution?month=2026-10'))
    await GET(req('ad-attribution'))
    expect(rpc('ad_attribution_range').map((c) => c.body)).toEqual([{ p_from: '2026-11-03', p_to: '2026-11-09' }])
    expect(rpc('ad_attribution').map((c) => c.body)).toEqual([{ p_month: '2026-10-01' }, { p_month: null }])
  })
  it('un rango mal escrito o fuera de los límites no llega a la base', async () => {
    for (const q of ['from=2026-11-10&to=2026-11-10', 'from=2026-11-03', 'from=x&to=y']) expect((await GET(req(`ad-attribution?${q}`))).status, q).toBe(400)
    expect(dataCalls()).toHaveLength(0)
  })
})

describe('base sin actualizar', () => {
  it('si la función aún no existe en la base, las tres rutas dicen «migration_pending» (503), no un error genérico', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('/rest/v1/rpc/app_me')
        ? new Response(JSON.stringify(adminMe))
        : new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.ads_summary(p_from, p_to) in the schema cache' }), { status: 404 }),
    )
    for (const route of ['ads-summary', 'ads-sales', 'ads-leads', 'ad-attribution?from=2026-11-03&to=2026-11-09']) {
      const res = await GET(req(route))
      expect(res.status, route).toBe(503)
      expect(await res.json(), route).toEqual({ error: 'migration_pending' })
    }
  })
})
