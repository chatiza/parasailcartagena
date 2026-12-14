import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './campaigns.js'
import { classifySend, runBudget, runCampaignTick, sendWindowBlock, syncCampaignStatuses, validSignature, type CampaignSettings } from './_lib/campaigns.js'
import { campaignChangePace, campaignChangeTemplate, campaignCreate, campaignInboxConnect, campaignInboxMoveSent, campaignImport, campaignPreview, campaignSettingsSave, campaignTemplates, pickAudience } from './_lib/admin/campaigns.js'
import type { Session } from './_lib/admin/session.js'
import { EMPTY_FILTERS, type FilterContact } from '../src/lib/campaigns.js'

const SB = 'https://x.supabase.co'
const SC = 'https://api.superchat.com/v1.0'
const CRON = 'cron-secret'
// Valores de prueba armados en tiempo de ejecución (no son credenciales): así el detector de secretos no los confunde con una clave real.
const HOOK = 'a'.repeat(36)
const WRONG_HOOK = 'b'.repeat(36)
const SIGNING = 'c'.repeat(24)
type Row = Record<string, unknown>
type Call = { method: string; url: string; body?: unknown }

let calls: Call[]
let settings: CampaignSettings
let usage: { today: number; month: number; month_delivered: number; day: string }
let claimed: Row[]
let campaigns: Row[]
/** Lo que lee el reparto (`claimByPace`): las campañas «enviando» con su ritmo. */
let paced: Row[]
let inboxes: { id: string; name: string }[]
let sendReplies: (() => Response | Promise<Response>)[]
let hook: { subscription_id: string; token: string; secret: string | null } | null
let rpcResults: Record<string, unknown>
let tables: Record<string, Row[]>

const session: Session = { token: 'jwt', me: { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }, setCookies: [] }

