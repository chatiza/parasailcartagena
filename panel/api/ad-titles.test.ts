import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* «Título del anuncio → código»: lectura de los anuncios de Meta (solo lectura) y guardado en ads_title_codes; y su uso en «Sincronizar ahora» y la tarea programada. */

const syncLeads = vi.fn()
vi.mock('./_lib/leads-sync.js', () => ({ syncLeads: (...a: unknown[]) => syncLeads(...a) }))

import { POST } from './admin.js'
import { GET as cron } from './leads-sync.js'
import { clearTitleSyncCache, syncTitleCodes, syncTitleCodesSafely } from './_lib/admin/ad-titles.js'
import { titleKey } from '../src/lib/adTitles'

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let graphPages: Record<string, unknown>[]
let graphFail: ((url: string) => { status: number; body: unknown } | null) | null
let graphHang: boolean
let stored: Map<string, Record<string, unknown>>
let dbFail: Response | null

const USER_TOKEN = 'user.jwt.token'
const META_TOKEN = 'EAAB-secret-meta-token-123'
const CRON = 'cron-secret-xyz'
const HASH = '246a2f79fca313cb8970d20d1bb2a844'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

const metaAd = (name: string, title: string, extra: Record<string, unknown> = {}) => ({ id: '1', name, creative: { name: `${title} 2026-11-04-${HASH}`, ...extra } })
const ADS = [
  metaAd('PC-AD132 | Velero | Amanecer | P6', '🌄 Velero amanecer · Cartagena $150.000'),
  metaAd('PC-AD131 | Velero | Tres horas | P5', '⛵ Velero 3 horas · Cartagena $150.000'),
  metaAd('PC-AD122 | Paddle | Drone | P4', '🎥 Paddle con drone · Cartagena $210.000'),
  metaAd('PC-AD121 | Paddle | Seguridad | P3', '🦺 Paddle nocturno Cartagena · $210.000'),
  metaAd('PC-AD112 | Cabalgata | Ingreso al mar | P2', '🌅 Al mar a caballo · Cartagena $130.000'),
  metaAd('PC-AD111 | Cabalgata | Recuerdo | P1', '📸 Cabalgata Cartagena · $130.000 p/p'),
  metaAd('PC-TR01 | Club de playa | Video', '🏖 Club de playa San Luis · Entrada libre'),
]

