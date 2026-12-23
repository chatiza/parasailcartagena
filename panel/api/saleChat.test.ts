import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './admin.js'
import { saleConversation } from './_lib/admin/saleChat.js'
import type { SuperchatConversation } from './_lib/superchat.js'

/*
 * Anuncios → Ventas: GET /api/admin/ads-sale-chat/<reserva> abre DIRECTO la conversación del cliente en Superchat. Las ventas pagadas pasan al
 * buzón de ventas (SUPERCHAT_WEB_INBOX_ID; sin configurar no hay buzón de ventas), así que se busca allá; si no, se cae al enlace por celular.
 */

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let me: Record<string, unknown>
let booking: { holder_phone: string | null; holder_name: string | null }[]
let contacts: unknown
let convs: unknown

const USER_TOKEN = 'user.jwt.token'
const BOOKING = 'a0000000-0000-4000-8000-000000000001'
const WEB_INBOX = 'ib_VENTAS_PARASAIL'
const SC = 'https://api.superchat.com/v1.0'
const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

const req = (route: string, cookie = `mc_at=${USER_TOKEN}`) =>
  new Request(`https://parasailcartagena.com/api/admin?route=${encodeURIComponent(route)}`, { method: 'GET', headers: { cookie } })
const open = (id = BOOKING) => GET(req(`ads-sale-chat/${id}`))
const scCalls = () => calls.filter((c) => c.url.startsWith(SC))
const dataCalls = () => calls.filter((c) => c.url.includes('/rest/v1/') && !c.url.endsWith('/rpc/app_me'))
const reply = (v: unknown) => (v instanceof Response ? v : new Response(JSON.stringify(v), { status: 200 }))

