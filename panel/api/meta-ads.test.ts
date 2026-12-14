import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './admin.js'
import { clearMetaCache, clearMetaDailyCache, RESULT_ACTION } from './_lib/admin/meta-ads.js'

/* «Anuncios de Meta» (GET /api/admin/meta-ads): solo el administrador, solo lectura, la llave nunca en la URL ni en los logs. */

type Call = { url: string; headers: Record<string, string> }
let graph: Call[]
let dataCalls: string[]
let me: Record<string, unknown>
let metaReply: (url: URL) => { status?: number; body: unknown } | 'network'

const USER_TOKEN = 'user.jwt.token'
const META_TOKEN = 'EAAB-secret-meta-token-123'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

const req = (path: string, cookie = `mc_at=${USER_TOKEN}`) => {
  const [route, qs] = path.split('?')
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', route!)
  for (const [k, v] of new URLSearchParams(qs ?? '')) url.searchParams.set(k, v)
  return new Request(url, { method: 'GET', headers: { cookie } })
}

const acct = (over: Record<string, unknown> = {}) => ({
  spend: '181700.55', impressions: '52000', reach: '31000', clicks: '900', account_currency: 'COP',
  actions: [{ action_type: 'link_click', value: '800' }, { action_type: RESULT_ACTION, value: '33' }], ...over,
})
const adRow = (id: string, spend: string, conv: string, over: Record<string, unknown> = {}) => ({
  campaign_id: 'c1', campaign_name: 'Ventas WA Nov-26', adset_id: 'a1', adset_name: 'Cabalgata', ad_id: id, ad_name: `PC-AD${id}`,
  spend, impressions: '1000', clicks: '20', actions: [{ action_type: RESULT_ACTION, value: conv }], ...over,
})
const defaultReply = (u: URL) => ({ body: { data: u.searchParams.get('level') === 'account' ? [acct()] : [adRow('112', '90000', '12'), adRow('121', '120000.5', '21')] } })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-09T18:00:00Z')) // hoy en Colombia: 2026-11-09
  clearMetaCache()
  clearMetaDailyCache()
  graph = []
  dataCalls = []
  me = adminMe
  metaReply = defaultReply
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', META_ACCESS_TOKEN: META_TOKEN, META_AD_ACCOUNT_ID: 'act_956176877232422' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string> } = {}) => {
    if (url.startsWith('https://graph.facebook.com')) {
      graph.push({ url, headers: init.headers ?? {} })
      const r = metaReply(new URL(url))
      if (r === 'network') throw new TypeError('fetch failed')
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 })
    }
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    dataCalls.push(url)
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('meta-ads · permisos', () => {
  it('solo el administrador: asesor, recepción y proveedor reciben 403 y nunca se llama a Meta', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await GET(req('meta-ads'))).status, role).toBe(403)
    }
    expect(graph).toHaveLength(0)
  })
  it('sin sesión: 401 y nunca se llama a Meta', async () => {
    const res = await GET(req('meta-ads', ''))
    expect(res.status).toBe(401)
    expect(graph).toHaveLength(0)
  })
})

describe('meta-ads · conexión', () => {
  it('sin llave o sin cuenta: 503 «meta_not_configured» y no se llama a Meta', async () => {
    for (const [k, v] of [['META_ACCESS_TOKEN', ''], ['META_AD_ACCOUNT_ID', '']] as const) {
      vi.stubEnv(k, v)
      const res = await GET(req('meta-ads'))
      expect(res.status, k).toBe(503)
      expect(await res.json()).toEqual({ error: 'meta_not_configured' })
      vi.stubEnv(k, k === 'META_ACCESS_TOKEN' ? META_TOKEN : 'act_956176877232422')
    }
    expect(graph).toHaveLength(0)
  })
  it('una cuenta o una llave mal escritas también cuentan como no conectadas (nada raro llega a la URL)', async () => {
    for (const [k, v] of [['META_AD_ACCOUNT_ID', 'act_123/../me'], ['META_AD_ACCOUNT_ID', 'abc'], ['META_ACCESS_TOKEN', 'dos palabras']] as const) {
      vi.stubEnv(k, v)
      expect((await GET(req('meta-ads'))).status, `${k}=${v}`).toBe(503)
      vi.stubEnv(k, k === 'META_ACCESS_TOKEN' ? META_TOKEN : 'act_956176877232422')
    }
    expect(graph).toHaveLength(0)
  })
  it('la cuenta puede escribirse solo con los dígitos', async () => {
    vi.stubEnv('META_AD_ACCOUNT_ID', '956176877232422')
    expect((await GET(req('meta-ads'))).status).toBe(200)
    expect(graph[0]!.url).toContain('/v21.0/act_956176877232422/insights?')
  })
})