const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers })
const sent = (id: string) => json({ id, status: 'processed', conversation_id: `cv_${id}` })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-11T15:00:00Z')) // miércoles, 10 a. m. en Colombia
  calls = []
  settings = { enabled: true, daily_cap: 300, monthly_cap: 10000, per_minute: 30, from_hour: 9, to_hour: 19, weekdays: [1, 2, 3, 4, 5, 6], min_days_between: 7 }
  usage = { today: 0, month: 0, month_delivered: 0, day: '2026-11-11' }
  claimed = []
  campaigns = [{ id: 'c1', status: 'sending' }]
  paced = [pace('c1')]
  inboxes = [{ id: 'ib_web1', name: 'Ventas web' }]
  sendReplies = []
  hook = { subscription_id: 'wh_1', token: HOOK, secret: null }
  rpcResults = {}
  tables = {}
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', CRON_SECRET: CRON, SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SITE_URL: 'https://parasailcartagena.com' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ method, url, body })
    if (url === `${SC}/messages` && method === 'POST') return (sendReplies.shift() ?? (() => sent(`mr_${calls.length}`)))()
    if (url.startsWith(`${SC}/inboxes`) && method === 'GET') return json({ results: inboxes, pagination: { next_cursor: null } })
    if (url === `${SC}/inboxes` && method === 'POST') return json({ id: 'ib_nuevo1', name: (body as { name: string }).name, timezone: 'America/Bogota', users: [] })
    if (url.startsWith(`${SC}/conversations/`) && method === 'PATCH') return json({ id: url.split('/').pop() })
    if (url.startsWith(`${SC}/conversations/`) && method === 'GET') return json({ id: url.split('/').pop(), labels: [{ id: 'la_vieja', name: 'Cliente' }] })
    if (url.startsWith(`${SC}/labels/`) && method === 'GET') {
      const id = decodeURIComponent(url.split('/').pop()!)
      return id === 'la_camp1' ? json({ id, name: 'Campaña' }) : json({ error: 'not found' }, 404)
    }
    if (url.startsWith(`${SC}/analytics/messages`)) {
      const ids = new URL(url).searchParams.getAll('message_ids')
      return json({ results: ids.map((id) => ({ message_id: id, delivered: { timestamp: '2026-11-11T15:01:00Z' }, read: { timestamp: id === 'mr_a' ? '2026-11-11T15:02:00Z' : null }, failed: { timestamp: null }, freeform_replied: { timestamp: null }, clicked: { applicable: true, buttons: [] } })) })
    }
    if (url.startsWith(`${SC}/templates/`)) return json({ id: 'tn_mkt', name: 'llegada_san_andres', status: 'approved', content: { category: 'marketing', body: 'Hola, {{1}}. Tu llegada es el {{2}}, desde {{3}}.', variables: [{ position: 1 }, { position: 2 }, { position: 3 }], buttons: [] } })
    if (!url.startsWith(SB)) return json({}, 404)
    const u = new URL(url)
    const path = u.pathname.replace('/rest/v1/', '')
    if (path === 'campaign_settings') return method === 'GET' ? json([settings]) : new Response(null, { status: 204 })
    if (path === 'rpc/campaign_usage') return json(usage)
    if (path === 'rpc/campaign_claim_for') {
      const b = body as { p_campaign: string; p_limit: number }
      return json(claimed.filter((c) => c.campaign_id === b.p_campaign).slice(0, b.p_limit))
    }
    if (path === 'rpc/campaign_finish_done') return json(0)
    if (path === 'rpc/campaign_apply_statuses') return json((body as { p_rows: unknown[] }).p_rows.length)
    if (path.startsWith('rpc/')) return json(rpcResults[path.slice(4)] ?? null)
    if (path === 'campaigns' && method === 'GET') return json(u.searchParams.get('select')?.includes('pace_mode') ? paced : campaigns)
    if (path === 'campaign_webhook') return json(hook ? [hook] : [])
    if (path === 'integration_log') return new Response('', { status: 201 })
    if (method === 'GET') return json(tables[path] ?? [], 200, { 'content-range': `0-0/${(tables[path] ?? []).length}` })
    if (method === 'POST' && path === 'campaigns') return json([{ id: 'new-campaign' }], 201)
    if (method === 'POST' && path === 'campaign_imports') return json([{ id: '11111111-1111-4111-8111-111111111111' }], 201)
    return new Response(null, { status: 204 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const noWait = async () => undefined
const pace = (id: string, over: Row = {}): Row => ({ id, pace_mode: 'fast', pace_minutes: null, batch_size: null, batch_every: null, start_at: '2026-11-01T00:00:00Z', batch_left: 0, next_batch_at: null, total: 100, ...over })
const patches = (table: string) => calls.filter((c) => c.method === 'PATCH' && c.url.includes(`/rest/v1/${table}?`))
const msg = (id: string, over: Row = {}) => ({ id, campaign_id: 'c1', phone: `+57300111000${id.slice(-1)}`, variables: ['Ana', '20 de diciembre', 'Bogotá'], attempts: 0, contact_id: `k${id}`, template_id: 'tn_mkt', ...over })

describe('campañas · reglas del envío', () => {
  it('clasifica cada respuesta de Superchat', () => {
    expect(classifySend({ ok: true })).toEqual({ kind: 'sent' })
    expect(classifySend({ ok: false, reason: 'network_error' })).toEqual({ kind: 'unknown', error: 'network_error' })
    expect(classifySend({ ok: false, reason: 'http_429' })).toMatchObject({ kind: 'retry', stopRun: true })
    expect(classifySend({ ok: false, reason: 'http_503' })).toMatchObject({ kind: 'retry' })
    expect(classifySend({ ok: false, reason: 'http_401' })).toMatchObject({ kind: 'pause_all' })
    expect(classifySend({ ok: false, reason: 'http_400', detail: 'Template not found' })).toMatchObject({ kind: 'fail', pauseCampaign: true })
    expect(classifySend({ ok: false, reason: 'http_400', detail: 'invalid identifier' })).toEqual({ kind: 'fail', error: 'rejected' })
    expect(classifySend({ ok: false, reason: 'sending_failed' })).toEqual({ kind: 'fail', error: 'sending_failed' })
    expect(classifySend({ ok: false, reason: 'superchat_not_configured' })).toMatchObject({ kind: 'release' })
  })

  it('respeta el interruptor, el horario, los días y los topes', () => {
    const now = new Date('2026-11-11T15:00:00Z') // miércoles 10 a. m.
    expect(sendWindowBlock(settings, now)).toBeNull()
    expect(sendWindowBlock({ ...settings, enabled: false }, now)).toBe('disabled')
    expect(sendWindowBlock(settings, new Date('2026-11-11T13:00:00Z'))).toBe('outside_hours') // 8 a. m.
    expect(sendWindowBlock(settings, new Date('2026-11-12T00:30:00Z'))).toBe('outside_hours') // 7:30 p. m.
    expect(sendWindowBlock(settings, new Date('2026-11-15T15:00:00Z'))).toBe('day_off') // domingo
    expect(runBudget(settings, { today: 0, month: 0 })).toBe(30)
    expect(runBudget(settings, { today: 290, month: 0 })).toBe(10)
    expect(runBudget(settings, { today: 0, month: 9995 })).toBe(5)
    expect(runBudget(settings, { today: 300, month: 0 })).toBe(0)
  })
})

describe('campañas · la tarea de cada minuto', () => {
  it('apagado no envía nada (ni toma lotes)', async () => {
    settings.enabled = false
    expect(await runCampaignTick({ sleep: noWait })).toMatchObject({ skipped: 'disabled', claimed: 0 })
    expect(calls.some((c) => c.url.includes('campaign_claim') || c.url.includes('/messages'))).toBe(false)
  })

  it('con el tope del día cumplido no toma lotes', async () => {
    usage.today = 300
    expect(await runCampaignTick({ sleep: noWait })).toMatchObject({ skipped: 'daily_cap' })
    expect(calls.some((c) => c.url.includes('campaign_claim'))).toBe(false)
  })

  it('envía uno a uno, guarda el id del mensaje y marca la última campaña del contacto', async () => {
    claimed = [msg('r1'), msg('r2')]
    const s = await runCampaignTick({ sleep: noWait })
    expect(s).toMatchObject({ claimed: 2, sent: 2, failed: 0 })
    const sends = calls.filter((c) => c.url === `${SC}/messages`)
    expect(sends.map((c) => (c.body as { to: { identifier: string }[] }).to[0]!.identifier)).toEqual(['+573001110001', '+573001110002'])
    expect((sends[0]!.body as { content: unknown }).content).toEqual({
      type: 'whats_app_template', template_id: 'tn_mkt',
      variables: [{ position: 1, value: 'Ana' }, { position: 2, value: '20 de diciembre' }, { position: 3, value: 'Bogotá' }],
    })
    const done = patches('campaign_recipients')
    expect(done[0]!.url).toContain('id=eq.r1')
    expect(done[0]!.body).toMatchObject({ status: 'sent', attempts: 1, message_id: expect.stringMatching(/^mr_/) })
    expect(patches('campaign_contacts')[0]!.url).toContain('id=eq.kr1')
    // Pide el lote con el ritmo por minuto como límite.
    expect(calls.find((c) => c.url.endsWith('rpc/campaign_claim_for'))!.body).toEqual({ p_campaign: 'c1', p_limit: 30 })
  })

  it('un envío sin respuesta queda «unknown» (no se reintenta solo); un 429 reprograma y detiene la corrida', async () => {
    claimed = [msg('r1'), msg('r2'), msg('r3')]
    sendReplies = [
      () => { throw new Error('timeout') },
      () => json({ errors: [] }, 429),
    ]
    const s = await runCampaignTick({ sleep: noWait })
    expect(s).toMatchObject({ unknown: 1, retried: 1, released: 1, sent: 0 })
    const p = patches('campaign_recipients')
    expect(p.find((c) => c.url.includes('id=eq.r1'))!.body).toMatchObject({ status: 'unknown', error_type: 'network_error' })
    expect(p.find((c) => c.url.includes('id=eq.r2'))!.body).toMatchObject({ status: 'pending', attempts: 1, error_type: 'message_rate_limit', next_attempt_at: expect.any(String) })
    expect(p.find((c) => c.url.includes('id=in.(r3)'))!.body).toEqual({ status: 'pending', claimed_at: null })
    expect(calls.filter((c) => c.url === `${SC}/messages`)).toHaveLength(2)
  })

  it('si la plantilla no existe, pausa la campaña y no sigue enviando de ella', async () => {
    claimed = [msg('r1'), msg('r2')]
    sendReplies = [() => json({ errors: [{ detail: 'Template tn_mkt not found' }] }, 400)]
    const s = await runCampaignTick({ sleep: noWait })
    expect(s).toMatchObject({ failed: 1, released: 1 })
    expect(patches('campaigns')[0]!.body).toMatchObject({ status: 'paused' })
    expect(calls.filter((c) => c.url === `${SC}/messages`)).toHaveLength(1)
  })

  it('si Superchat rechaza la llave, pausa TODAS las campañas', async () => {
    claimed = [msg('r1'), msg('r2')]
    sendReplies = [() => json({}, 401)]
    await runCampaignTick({ sleep: noWait })
    const pause = patches('campaigns')[0]!
    expect(pause.url).toContain('status=eq.sending')
    expect(pause.url).not.toContain('id=in')
    expect(pause.body).toMatchObject({ status: 'paused' })
  })

  it('una campaña pausada a mitad de corrida devuelve sus mensajes a la cola', async () => {
    // La toma con la campaña enviando, pero antes de enviar ya la pausaron.
    claimed = [msg('r1')]
    campaigns = [{ id: 'c1', status: 'paused' }]
    expect(await runCampaignTick({ sleep: noWait })).toMatchObject({ sent: 0, released: 1 })
    expect(calls.some((c) => c.url === `${SC}/messages`)).toBe(false)
  })

  it('con buzón de campañas, cada conversación enviada pasa a ese buzón', async () => {
    settings = { ...settings, inbox_id: 'ib_camp1', inbox_name: 'Parasail Cartagena Campañas' }
    claimed = [msg('r1'), msg('r2')]
    const s = await runCampaignTick({ sleep: noWait })
    expect(s).toMatchObject({ sent: 2, routed: 2 })
    const moves = calls.filter((c) => c.method === 'PATCH' && c.url.startsWith(`${SC}/conversations/`))
    expect(moves.map((c) => c.body)).toEqual([{ inbox_id: 'ib_camp1' }, { inbox_id: 'ib_camp1' }])
    expect(moves[0]!.url).toMatch(/\/conversations\/cv_mr_/)
  })

  it('con etiqueta, se la agrega a la conversación sin quitarle las que ya tiene', async () => {
    settings = { ...settings, inbox_id: 'ib_camp1', label_id: 'la_camp1' }
    claimed = [msg('r1')]
    expect(await runCampaignTick({ sleep: noWait })).toMatchObject({ sent: 1, routed: 1 })
    const moves = calls.filter((c) => c.method === 'PATCH' && c.url.startsWith(`${SC}/conversations/`))
    expect(moves.map((c) => c.body)).toEqual([{ inbox_id: 'ib_camp1', labels: ['la_vieja', 'la_camp1'] }])
  })

  it('sin buzón de campañas, las conversaciones no se mueven', async () => {
    claimed = [msg('r1')]
    expect(await runCampaignTick({ sleep: noWait })).toMatchObject({ sent: 1, routed: 0 })
    expect(calls.some((c) => c.url.startsWith(`${SC}/conversations/`))).toBe(false)
  })

  it('reparte el cupo según el ritmo de cada campaña: repartida, por tandas y programada', async () => {
    // c1 repartida: 600 en 120 min = 5 por minuto · c2 por tandas de 4 cada 15 min (empieza una) · c3 programada para más tarde.
    paced = [
      pace('c1', { pace_mode: 'spread', pace_minutes: 120, total: 600 }),
      pace('c2', { pace_mode: 'batches', batch_size: 4, batch_every: 15 }),
      pace('c3', { start_at: '2026-11-11T18:00:00Z' }),
    ]
    campaigns = [{ id: 'c1', status: 'sending' }, { id: 'c2', status: 'sending' }, { id: 'c3', status: 'sending' }]
    claimed = [...Array.from({ length: 8 }, (_, i) => msg(`a${i}`)), ...Array.from({ length: 8 }, (_, i) => msg(`b${i}`, { campaign_id: 'c2' })), msg('z1', { campaign_id: 'c3' })]
    const s = await runCampaignTick({ sleep: noWait })
    const asks = calls.filter((c) => c.url.endsWith('rpc/campaign_claim_for')).map((c) => c.body)
    expect(asks).toEqual([{ p_campaign: 'c1', p_limit: 5 }, { p_campaign: 'c2', p_limit: 4 }])
    expect(s).toMatchObject({ claimed: 9, sent: 9 })
    // La tanda de c2 quedó gastada y la próxima es en 15 minutos.
    expect(patches('campaigns').find((c) => c.url.includes('id=eq.c2'))!.body).toEqual({ batch_left: 0, next_batch_at: '2026-11-11T15:15:00.000Z' })
  })

  it('una tanda que no ha llegado su hora no envía; el máximo por minuto manda sobre todas', async () => {
    paced = [pace('c1', { pace_mode: 'batches', batch_size: 50, batch_every: 15, next_batch_at: '2026-11-11T15:05:00Z' }), pace('c2'), pace('c3')]
    claimed = [msg('a1'), ...Array.from({ length: 40 }, (_, i) => msg(`b${i}`, { campaign_id: 'c2' })), msg('c', { campaign_id: 'c3' })]
    campaigns = [{ id: 'c2', status: 'sending' }, { id: 'c3', status: 'sending' }]
    await runCampaignTick({ sleep: noWait })
    const asks = calls.filter((c) => c.url.endsWith('rpc/campaign_claim_for')).map((c) => c.body)
    // c1 espera su tanda; c2 (lo más rápido posible) se lleva los 30 del máximo y a c3 no le queda cupo en este minuto.
    expect(asks).toEqual([{ p_campaign: 'c2', p_limit: 30 }])
  })

  it('la ruta exige la clave de Vercel Cron', async () => {
    expect((await GET(new Request('https://x.co/api/campaigns?task=send'))).status).toBe(401)
    settings.enabled = false
    const res = await GET(new Request('https://x.co/api/campaigns?task=send', { headers: { authorization: `Bearer ${CRON}` } }))
    expect(await res.json()).toMatchObject({ skipped: 'disabled' })
  })
})

describe('campañas · estados desde Superchat', () => {
  it('consulta de a 100 y aplica entregados y leídos', async () => {
    tables.campaign_recipients = [{ id: 'a', message_id: 'mr_a' }, { id: 'b', message_id: 'mr_b' }]
    expect(await syncCampaignStatuses()).toEqual({ checked: 2, updated: 2 })
    const q = calls.find((c) => c.url.startsWith(`${SC}/analytics/messages`))!
    expect(new URL(q.url).searchParams.getAll('message_ids')).toEqual(['mr_a', 'mr_b'])
    const applied = calls.find((c) => c.url.endsWith('rpc/campaign_apply_statuses'))!.body as { p_rows: Row[] }
    expect(applied.p_rows[0]).toMatchObject({ id: 'a', delivered_at: '2026-11-11T15:01:00Z', read_at: '2026-11-11T15:02:00Z' })
    expect(applied.p_rows[1]).toMatchObject({ id: 'b', read_at: null })
  })
})

describe('campañas · avisos de Superchat', () => {
  const post = (body: unknown, opts: { token?: string; sig?: string } = {}) =>
    POST(new Request(`https://parasailcartagena.com/api/campaigns?hook=${opts.token ?? HOOK}`, { method: 'POST', body: JSON.stringify(body), headers: opts.sig ? { 'x-superchat-signature': opts.sig } : {} }))

  it('sin la clave correcta responde 401; sin conexión, 503', async () => {
    expect((await post({ event: 'message_failed' }, { token: WRONG_HOOK })).status).toBe(401)
    hook = null
    expect((await post({ event: 'message_failed' })).status).toBe(503)
  })

  it('con secreto, exige la firma HMAC del cuerpo', async () => {
    hook!.secret = SIGNING
    const body = { event: 'message_inbound', message: { content: { type: 'text', body: 'hola' } } }
    expect((await post(body)).status).toBe(401)
    const sig = createHmac('sha256', SIGNING).update(JSON.stringify(body)).digest('hex')
    expect((await post(body, { sig: `v0=${sig}` })).status).toBe(200)
    expect(validSignature('x', `v0=${'0'.repeat(64)},${createHmac('sha256', 's').update('x').digest('hex')}`, 's')).toBe(true)
  })

  it('un fallo guarda el motivo; un problema de la cuenta pausa todo', async () => {
    tables['campaign_recipients'] = [{ id: 'r1', campaign_id: 'c1', status: 'sent' }]
    expect(await (await post({ event: 'message_failed', errors: [{ title: 'Too many', type: 'contact_received_too_many_templates' }], message: { id: 'mr_1' } })).json()).toMatchObject({ action: 'failed' })
    expect(patches('campaign_recipients')[0]!.body).toMatchObject({ status: 'failed', error_type: 'contact_received_too_many_templates', error_detail: 'Too many' })
    expect(await (await post({ event: 'message_failed', errors: [{ type: 'payment_issue' }], message: { id: 'mr_1' } })).json()).toMatchObject({ action: 'paused_all' })
  })

  it('«BAJA» desde el canal de Parasail Cartagena pasa a «no contactar»; otra respuesta u otro canal, no', async () => {
    const inbound = (text: string, channel = 'mc_parasail') => ({ event: 'message_inbound', message: { content: { type: 'text', body: text }, from: { identifier: '+573001110001' }, to: { channel_id: channel } } })
    expect(await (await post(inbound('BAJA por favor'))).json()).toMatchObject({ action: 'opted_out' })
    const add = calls.find((c) => c.url.includes('/rest/v1/campaign_optouts'))!
    expect(add.body).toMatchObject({ phone: '+573001110001', source: 'reply' })
    expect(patches('campaign_contacts')[0]!.body).toMatchObject({ consent: 'no' })
    calls = []
    expect(await (await post(inbound('¿Cuánto vale el velero?'))).json()).toMatchObject({ action: 'ignored' })
    expect(await (await post(inbound('BAJA', 'mc_otra_marca'))).json()).toMatchObject({ action: 'ignored' })
    expect(calls.some((c) => c.url.includes('campaign_optouts'))).toBe(false)
  })

  it('«Sí, ahí estaré» (botón del recordatorio del día anterior) queda en la reserva y se le contesta al cliente', async () => {
    rpcResults.record_day_before_reply = [{ id: 'r1', holder_name: 'Ana Ruiz', holder_phone: '3001110001', plan_name: 'Cabalgata', experience_id: 'cabalgata', slot_id: 'manual', start_time: '17:00:00', date: '2026-11-20', total: 390000, advisor_id: null }]
    const inbound = { event: 'message_inbound', message: { content: { type: 'text', body: 'Sí, ahí estaré' }, from: { identifier: '+573001110001' }, to: { channel_id: 'mc_parasail' } } }
    expect(await (await post(inbound)).json()).toMatchObject({ action: 'day_before_reply' })
    expect(calls.find((c) => c.url.endsWith('rpc/record_day_before_reply'))!.body).toEqual({ p_phone: '573001110001', p_reply: 'yes' })
    expect(calls.some((c) => c.url === `${SC}/messages` && JSON.stringify(c.body).includes('Quedó confirmada tu asistencia'))).toBe(true)
  })
})

describe('campañas · constructor', () => {
  const contact = (n: number, over: Partial<FilterContact> = {}): FilterContact => ({
    id: `k${n}`, phone: `+57300111000${n}`, name: `Cliente ${n}`, city: 'Bogotá', city_key: 'bogota', arrival_date: '2026-11-15', departure_date: null,
    client_type: '', contact_status: '', tags: [], extra: {}, consent: 'yes', import_id: null, last_campaign_at: null, ...over,
  })
  const mapping = [{ position: 1, source: 'first_name' as const }, { position: 2, source: 'client_type' as const }]

  it('excluye y dice por qué', () => {
    const list = [
      contact(1, { client_type: 'Familia' }),
      contact(2, { consent: 'no', client_type: 'x' }),
      contact(3, { consent: 'unknown', client_type: 'x' }),
      { ...contact(4, { client_type: 'x' }), phone: '+13055550100' },
      contact(5, { client_type: 'x' }),
      contact(6, { client_type: 'x', last_campaign_at: '2026-11-08T12:00:00Z' }),
      contact(7, { client_type: 'x' }),
      contact(8), // sin tipo de cliente: la variable 2 queda vacía
      contact(9, { city_key: 'cali' }),
    ]
    const r = pickAudience(list, {
      filters: { ...EMPTY_FILTERS, cities: ['bogota'] }, mapping, today: '2026-11-11', optouts: new Set(), buyers: new Set(['3001110005']),
      queued: new Set(['+573001110007']), minDaysBetween: 7, now: Date.parse('2026-11-11T15:00:00Z'),
    })
    expect(r.matched).toBe(8)
    expect(r.eligible.map((e) => e.c.id)).toEqual(['k1'])
    expect(r.eligible[0]!.values).toEqual(['Cliente', 'Familia'])
    expect(r.excluded).toEqual({ optout: 1, no_consent: 1, us_number: 1, buyer: 1, rest: 1, queued: 1, missing_data: 1 })
  })

  it('vista previa: cuenta, arma los mensajes y calcula los días', async () => {
    tables.campaign_contacts = [contact(1, { name: 'ana pérez' }), contact(2, { consent: 'unknown' })] as unknown as Row[]
    rpcResults.campaign_buyer_phones = []
    const res = await campaignPreview(session, {
      template_id: 'tn_mkt',
      filters: { consent: 'yes' },
      mapping: [{ position: 1, source: 'first_name' }, { position: 2, source: 'arrival_short' }, { position: 3, source: 'city' }],
    })
    const body = (await res.json()) as Row
    expect(body).toMatchObject({ matched: 2, eligible: 1, excluded: { no_consent: 1 }, estimate: { days: 1, overMonth: false } })
    expect((body.samples as Row[])[0]!.text).toBe('Hola, Ana. Tu llegada es el 15 de noviembre, desde Bogotá.')
  })

  it('no lanza si la lista cambió desde la vista previa', async () => {
    tables.campaign_contacts = [contact(1)] as unknown as Row[]
    rpcResults.campaign_buyer_phones = []
    const base = { name: 'Llegadas', template_id: 'tn_mkt', filters: {}, mapping: [{ position: 1, source: 'first_name' }, { position: 2, source: 'arrival_short' }, { position: 3, source: 'city' }] }
    await expect(campaignCreate(session, { ...base, expected: 2 })).rejects.toMatchObject({ status: 409, code: 'campaign_changed' })
    const res = await campaignCreate(session, { ...base, expected: 1 })
    expect(await res.json()).toMatchObject({ id: 'new-campaign', total: 1 })
    const queue = calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/campaign_recipients'))!
    expect(queue.body).toEqual([{ campaign_id: 'new-campaign', contact_id: 'k1', phone: '+573001110001', name: 'Cliente 1', variables: ['Cliente', '15 de noviembre', 'Bogotá'] }])
    // Se crea en pausa mientras se llena la cola y solo al final pasa a «enviando».
    expect((calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/campaigns'))!.body as Row).status).toBe('paused')
    expect(patches('campaigns').at(-1)!.body).toMatchObject({ status: 'sending', paused_reason: null })
  })

  it('una plantilla de Autenticación o sin aprobar no sirve para campañas (las de Utilidad sí)', async () => {
    const tpl = (category: string, status = 'approved') =>
      vi.stubGlobal('fetch', async (url: string) =>
        url.startsWith(`${SC}/templates/`) ? json({ id: 'tn_x1', name: 'x', status, content: { category, body: 'Hola {{1}}', variables: [{ position: 1 }] } })
        : url.includes('campaign_settings') ? json([settings])
        : url.endsWith('rpc/campaign_usage') ? json(usage)
        : json([]))
    const run = () => campaignPreview(session, { template_id: 'tn_x1', filters: {}, mapping: [{ position: 1, source: 'first_name' }] })
    tpl('authentication')
    await expect(run()).rejects.toMatchObject({ code: 'template_blocked' })
    tpl('marketing', 'pending')
    await expect(run()).rejects.toMatchObject({ code: 'template_blocked' })
    tpl('reservation_update')
    await expect(run()).resolves.toBeInstanceOf(Response)
  })

  it('la carga valida cada fila en el servidor y exige la fuente de la autorización', async () => {
    await expect(campaignImport(session, { rows: [], consent: 'yes', consent_source: '' })).rejects.toMatchObject({ code: 'consent_source_required' })
    rpcResults.campaign_import_rows = { created: 1, updated: 0 }
    const res = await campaignImport(session, { file_name: 'base.xlsx', rows: [{ phone: '300 111 0001', name: 'Ana', arrival_date: '20/12/2026', extra: { Hotel: 'X' } }, { phone: '123' }], consent: 'unknown' })
    expect(await res.json()).toMatchObject({ import_id: '11111111-1111-4111-8111-111111111111', created: 1, rejected: 1 })
    const rpc = calls.find((c) => c.url.endsWith('rpc/campaign_import_rows'))!.body as { p_rows: Row[] }
    expect(rpc.p_rows).toEqual([expect.objectContaining({ phone: '+573001110001', name: 'Ana', arrival_date: null, extra: { Hotel: 'X' }, consent: 'unknown' })])
  })

  it('guarda cómo se reparten los mensajes y deja cambiarlo mientras la campaña no termine', async () => {
    tables.campaign_contacts = [contact(1)] as unknown as Row[]
    rpcResults.campaign_buyer_phones = []
    const base = { name: 'Llegadas', template_id: 'tn_mkt', filters: {}, expected: 1, mapping: [{ position: 1, source: 'first_name' }, { position: 2, source: 'arrival_short' }, { position: 3, source: 'city' }] }
    await expect(campaignCreate(session, { ...base, pace: { mode: 'spread', minutes: 2 } })).rejects.toMatchObject({ code: 'pace_invalid' })
    await campaignCreate(session, { ...base, pace: { mode: 'batches', batchSize: 50, batchEvery: 15, startAt: '2026-11-12T14:00:00Z' } })
    const row = calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/campaigns'))!.body as Row
    expect(row).toMatchObject({ pace_mode: 'batches', batch_size: 50, batch_every: 15, pace_minutes: null, start_at: '2026-11-12T14:00:00.000Z', batch_left: 0 })
    // Programada: al lanzarla no se pisa su hora de inicio.
    expect(patches('campaigns').at(-1)!.body).not.toHaveProperty('start_at')

    const C = '0f0e0d0c-0b0a-4908-8706-050403020100'
    campaigns = [{ id: C, status: 'sending' }]
    await campaignChangePace(session, C, { pace: { mode: 'spread', minutes: 240 } })
    expect(patches('campaigns').at(-1)!.body).toMatchObject({ pace_mode: 'spread', pace_minutes: 240, batch_size: null, batch_left: 0, next_batch_at: null })
    campaigns = [{ id: C, status: 'done' }]
    await expect(campaignChangePace(session, C, { pace: { mode: 'fast' } })).rejects.toMatchObject({ code: 'campaign_closed' })
  })

  it('cambia el ID de la plantilla de una campaña en curso (Marketing, aprobada y con los mismos comodines)', async () => {
    const C = '0f0e0d0c-0b0a-4908-8706-050403020100'
    const three = [{ position: 1, source: 'first_name' }, { position: 2, source: 'arrival_short' }, { position: 3, source: 'city' }]
    tables.campaigns = [{ id: C, status: 'paused', template_id: 'tn_old', mapping: three }]
    campaigns = tables.campaigns
    await campaignChangeTemplate(session, C, { template_id: 'tn_mkt' })
    expect(patches('campaigns').at(-1)!.body).toMatchObject({ template_id: 'tn_mkt', template_name: 'llegada_san_andres', template_category: 'marketing' })
    campaigns = [{ id: C, status: 'paused', template_id: 'tn_old', mapping: three.slice(0, 2) }]
    await expect(campaignChangeTemplate(session, C, { template_id: 'tn_mkt' })).rejects.toMatchObject({ code: 'template_positions_mismatch' })
    campaigns = [{ id: C, status: 'done', template_id: 'tn_old', mapping: three }]
    await expect(campaignChangeTemplate(session, C, { template_id: 'tn_mkt' })).rejects.toMatchObject({ code: 'campaign_closed' })
  })

  it('busca una plantilla por su ID, aunque no aparezca en la lista', async () => {
    const body = (await (await campaignTemplates(session, new URLSearchParams({ id: 'tn_mkt' }))).json()) as { templates: Row[] }
    expect(body.templates).toEqual([expect.objectContaining({ id: 'tn_mkt', group: 'marketing', blocker: null, positions: { body: 3, buttons: 0, total: 3 } })])
    await expect(campaignTemplates(session, new URLSearchParams({ id: 'mal id!' }))).rejects.toMatchObject({ code: 'invalid_template' })
  })

  it('conecta el buzón «Parasail Cartagena Campañas»: lo reutiliza si ya existe y si no lo crea', async () => {
    inboxes = [{ id: 'ib_web1', name: 'Ventas web' }, { id: 'ib_ya1', name: 'PARASAIL CARTAGENA CAMPAÑAS' }]
    expect(await (await campaignInboxConnect(session, {})).json()).toMatchObject({ created: false, inbox: { id: 'ib_ya1' } })
    expect(calls.some((c) => c.method === 'POST' && c.url === `${SC}/inboxes`)).toBe(false)
    inboxes = [{ id: 'ib_web1', name: 'Ventas web' }]
    expect(await (await campaignInboxConnect(session, {})).json()).toMatchObject({ created: true, inbox: { id: 'ib_nuevo1', name: 'Parasail Cartagena Campañas' } })
    expect(calls.find((c) => c.method === 'POST' && c.url === `${SC}/inboxes`)!.body).toMatchObject({ name: 'Parasail Cartagena Campañas', timezone: 'America/Bogota' })
    expect(calls.filter((c) => c.method === 'PATCH' && c.url.includes('campaign_settings')).at(-1)!.body).toMatchObject({ inbox_id: 'ib_nuevo1', inbox_name: 'Parasail Cartagena Campañas' })
  })

  it('usa un buzón y una etiqueta existentes por su ID, y los valida en Superchat', async () => {
    inboxes = [{ id: 'ib_web1', name: 'Ventas web' }, { id: 'ib_camp1', name: 'Parasail Cartagena Campañas' }]
    expect(await (await campaignInboxConnect(session, { inbox_id: 'ib_camp1', label_id: 'la_camp1' })).json()).toMatchObject({ created: false, inbox: { id: 'ib_camp1' } })
    expect(calls.filter((c) => c.method === 'PATCH' && c.url.includes('campaign_settings')).at(-1)!.body).toMatchObject({ inbox_id: 'ib_camp1', inbox_name: 'Parasail Cartagena Campañas', label_id: 'la_camp1' })
    await expect(campaignInboxConnect(session, { inbox_id: 'ib_otro9' })).rejects.toMatchObject({ code: 'inbox_not_found' })
    await expect(campaignInboxConnect(session, { inbox_id: 'ib_camp1', label_id: 'la_nada' })).rejects.toMatchObject({ code: 'label_not_found' })
    await expect(campaignInboxConnect(session, { inbox_id: 'mal id' })).rejects.toMatchObject({ code: 'invalid_inbox' })
    await expect(campaignInboxConnect(session, { inbox_id: 'ib_camp1', label_id: 'xx' })).rejects.toMatchObject({ code: 'invalid_label' })
  })

  it('mueve al buzón las conversaciones ya enviadas, sin repetir', async () => {
    settings = { ...settings, inbox_id: 'ib_camp1' }
    tables.campaign_recipients = [{ conversation_id: 'cv_a' }, { conversation_id: 'cv_b' }, { conversation_id: 'cv_a' }]
    expect(await (await campaignInboxMoveSent(session)).json()).toEqual({ total: 2, moved: 2, failed: 0, left: 0 })
    settings = { ...settings, inbox_id: '' }
    await expect(campaignInboxMoveSent(session)).rejects.toMatchObject({ code: 'inbox_not_configured' })
  })

  it('los ajustes validan los números y no se encienden sin Superchat', async () => {
    await expect(campaignSettingsSave(session, { daily_cap: 0 })).rejects.toMatchObject({ code: 'invalid_data' })
    await expect(campaignSettingsSave(session, { weekdays: [] })).rejects.toMatchObject({ code: 'days_required' })
    vi.stubEnv('SUPERCHAT_API_KEY', '')
    await expect(campaignSettingsSave(session, { enabled: true })).rejects.toMatchObject({ code: 'superchat_not_configured' })
  })
})