beforeEach(() => {
  calls = []
  me = adminMe
  booking = [{ holder_phone: '+57 300 111 2233', holder_name: 'Fabián Cruz' }]
  contacts = { results: [{ id: 'ct_fabian' }] }
  convs = {
    results: [
      { id: 'cv_otramarca', status: 'open', channel: { id: 'mc_otra' }, inbox: { id: 'ib_otra' } },
      { id: 'cv_pauta', status: 'open', channel: { id: 'mc_parasail' }, inbox: { id: 'ib_PAUTA' } },
      { id: 'cv_ventas', status: 'done', channel: { id: 'mc_parasail' }, inbox: { id: WEB_INBOX } },
    ],
  }
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc-key', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SUPERCHAT_WEB_INBOX_ID: WEB_INBOX })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/rest/v1/rpc/app_me')) return reply(me)
    if (url.includes('/rest/v1/bookings?')) return reply(booking)
    if (url.startsWith(`${SC}/contacts/search`)) return reply(contacts)
    if (url.startsWith(`${SC}/contacts/ct_fabian/conversations`)) return reply(convs)
    return new Response('{}', { status: 404 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('GET /api/admin/ads-sale-chat/<reserva>', () => {
  it('lleva directo a la conversación del cliente que está en el buzón de ventas (aunque tenga otras en otros buzones o marcas)', async () => {
    const res = await open()
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://app.superchat.de/inbox/cv_ventas')
    expect(res.headers.get('cache-control')).toBe('no-store')
    // La reserva se lee con la sesión de quien mira; el contacto se busca por su celular en formato internacional.
    const read = dataCalls().find((c) => c.url.includes('/rest/v1/bookings?'))!
    expect(decodeURIComponent(read.url)).toContain(`id=eq.${BOOKING}&select=holder_phone,holder_name`)
    expect(read.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(scCalls()[0]!.body).toEqual({ query: { value: [{ field: 'phone', operator: '=', value: '+573001112233' }] } })
    // Solo lee Superchat: nada se envía ni se mueve.
    expect(scCalls().filter((c) => c.method !== 'GET' && !c.url.includes('/contacts/search'))).toEqual([])
  })

  it('un celular colombiano guardado sin indicativo se busca con el +57', async () => {
    booking = [{ holder_phone: '3001112233', holder_name: 'Fabian Cruz' }]
    await open()
    expect(scCalls()[0]!.body).toMatchObject({ query: { value: [{ value: '+573001112233' }] } })
  })

  it('el buzón se puede cambiar con SUPERCHAT_WEB_INBOX_ID', async () => {
    vi.stubEnv('SUPERCHAT_WEB_INBOX_ID', 'ib_PAUTA')
    expect((await open()).headers.get('location')).toBe('https://app.superchat.de/inbox/cv_pauta')
  })

  it('sin SUPERCHAT_WEB_INBOX_ID (sin buzón de ventas) abre la conversación abierta del canal de Parasail Cartagena', async () => {
    vi.stubEnv('SUPERCHAT_WEB_INBOX_ID', '')
    expect((await open()).headers.get('location')).toBe('https://app.superchat.de/inbox/cv_pauta')
  })

  it('si no tiene conversación en el buzón de ventas, abre la del canal de Parasail Cartagena (nunca la de otra marca)', async () => {
    convs = { results: [{ id: 'cv_otramarca', status: 'open', channel: { id: 'mc_otra' } }, { id: 'cv_pauta', status: 'open', channel: { id: 'mc_parasail' }, inbox: { id: 'ib_pauta' } }] }
    expect((await open()).headers.get('location')).toBe('https://app.superchat.de/inbox/cv_pauta')
  })

  it('si Superchat no lo encuentra o falla, cae al enlace por celular de siempre (el botón nunca queda muerto)', async () => {
    const fallback = 'https://app.superchat.de/inbox/find/?wa=573001112233&firstname=Fabian&lastname=Cruz'
    contacts = { results: [] }
    expect((await open()).headers.get('location')).toBe(fallback)
    contacts = new Response('{}', { status: 429 })
    expect((await open()).headers.get('location')).toBe(fallback)
    contacts = { results: [{ id: 'ct_fabian' }] }
    convs = new Response('{}', { status: 500 })
    expect((await open()).headers.get('location')).toBe(fallback)
    convs = { results: [{ id: 'cv_spam', status: 'spam', channel: { id: 'mc_parasail' }, inbox: { id: WEB_INBOX } }] }
    expect((await open()).headers.get('location')).toBe(fallback)
    // Sin la llave de Superchat ni siquiera lo intenta.
    vi.stubEnv('SUPERCHAT_API_KEY', '')
    calls = []
    expect((await open()).headers.get('location')).toBe(fallback)
    expect(scCalls()).toEqual([])
  })

  it('es solo del administrador; una reserva inválida, inexistente o sin celular no redirige a ninguna parte', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await open()).status, role).toBe(403)
    }
    expect((await GET(req(`ads-sale-chat/${BOOKING}`, ''))).status).toBe(401)
    expect(dataCalls()).toHaveLength(0)
    me = adminMe
    expect((await open('no-es-uuid')).status).toBe(400)
    booking = []
    expect((await open()).status).toBe(404)
    booking = [{ holder_phone: null, holder_name: 'Sin Celular' }]
    expect((await open()).status).toBe(404)
    expect(scCalls()).toEqual([])
  })
})