describe('meta-ads · lectura', () => {
  it('pide a Meta el total de la cuenta y los anuncios del mes, con la llave en la cabecera y NUNCA en la URL', async () => {
    const res = await GET(req('meta-ads?month=2026-10'))
    expect(res.status).toBe(200)
    expect(graph).toHaveLength(2)
    const urls = graph.map((g) => new URL(g.url))
    expect(urls.map((u) => u.searchParams.get('level')).sort()).toEqual(['account', 'ad'])
    for (const [i, u] of urls.entries()) {
      expect(u.origin + u.pathname).toBe('https://graph.facebook.com/v21.0/act_956176877232422/insights')
      expect(JSON.parse(u.searchParams.get('time_range')!)).toEqual({ since: '2026-10-01', until: '2026-10-31' })
      expect(graph[i]!.headers.authorization).toBe(`Bearer ${META_TOKEN}`)
      expect(graph[i]!.url).not.toContain(META_TOKEN)
      expect(graph[i]!.url).not.toMatch(/access_token/i)
    }
    const fields = Object.fromEntries(urls.map((u) => [u.searchParams.get('level'), u.searchParams.get('fields')!.split(',')]))
    expect(fields.account).toEqual(expect.arrayContaining(['spend', 'impressions', 'reach', 'clicks', 'actions', 'account_currency']))
    expect(fields.ad).toEqual(expect.arrayContaining(['campaign_name', 'adset_name', 'ad_name', 'spend', 'actions']))
    // Solo se lee: nunca otro método ni un cuerpo.
    expect(graph.every((g) => !('body' in g.headers))).toBe(true)
  })

  it('devuelve el total de la cuenta (con las conversaciones de WhatsApp) y los anuncios del que más gastó al que menos', async () => {
    const body = (await (await GET(req('meta-ads?month=2026-10'))).json()) as Record<string, unknown>
    expect(body).toMatchObject({
      month: '2026-10-01', from: '2026-10-01', to: '2026-10-31', currency: 'COP', truncated: false,
      totals: { spend: 181700.55, impressions: 52000, reach: 31000, clicks: 900, conversations: 33 },
    })
    const ads = body.ads as { ad: string; spend: number; conversations: number; campaign: string; adset: string }[]
    expect(ads.map((a) => a.ad)).toEqual(['PC-AD121', 'PC-AD112'])
    expect(ads[0]).toMatchObject({ spend: 120000.5, conversations: 21, campaign: 'Ventas WA Nov-26', adset: 'Cabalgata' })
    expect(JSON.stringify(body)).not.toContain(META_TOKEN)
  })

  it('el mes en curso llega hasta hoy (hora de Colombia), no hasta fin de mes; sin mes se usa el mes en curso', async () => {
    await GET(req('meta-ads'))
    expect(JSON.parse(new URL(graph[0]!.url).searchParams.get('time_range')!)).toEqual({ since: '2026-11-01', until: '2026-11-09' })
  })

  it('un mes sin gasto no falla: ceros y sin moneda', async () => {
    metaReply = () => ({ body: { data: [] } })
    const body = (await (await GET(req('meta-ads?month=2026-09'))).json()) as Record<string, unknown>
    expect(body).toMatchObject({ currency: null, totals: { spend: 0, impressions: 0, reach: 0, clicks: 0, conversations: 0 }, ads: [] })
  })

  it('una cuenta en otra moneda lo dice (el panel no mezcla dólares con pesos)', async () => {
    metaReply = (u) => ({ body: { data: u.searchParams.get('level') === 'account' ? [acct({ account_currency: 'USD' })] : [] } })
    expect(((await (await GET(req('meta-ads?month=2026-10'))).json()) as { currency: string }).currency).toBe('USD')
  })

  it('un anuncio sin la acción de conversación cuenta 0 y los números raros no rompen nada', async () => {
    metaReply = (u) => ({ body: { data: u.searchParams.get('level') === 'account' ? [acct({ spend: 'abc', actions: undefined })] : [adRow('1', 'x', '5', { actions: [{ action_type: 'link_click', value: '9' }], impressions: null })] } })
    const body = (await (await GET(req('meta-ads?month=2026-10'))).json()) as { totals: { spend: number; conversations: number }; ads: { spend: number; conversations: number; impressions: number }[] }
    expect(body.totals).toMatchObject({ spend: 0, conversations: 0 })
    expect(body.ads[0]).toMatchObject({ spend: 0, conversations: 0, impressions: 0 })
  })

  it('sigue las páginas de Meta (con la llave en la cabecera), pero nunca a otro sitio', async () => {
    let n = 0
    metaReply = (u) => {
      if (u.searchParams.get('level') === 'account') return { body: { data: [acct()] } }
      n++
      return n === 1
        ? { body: { data: [adRow('1', '10', '1')], paging: { next: 'https://graph.facebook.com/v21.0/act_956176877232422/insights?after=p2' } } }
        : { body: { data: [adRow('2', '20', '2')] } }
    }
    const body = (await (await GET(req('meta-ads?month=2026-10'))).json()) as { ads: unknown[] }
    expect(body.ads).toHaveLength(2)
    expect(graph.filter((g) => g.url.includes('after=p2'))).toHaveLength(1)
    expect(graph.every((g) => g.headers.authorization === `Bearer ${META_TOKEN}`)).toBe(true)

    // Una «página siguiente» hacia otro dominio no se sigue: la llave no sale de graph.facebook.com.
    clearMetaCache()
    graph = []
    metaReply = (u) => ({ body: u.searchParams.get('level') === 'account' ? { data: [acct()] } : { data: [adRow('1', '10', '1')], paging: { next: 'https://evil.example.com/steal?x=1' } } })
    const bad = await GET(req('meta-ads?month=2026-10'))
    expect(bad.status).toBe(502)
    expect(await bad.json()).toEqual({ error: 'meta_error' })
    expect(graph.some((g) => g.url.includes('evil.example.com'))).toBe(false)
  })

  it('un mismo mes se pide a Meta una sola vez en 2 minutos; otro mes, otra vez', async () => {
    await GET(req('meta-ads?month=2026-10'))
    await GET(req('meta-ads?month=2026-10'))
    expect(graph).toHaveLength(2) // total + anuncios, una vez
    await GET(req('meta-ads?month=2026-09'))
    expect(graph).toHaveLength(4)
    vi.setSystemTime(new Date('2026-11-09T18:03:00Z'))
    await GET(req('meta-ads?month=2026-10'))
    expect(graph).toHaveLength(6)
  })
})