const req = (path: string, init: { method?: string; csrf?: boolean } = {}) => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', path)
  const headers: Record<string, string> = { cookie: `mc_at=${USER_TOKEN}`, 'content-type': 'application/json' }
  if (init.method === 'POST') {
    if (init.csrf !== false) headers['x-requested-with'] = 'parasail-admin'
    headers.origin = 'https://parasailcartagena.com'
  }
  return new Request(url, { method: init.method ?? 'GET', headers, body: init.method === 'POST' ? '{}' : undefined })
}
const graph = () => calls.filter((c) => c.url.startsWith('https://graph.facebook.com'))
const saves = () => calls.filter((c) => c.method === 'POST' && c.url.includes('/rest/v1/ads_title_codes'))
const rows = () => saves().flatMap((c) => c.body as { title_key: string; title: string; code: string | null }[])
const codeOf = (title: string) => rows().find((r) => r.title_key === titleKey(title))?.code

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-09T18:00:00Z'))
  clearTitleSyncCache()
  syncLeads.mockReset()
  syncLeads.mockResolvedValue({ pages: 1, seen: 1, ours: 1, saved: 1, reviewed: 0, changed: 0, titled: 0, done: true, ms: 5 })
  calls = []
  graphPages = [{ data: ADS }]
  graphFail = null
  graphHang = false
  stored = new Map()
  dbFail = null
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', META_ACCESS_TOKEN: META_TOKEN, META_AD_ACCOUNT_ID: 'act_956176877232422', CRON_SECRET: CRON })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.startsWith('https://graph.facebook.com')) {
      if (graphHang) return new Promise<Response>(() => undefined)
      const failed = graphFail?.(url)
      if (failed) return new Response(JSON.stringify(failed.body), { status: failed.status })
      const after = new URL(url).searchParams.get('after')
      return new Response(JSON.stringify(graphPages[after ? Number(after.slice(1)) : 0] ?? { data: [] }), { status: 200 })
    }
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(adminMe), { status: 200 })
    if (url.includes('/rest/v1/ads_title_codes')) {
      if (dbFail) return dbFail
      for (const r of JSON.parse(init.body ?? '[]') as Record<string, unknown>[]) stored.set(r.title_key as string, r)
      return new Response(null, { status: 201 })
    }
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('syncTitleCodes · lee los anuncios de Meta y guarda «título → código»', () => {
  it('cada anuncio de venta con título queda con su código; los de tráfico a Instagram no cuentan', async () => {
    expect(await syncTitleCodes()).toEqual({ ads: 6, titles: 6, ambiguous: 0 })
    expect(rows()).toHaveLength(6)
    expect(codeOf('Velero amanecer · Cartagena $150.000')).toBe('PC-AD132')
    expect(codeOf('🌅 Al mar a caballo · Cartagena $130.000')).toBe('PC-AD112')
    expect(codeOf('🎥 Paddle con drone · Cartagena $210.000')).toBe('PC-AD122')
    expect(codeOf('🦺 Paddle nocturno Cartagena · $210.000')).toBe('PC-AD121')
    expect(rows().some((r) => r.title.includes('Club de playa'))).toBe(false)
  })

  it('pide a Meta los anuncios con su creativo, solo lectura (GET), y la llave viaja en la cabecera y nunca en la URL', async () => {
    await syncTitleCodes()
    const g = graph()
    expect(g).toHaveLength(1)
    expect(g[0]!.method).toBe('GET')
    expect(g[0]!.url).toContain('/act_956176877232422/ads?')
    expect(decodeURIComponent(g[0]!.url)).toContain('creative{name,title,asset_feed_spec{titles}}')
    expect(g[0]!.headers.authorization).toBe(`Bearer ${META_TOKEN}`)
    expect(g[0]!.url).not.toContain(META_TOKEN)
    expect(calls.every((c) => !c.url.includes('access_token'))).toBe(true)
  })

  it('guarda con la llave de servicio y «combinar duplicados»: volver a leer actualiza, no duplica', async () => {
    await syncTitleCodes()
    const post = saves()[0]!
    expect(post.url).toContain('on_conflict=title_key')
    expect(post.headers.prefer).toBe('resolution=merge-duplicates')
    expect(post.headers.authorization).toBe('Bearer service')
    expect(stored.size).toBe(6)
    clearTitleSyncCache()
    await syncTitleCodes()
    expect(stored.size).toBe(6)
  })

  it('dos anuncios con el mismo título: se guarda con código nulo (no se adivina)', async () => {
    graphPages = [{ data: [...ADS, metaAd('PC-AD133 | Velero | Amanecer | P7', '🌄 Velero amanecer · Cartagena $150.000')] }]
    expect(await syncTitleCodes()).toMatchObject({ ambiguous: 1 })
    expect(codeOf('Velero amanecer · Cartagena $150.000')).toBeNull()
    expect(codeOf('⛵ Velero 3 horas · Cartagena $150.000')).toBe('PC-AD131')
  })

  it('usa también los títulos del texto dinámico del anuncio', async () => {
    graphPages = [{ data: [{ name: 'PC-AD141 | Otro | Texto dinámico', creative: { name: 'sin sufijo', asset_feed_spec: { titles: [{ text: '🚤 Lancha privada · Cartagena $300.000' }] } } }] }]
    await syncTitleCodes()
    expect(codeOf('Lancha privada · Cartagena $300.000')).toBe('PC-AD141')
  })

  it('el texto de Meta no es de fiar: se limpia antes de guardarse', async () => {
    graphPages = [{ data: [metaAd('PC-AD132 | Velero | Amanecer | P6', '🌄 Velero\n amanecer\u0000 · Cartagena $150.000')] }]
    await syncTitleCodes()
    expect(rows()[0]!.title).toBe('🌄 Velero amanecer · Cartagena $150.000')
  })

  it('sin anuncios de venta con título, no escribe nada', async () => {
    graphPages = [{ data: [metaAd('PC-TR01 | Club de playa | Video', '🏖 Club de playa San Luis · Entrada libre'), { name: 'Sin código', creative: null }] }]
    expect(await syncTitleCodes()).toEqual({ ads: 0, titles: 0, ambiguous: 0 })
    expect(saves()).toHaveLength(0)
  })

  it('sigue las páginas de Meta, pero nunca a otro sitio', async () => {
    graphPages = [{ data: ADS.slice(0, 3), paging: { next: 'https://graph.facebook.com/v21.0/act_1/ads?after=p1' } }, { data: ADS.slice(3) }]
    expect(await syncTitleCodes()).toMatchObject({ ads: 6, titles: 6 })
    expect(graph()).toHaveLength(2)
    expect(graph()[1]!.headers.authorization).toBe(`Bearer ${META_TOKEN}`)
    clearTitleSyncCache()
    calls = []
    graphPages = [{ data: ADS, paging: { next: 'https://evil.example.com/steal' } }]
    await expect(syncTitleCodes()).rejects.toMatchObject({ code: 'meta_error' })
    expect(calls.some((c) => c.url.includes('evil.example.com'))).toBe(false)
    expect(saves()).toHaveLength(0)
  })

  it('con más páginas de las que se leen, no guarda un mapa incompleto (un título compartido parecería único)', async () => {
    graphPages = Array.from({ length: 12 }, (_, i) => ({ data: [ADS[i % 6]], paging: { next: `https://graph.facebook.com/v21.0/act_1/ads?after=p${i + 1}` } }))
    await expect(syncTitleCodes()).rejects.toMatchObject({ code: 'meta_error' })
    expect(saves()).toHaveLength(0)
  })

  it('si Meta rechaza el texto dinámico, reintenta una vez solo con el título y el nombre del creativo', async () => {
    graphFail = (url) => (decodeURIComponent(url).includes('asset_feed_spec') ? { status: 400, body: { error: { message: '(#100) campo', code: 100 } } } : null)
    expect(await syncTitleCodes()).toMatchObject({ ads: 6 })
    expect(graph()).toHaveLength(2)
    expect(decodeURIComponent(graph()[1]!.url)).toContain('creative{name,title}')
    expect(decodeURIComponent(graph()[1]!.url)).not.toContain('asset_feed_spec')
  })

  it('una llave inválida no se reintenta y llega como código estable, sin la llave', async () => {
    graphFail = () => ({ status: 400, body: { error: { message: `Invalid OAuth token ${META_TOKEN}`, code: 190 } } })
    await expect(syncTitleCodes()).rejects.toMatchObject({ code: 'meta_token_invalid' })
    expect(graph()).toHaveLength(1)
  })

  it('no vuelve a leer Meta antes de 5 minutos (cada pulsación del botón y cada hora lo piden), y después sí', async () => {
    const first = await syncTitleCodes()
    calls = []
    expect(await syncTitleCodes()).toEqual(first)
    expect(graph()).toHaveLength(0)
    vi.setSystemTime(new Date('2026-11-09T18:06:00Z'))
    await syncTitleCodes()
    expect(graph()).toHaveLength(1)
  })
})