describe('POST /api/admin/chat-open (el botón de WhatsApp del panel)', () => {
  const ask = (body: unknown, cookie = `mc_at=${USER_TOKEN}`) =>
    POST(new Request('https://parasailcartagena.com/api/admin?route=chat-open', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com' },
      body: JSON.stringify(body),
    }))
  const FIND = 'https://app.superchat.de/inbox/find/?wa=573001112233&firstname=Fabian&lastname=Cruz'
  const answer = async (body: unknown = { phone: '3001112233', name: 'Fabián Cruz' }) => {
    const res = await ask(body)
    return { status: res.status, ...((await res.json()) as { url?: string; match?: string; error?: string }) }
  }

  it('lleva a SU conversación en el canal de Parasail Cartagena (la abierta), aunque tenga chats de otra marca', async () => {
    expect(await answer()).toEqual({ status: 200, url: 'https://app.superchat.de/inbox/cv_pauta', match: 'empresa' })
    expect(scCalls()[0]!.body).toEqual({ query: { value: [{ field: 'phone', operator: '=', value: '+573001112233' }] } })
    // Solo lee Superchat: nada se envía ni se mueve.
    expect(scCalls().filter((c) => c.method !== 'GET' && !c.url.includes('/contacts/search'))).toEqual([])
  })

  it('los asesores también (es su botón de cada día)', async () => {
    me = { ...adminMe, role: 'advisor' }
    expect((await answer()).match).toBe('empresa')
  })

  it('si solo tiene chats de OTRA marca, lo dice (el enlace por celular abriría ese)', async () => {
    convs = { results: [{ id: 'cv_otramarca', status: 'open', channel: { id: 'mc_otra' } }] }
    expect(await answer()).toEqual({ status: 200, url: FIND, match: 'other' })
  })

  it('sin contacto o sin conversaciones (fuera de spam), el enlace por celular la empieza', async () => {
    contacts = { results: [] }
    expect(await answer()).toEqual({ status: 200, url: FIND, match: 'new' })
    contacts = { results: [{ id: 'ct_fabian' }] }
    convs = { results: [{ id: 'cv_spam', status: 'spam', channel: { id: 'mc_otra' } }] }
    expect(await answer()).toEqual({ status: 200, url: FIND, match: 'new' })
  })

  it('si Superchat falla o no está configurado, el enlace por celular de siempre (el botón nunca queda muerto)', async () => {
    contacts = new Response('{}', { status: 429 })
    expect(await answer()).toEqual({ status: 200, url: FIND, match: 'unknown' })
    contacts = { results: [{ id: 'ct_fabian' }] }
    convs = new Response('{}', { status: 500 })
    expect(await answer()).toEqual({ status: 200, url: FIND, match: 'unknown' })
    vi.stubEnv('SUPERCHAT_CHANNEL_ID', '')
    calls = []
    expect(await answer()).toEqual({ status: 200, url: FIND, match: 'unknown' })
    expect(scCalls()).toEqual([])
  })

  it('cliente con solo usuario de WhatsApp: su conversación sale de su cotización, potencial o reserva', async () => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (/\/rest\/v1\/(quotes|prospects)\?/.test(url) && !url.includes('wa_handle_id=eq.')) return reply([{ phone: '', wa_handle_id: null, wa_username: 'juli.r' }])
      if (url.startsWith(`${SC}/contacts/search`)) return reply({ results: juli })
      if (url.startsWith(`${SC}/contacts/ct_juli/conversations`)) return reply({ results: [{ id: 'cv_otra', status: 'open', channel: { id: 'mc_otra' } }, { id: 'cv_juli', status: 'open', channel: { id: 'mc_parasail' } }] })
      return base(url, init as RequestInit)
    })
    let juli: unknown[] = [{ id: 'ct_juli', handles: [{ type: 'whats_app_username', id: 'ch_juli', value: '@juli.r' }] }]
    for (const kind of ['quote', 'prospect', 'booking']) {
      expect(await answer({ kind, id: BOOKING }), kind).toEqual({ status: 200, url: 'https://app.superchat.de/inbox/cv_juli', match: 'empresa' })
    }
    juli = []
    expect(await answer({ kind: 'quote', id: BOOKING })).toEqual({ status: 200, url: 'https://app.superchat.de/inbox', match: 'missing', username: 'juli.r' })
    expect((await answer({ kind: 'staff', id: BOOKING })).status).toBe(400)
  })

  it('solo administrador y asesores, con sesión y con un celular que sirva', async () => {
    for (const role of ['reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await answer()).status, role).toBe(403)
    }
    expect((await ask({ phone: '3001112233' }, '')).status).toBe(401)
    me = adminMe
    expect((await answer({ phone: '123' })).status).toBe(400)
    expect((await answer({})).status).toBe(400)
    expect(scCalls()).toEqual([])
  })
})

describe('saleConversation', () => {
  const c = (id: string, extra: Partial<SuperchatConversation>): SuperchatConversation => ({ id, ...extra })
  it('primero la del buzón de ventas; si no, la del canal; nunca spam', () => {
    const list = [c('cv_a', { status: 'open', channel: { id: 'mc_parasail' } }), c('cv_b', { status: 'done', channel: { id: 'mc_parasail' }, inbox: { id: WEB_INBOX } })]
    expect(saleConversation(list, WEB_INBOX, 'mc_parasail')?.id).toBe('cv_b')
    expect(saleConversation(list, undefined, 'mc_parasail')?.id).toBe('cv_a')
    expect(saleConversation([c('cv_s', { status: 'spam', inbox: { id: WEB_INBOX }, channel: { id: 'mc_parasail' } })], WEB_INBOX, 'mc_parasail')).toBeUndefined()
    expect(saleConversation([c('cv_x', { status: 'open', channel: { id: 'mc_otra' } })], WEB_INBOX, 'mc_parasail')).toBeUndefined()
  })
})