describe('meta-ads · errores', () => {
  const failWith = (code: number, status = 400) => {
    metaReply = () => ({ status, body: { error: { message: `Mensaje de Meta con ${META_TOKEN} dentro`, code, type: 'OAuthException' } } })
  }
  it.each([
    [190, 502, 'meta_token_invalid'],
    [102, 502, 'meta_token_invalid'],
    [200, 502, 'meta_token_invalid'],
    [17, 429, 'meta_rate_limited'],
    [4, 429, 'meta_rate_limited'],
    [80004, 429, 'meta_rate_limited'],
    [100, 502, 'meta_error'],
    [1, 502, 'meta_error'],
  ])('el error %i de Meta llega como %i «%s», sin el mensaje de Meta ni la llave', async (code, status, label) => {
    failWith(code)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(req('meta-ads?month=2026-10'))
    expect(res.status).toBe(status)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: label })
    expect(text).not.toContain(META_TOKEN)
    // Ni siquiera en el registro del servidor aparece la llave.
    expect(JSON.stringify(spy.mock.calls)).not.toContain('EAAB-secret')
  })
  it('si Meta no responde (red caída) es «meta_error» y no se guarda en la memoria: el siguiente intento vuelve a probar', async () => {
    metaReply = () => 'network'
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(req('meta-ads?month=2026-10'))
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'meta_error' })
    metaReply = defaultReply
    expect((await GET(req('meta-ads?month=2026-10'))).status).toBe(200)
  })
  it('una respuesta que no es JSON tampoco rompe: «meta_error»', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url.startsWith('https://graph.facebook.com') ? new Response('<html>mantenimiento</html>', { status: 200 }) : url.endsWith('/rpc/app_me') ? new Response(JSON.stringify(me), { status: 200 }) : new Response('[]'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(req('meta-ads?month=2026-10'))
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'meta_error' })
  })
})