describe('syncTitleCodesSafely · un extra que nunca rompe la sincronización de clientes', () => {
  it('con éxito devuelve los conteos', async () => {
    expect(await syncTitleCodesSafely()).toEqual({ ads: 6, titles: 6, ambiguous: 0 })
  })

  it('sin la llave de Meta: código estable y no se llama a Meta', async () => {
    vi.stubEnv('META_ACCESS_TOKEN', '')
    expect(await syncTitleCodesSafely()).toEqual({ error: 'meta_not_configured' })
    expect(graph()).toHaveLength(0)
  })

  it('si la tabla aún no existe en la base: «migration_pending»', async () => {
    dbFail = new Response(JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.ads_title_codes'" }), { status: 404 })
    expect(await syncTitleCodesSafely()).toEqual({ error: 'migration_pending' })
  })

  it('un fallo de Meta llega como código, sin su texto ni la llave', async () => {
    graphFail = () => ({ status: 400, body: { error: { message: `Invalid OAuth token ${META_TOKEN}`, code: 190 } } })
    const r = await syncTitleCodesSafely()
    expect(r).toEqual({ error: 'meta_token_invalid' })
    expect(JSON.stringify(r)).not.toContain(META_TOKEN)
  })

  it('si Meta no responde, no espera más del tiempo dado', async () => {
    vi.useRealTimers()
    graphHang = true
    const t0 = Date.now()
    expect(await syncTitleCodesSafely(50)).toEqual({ error: 'titles_timeout' })
    expect(Date.now() - t0).toBeLessThan(2_000)
  })

  it('un error que no se esperaba llega como «titles_failed»', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('boom')
    })
    expect(await syncTitleCodesSafely()).toMatchObject({ error: expect.stringMatching(/^(titles_failed|meta_error)$/) })
  })
})

