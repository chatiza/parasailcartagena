import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './admin.js'
import { channelOf } from './_lib/admin/channels.js'

/* «Anuncios → Canales web»: GET /api/admin/ads-channels. Solo el administrador, con SU token; solo lee las reservas web del periodo. */

type Call = { url: string; headers: Record<string, string> }
let calls: Call[]
let me: Record<string, unknown>
let rows: unknown[]

const USER_TOKEN = 'user.jwt.token'
const req = (qs: string) => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', 'ads-channels')
  for (const [k, v] of new URLSearchParams(qs)) url.searchParams.set(k, v)
  return new Request(url, { method: 'GET', headers: { cookie: `mc_at=${USER_TOKEN}` } })
}
const base = { total_cop: 0, discount_cop: 0, canal: null, utm_source: null, utm_medium: null, utm_campaign: null, gclid: null, fbclid: null, referrer: null, origen: null, ref: null, landing: null }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-27T18:00:00Z'))
  calls = []
  me = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
  rows = []
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string> } = {}) => {
    calls.push({ url, headers: init.headers ?? {} })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    return new Response(JSON.stringify(rows), { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('GET /api/admin/ads-channels', () => {
  it('agrupa las ventas web por canal y por página de entrada', async () => {
    rows = [
      { ...base, total_cop: 300_000, discount_cop: 0, canal: 'google_organico', landing: '/cabalgata' },
      { ...base, total_cop: 200_000, discount_cop: 20_000, canal: 'instagram', landing: '/' },
      { ...base, total_cop: 100_000, canal: 'google_organico', landing: '/cabalgata' },
      { ...base, total_cop: 50_000 },
    ]
    const res = await GET(req('month=2026-11'))
    expect(res.status).toBe(200)
    const d = (await res.json()) as { total: unknown; by_channel: unknown[]; by_landing: unknown[] }
    expect(d.total).toEqual({ sales: 4, revenue_cop: 630_000 })
    expect(d.by_channel).toEqual([
      { channel: 'google_organico', sales: 2, revenue_cop: 400_000 },
      { channel: 'instagram', sales: 1, revenue_cop: 180_000 },
      { channel: 'sin_rastreo', sales: 1, revenue_cop: 50_000 },
    ])
    expect(d.by_landing).toEqual([{ landing: '/cabalgata', sales: 2, revenue_cop: 400_000 }, { landing: '/', sales: 1, revenue_cop: 180_000 }])
    const read = calls.find((c) => c.url.includes('/rest/v1/bookings?'))!
    const u = decodeURIComponent(read.url)
    expect(u).toContain('sale_channel=eq.web')
    expect(u).toContain('created_at=gte.2026-11-01T05:00:00.000Z')
    // El mes en curso llega hasta hoy (27 de noviembre).
    expect(u).toContain('created_at=lt.2026-11-28T05:00:00.000Z')
    expect(read.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
  })

  it('solo el administrador', async () => {
    me = { id: 'u2', role: 'advisor', full_name: 'Asesor', provider_id: null, provider_name: null }
    expect((await GET(req('month=2026-11'))).status).toBe(403)
    expect(calls.some((c) => c.url.includes('/rest/v1/bookings?'))).toBe(false)
  })
})

describe('canal de una reserva web vieja', () => {
  it('se deduce de sus UTM o clics; sin nada, «sin_rastreo»', () => {
    expect(channelOf({ ...base, gclid: 'x' })).toBe('google_ads')
    expect(channelOf({ ...base, utm_source: 'facebook', utm_medium: 'paid' })).toBe('meta_ads')
    expect(channelOf({ ...base })).toBe('sin_rastreo')
    expect(channelOf({ ...base, canal: 'google_ficha' })).toBe('google_ficha')
  })
})