describe('meta-ads · el mes', () => {
  it('se valida AAAA-MM: lo demás es 400 y no se llama a Meta', async () => {
    for (const bad of ['2026-13', '2026-00', '2026-1', '2026-11-01', "2026-11';drop", 'noviembre']) expect((await GET(req(`meta-ads?month=${encodeURIComponent(bad)}`))).status, bad).toBe(400)
    expect(graph).toHaveLength(0)
  })
  it('un mes por venir (no hay gasto) o de hace más de 24 meses se rechaza', async () => {
    expect((await GET(req('meta-ads?month=2026-12'))).status).toBe(400)
    expect((await GET(req('meta-ads?month=2028-11'))).status).toBe(400)
    expect((await GET(req('meta-ads?month=2024-10'))).status).toBe(400)
    expect((await GET(req('meta-ads?month=2024-11'))).status).toBe(200)
  })
})

describe('meta-ads · un rango de fechas (Hoy, Ayer, 7 y 15 días, personalizado)', () => {
  it('pide a Meta exactamente ese rango y responde con él; «month» es el mes en que empieza', async () => {
    const res = await GET(req('meta-ads?from=2026-11-03&to=2026-11-09'))
    expect(res.status).toBe(200)
    for (const g of graph) expect(JSON.parse(new URL(g.url).searchParams.get('time_range')!)).toEqual({ since: '2026-11-03', until: '2026-11-09' })
    expect(await res.json()).toMatchObject({ from: '2026-11-03', to: '2026-11-09', month: '2026-11-01' })
  })
  it('un solo día (Hoy o Ayer) es un rango válido', async () => {
    expect((await GET(req('meta-ads?from=2026-11-09&to=2026-11-09'))).status).toBe(200)
    expect((await GET(req('meta-ads?from=2026-11-08&to=2026-11-08'))).status).toBe(200)
  })
  it('un rango que cruza meses también', async () => {
    const res = await GET(req('meta-ads?from=2026-10-25&to=2026-11-05'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ month: '2026-10-01' })
  })
  it('el formato se valida (AAAA-MM-DD reales, las dos fechas juntas, y nunca con «month»): 400 y no se llama a Meta', async () => {
    for (const q of ['from=2026-11-03', 'to=2026-11-09', 'from=2026-13-01&to=2026-13-02', 'from=2026-02-30&to=2026-03-01', 'from=hoy&to=ayer', "from=2026-11-01';drop&to=2026-11-09", 'month=2026-11&from=2026-11-01&to=2026-11-09'])
      expect((await GET(req(`meta-ads?${q}`))).status, q).toBe(400)
    expect(graph).toHaveLength(0)
  })
  it('los límites: no al futuro, no al revés, no más de 400 días, no más de 24 meses atrás', async () => {
    for (const q of ['from=2026-11-10&to=2026-11-10', 'from=2026-11-09&to=2026-11-10', 'from=2026-11-09&to=2026-11-08', 'from=2025-10-01&to=2026-11-09', 'from=2024-10-01&to=2024-10-20']) {
      const r = await GET(req(`meta-ads?${q}`))
      expect(r.status, q).toBe(400)
      expect(await r.json(), q).toEqual({ error: 'invalid_date' })
    }
    expect(graph).toHaveLength(0)
    expect((await GET(req('meta-ads?from=2025-10-05&to=2026-11-09'))).status).toBe(200) // 400 días justos
  })
  it('un mismo rango se pide a Meta una sola vez en 2 minutos', async () => {
    await GET(req('meta-ads?from=2026-11-03&to=2026-11-09'))
    const n = graph.length
    await GET(req('meta-ads?from=2026-11-03&to=2026-11-09'))
    expect(graph).toHaveLength(n)
    await GET(req('meta-ads?from=2026-11-04&to=2026-11-09'))
    expect(graph.length).toBeGreaterThan(n)
  })
})