describe('dónde se usa', () => {
  it('«Sincronizar ahora» primero lee los títulos y luego sincroniza a los clientes; la respuesta trae ambos resultados', async () => {
    const order: string[] = []
    syncLeads.mockImplementation(async () => {
      order.push('clientes')
      return { pages: 1, seen: 1, ours: 1, saved: 1, reviewed: 0, changed: 0, titled: 3, done: true, ms: 5 }
    })
    const orig = globalThis.fetch
    vi.stubGlobal('fetch', async (u: string, i: never) => {
      if (String(u).startsWith('https://graph.facebook.com')) order.push('titulos')
      return orig(u as never, i)
    })
    const res = await POST(req('leads-sync/run', { method: 'POST' }))
    expect(res.status).toBe(200)
    expect(order).toEqual(['titulos', 'clientes'])
    expect(await res.json()).toMatchObject({ titled: 3, titles: { ads: 6, titles: 6, ambiguous: 0 } })
  })

  it('si los títulos fallan, los clientes se sincronizan igual y la respuesta lo dice', async () => {
    graphFail = () => ({ status: 400, body: { error: { message: 'x', code: 190 } } })
    const res = await POST(req('leads-sync/run', { method: 'POST' }))
    expect(res.status).toBe(200)
    expect(syncLeads).toHaveBeenCalledTimes(1)
    expect(await res.json()).toMatchObject({ saved: 1, titles: { error: 'meta_token_invalid' } })
  })

  it('la tarea programada hace lo mismo (títulos de Meta primero, luego los clientes) y lo informa', async () => {
    const res = await cron(new Request('https://parasailcartagena.com/api/leads-sync', { headers: { authorization: `Bearer ${CRON}` } }))
    expect(res.status).toBe(200)
    expect(syncLeads).toHaveBeenCalledTimes(1)
    expect(await res.json()).toMatchObject({ titles: { ads: 6, titles: 6, ambiguous: 0 } })
  })

  it('solo el administrador puede lanzar la sincronización, y sin la cabecera anti-CSRF no corre nada', async () => {
    expect((await POST(req('leads-sync/run', { method: 'POST', csrf: false }))).status).toBe(403)
    expect(graph()).toHaveLength(0)
    expect(syncLeads).not.toHaveBeenCalled()
  })
})