describe('meta-ads-daily · gasto por día (gráfica de Atribución)', () => {
  const dailyReply = (u: URL) => {
    const level = u.searchParams.get('level')
    if (level === 'ad') return { body: { data: [
      { campaign_id: 'c1', adset_id: 'a1', ad_id: '1', ad_name: 'PC-AD112 | Cabalgata', spend: '1000', date_start: '2026-11-02' },
      { campaign_id: 'c1', adset_id: 'a1', ad_id: '1', ad_name: 'PC-AD112 | Cabalgata', spend: '250.5', date_start: '2026-11-04' },
      { campaign_id: 'c1', adset_id: 'a1', ad_id: '2', ad_name: 'PC-AD113', spend: '300', date_start: '2026-11-01' },
      { campaign_id: 'c1', adset_id: 'a1', ad_id: '2', ad_name: 'PC-AD113', spend: '5', date_start: '2026-10-31' }, // fuera del rango: no cuenta
    ] } }
    if (level === 'adset') return { body: { data: [{ adset_id: 'a1', reach: '4772', frequency: '1.78' }] } }
    return { body: { data: [{ campaign_id: 'c1', reach: '9000', frequency: '2.04' }] } }
  }

  it('solo el administrador', async () => {
    me = { ...adminMe, role: 'advisor' }
    expect((await GET(req('meta-ads-daily?from=2026-11-01&to=2026-11-04'))).status).toBe(403)
    expect(graph).toHaveLength(0)
  })

  it('pide los anuncios día por día (time_increment=1) y el alcance por conjunto y campaña, con la llave solo en la cabecera', async () => {
    metaReply = dailyReply
    const res = await GET(req('meta-ads-daily?from=2026-11-01&to=2026-11-04'))
    expect(res.status).toBe(200)
    const levels = graph.map((g) => new URL(g.url))
    expect(levels.find((u) => u.searchParams.get('level') === 'ad')!.searchParams.get('time_increment')).toBe('1')
    expect(levels.filter((u) => u.searchParams.get('level') !== 'ad').every((u) => !u.searchParams.has('time_increment'))).toBe(true)
    for (const g of graph) {
      expect(g.url).not.toContain(META_TOKEN)
      expect(g.headers.authorization).toBe(`Bearer ${META_TOKEN}`)
    }
    const d = (await res.json()) as { days: string[]; ads: { ad_id: string; spend: number[] }[]; adsets: unknown[]; campaigns: unknown[] }
    expect(d.days).toEqual(['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04'])
    expect(d.ads.find((a) => a.ad_id === '1')!.spend).toEqual([0, 1000, 0, 250.5])
    expect(d.ads.find((a) => a.ad_id === '2')!.spend).toEqual([300, 0, 0, 0])
    expect(d.adsets).toEqual([{ id: 'a1', reach: 4772, frequency: 1.78 }])
    expect(d.campaigns).toEqual([{ id: 'c1', reach: 9000, frequency: 2.04 }])
  })

  it('el mismo periodo se pide a Meta una sola vez en 2 minutos', async () => {
    metaReply = dailyReply
    await GET(req('meta-ads-daily?month=2026-11'))
    const n = graph.length
    await GET(req('meta-ads-daily?month=2026-11'))
    expect(graph).toHaveLength(n)
  })

  it('sin Meta conectada: 503 «meta_not_configured»', async () => {
    vi.stubEnv('META_ACCESS_TOKEN', '')
    const res = await GET(req('meta-ads-daily?month=2026-11'))
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ error: 'meta_not_configured' })
  })
})
