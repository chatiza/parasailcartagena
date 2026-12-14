// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAiClientForTests } from './_lib/aiAssist.js'
import { chatStats, cleanAi, radarTouch, runChatRadar, RADAR_MODEL } from './_lib/chatRadar.js'
import { ago, buildRadarTools, radarText, type RadarList } from './_lib/crabyRadar.js'
import { CrabyCtx } from './_lib/craby.js'
import { handleCampaignWebhook } from './_lib/campaigns.js'
import type { Session } from './_lib/admin/session.js'

/**
 * RADAR DE CHATS: quién habló de último en cada chat (sin responder / me dejó en visto), la IA que saca intención y fechas, la tarea que lee
 * Superchat (solo GET) y guarda en la base, los avisos de mensajes y la herramienta de Copiloto.
 */

const SB = 'https://sb.test'
const SC = 'https://api.superchat.com/v1.0'
const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const ID3 = '33333333-3333-4333-8333-333333333333'
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let due: unknown[]
let aiCalls: Record<string, unknown>[]
let parsed: Record<string, unknown>
let list: RadarList

const recent = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()

beforeEach(() => {
  calls = []
  aiCalls = []
  due = [
    { id: ID1, conversation_id: 'cv_ana', contact_id: 'ct_ana', has_name: false, last_at: null, classified_for: null },
    { id: ID2, conversation_id: 'cv_otra', contact_id: 'ct_otra', has_name: true, last_at: null, classified_for: null },
    { id: ID3, conversation_id: 'cv_vieja', contact_id: 'ct_vieja', has_name: true, last_at: '2026-01-01T00:00:00.000Z', classified_for: '2026-01-01T00:00:00.000Z' },
  ]
  parsed = { intent: 'alta', bought: false, arrival: '2026-12-20', departure: '2026-12-24', pax: 4, interest: 'Parasail', objection: '', summary: 'Pidió precio del parasail', next_step: 'Mandarle la cotización' }
  list = { counts: { todos: 2, sin_responder: 1, me_dejaron: 1, en_la_isla: 0, llegan: 1 }, meta: { tracked: 40, last_scan: recent(0.2), pending_ai: 3 }, today: '2026-11-26', rows: [] }
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: 'sk-ant-test', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SUPERCHAT_EXTRA_CHANNEL_IDS: 'mc_ig' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rpc/chat_radar_seed')) return ok(2)
    if (u.endsWith('/rpc/chat_radar_purge')) return ok(1)
    if (u.endsWith('/rpc/chat_radar_due')) return ok(due)
    if (u.endsWith('/rpc/chat_radar_mark')) return ok(1)
    if (u.endsWith('/rpc/chat_radar_list')) return ok(list)
    if (u.includes('/rest/v1/chat_radar?id=eq.')) return new Response(null, { status: 204 })
    if (u === `${SC}/conversations/cv_ana`) return ok({ id: 'cv_ana', status: 'open', channel: { id: 'mc_parasail' }, assigned_users: [{ email: 'Laura@Parasail.co' }] })
    if (u === `${SC}/conversations/cv_otra`) return ok({ id: 'cv_otra', status: 'open', channel: { id: 'mc_otra_marca' } })
    if (u === `${SC}/conversations/cv_vieja`) return ok({ id: 'cv_vieja', status: 'done', channel: { id: 'mc_parasail' } })
    if (u.startsWith(`${SC}/conversations/cv_ana/messages`)) {
      return ok({ results: [
        { direction: 'inbound', created_at: recent(6), content: { type: 'text', body: 'Hola, ¿cuánto vale el parasail para 4? Llegamos el 20 de diciembre' } },
        { direction: 'outbound', created_at: recent(5), content: { type: 'text', body: '¡Hola! Te cuento…' } },
        { direction: 'inbound', created_at: recent(4), content: { type: 'text', body: '¿Y cómo pago?' } },
      ] })
    }
    if (u.startsWith(`${SC}/conversations/cv_otra/messages`)) return ok({ results: [{ direction: 'inbound', created_at: recent(1), content: { type: 'text', body: 'otra marca' } }] })
    if (u.startsWith(`${SC}/conversations/cv_vieja/messages`)) return ok({ results: [{ direction: 'outbound', created_at: '2026-01-01T00:00:00.000Z', content: { type: 'text', body: 'Gracias' } }] })
    if (u === `${SC}/contacts/ct_ana`) return ok({ id: 'ct_ana', first_name: 'Ana', last_name: 'Ruiz' })
    return ok({}, 404)
  })
  setAiClientForTests(() => ({
    beta: { messages: { parse: async (p: Record<string, unknown>) => {
      aiCalls.push(p)
      return { stop_reason: 'end_turn', model: RADAR_MODEL, parsed_output: parsed, usage: { input_tokens: 2000, output_tokens: 200 } }
    } } },
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const patches = () => calls.filter((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/chat_radar?id=eq.'))
const patchOf = (id: string) => patches().find((c) => c.url.endsWith(id))?.body ?? {}

describe('quién habló de último', () => {
  it('el cliente escribió de último → «in»; el equipo → «out» (en cualquier orden)', () => {
    const s = chatStats([
      { direction: 'outbound', created_at: '2026-11-20T10:00:00Z' },
      { direction: 'inbound', created_at: '2026-11-20T12:00:00Z' },
      { direction: 'inbound', created_at: '2026-11-19T09:00:00Z' },
    ])
    expect(s).toEqual({ first_at: '2026-11-19T09:00:00.000Z', last_in_at: '2026-11-20T12:00:00.000Z', last_out_at: '2026-11-20T10:00:00.000Z', last_at: '2026-11-20T12:00:00.000Z', last_dir: 'in' })
    expect(chatStats([{ direction: 'inbound', created_at: '2026-11-20T10:00:00Z' }, { direction: 'outbound', created_at: '2026-11-21T10:00:00Z' }]).last_dir).toBe('out')
    expect(chatStats([]).last_dir).toBeNull()
  })
})

describe('lo que devuelve la IA', () => {
  it('se limpia: fechas válidas, salida antes que llegada se descarta, textos cortos', () => {
    expect(cleanAi({ ...parsed, departure: '2026-12-10', pax: 0, summary: 'x'.repeat(900) } as never)).toMatchObject({ intent: 'alta', arrival: '2026-12-20', departure: null, pax: null })
    expect((cleanAi(parsed as never)!.summary as string).length).toBeLessThanOrEqual(400)
    expect(cleanAi({ ...parsed, arrival: 'el 20' } as never)!.arrival).toBeNull()
    expect(cleanAi({ intent: 'quizás' } as never)).toBeNull()
  })
})

describe('la tarea del radar', () => {
  it('lee Superchat (solo GET), guarda quién habló de último y clasifica con IA los chats con mensajes nuevos', async () => {
    const run = await runChatRadar({ budgetMs: 20_000 })
    expect(run).toMatchObject({ seeded: 2, purged: 1, due: 3, scanned: 2, classified: 1, failed: 0, ai: true })
    expect(calls.filter((c) => c.url.startsWith(SC)).every((c) => c.method === 'GET')).toBe(true)
    const ana = patchOf(ID1)
    expect(ana).toMatchObject({ last_dir: 'in', sc_status: 'open', assignee_email: 'laura@parasail.co', name: 'Ana Ruiz', intent: 'alta', arrival: '2026-12-20', departure: '2026-12-24', pax: 4, dirty: false })
    expect(ana.classified_for).toBe(ana.last_at)
    expect(ana).not.toHaveProperty('first_at')
    // La IA: el modelo económico, el chat del más viejo al más nuevo y el formato JSON.
    expect(aiCalls).toHaveLength(1)
    expect(aiCalls[0]!.model).toBe('claude-haiku-5-5')
    expect(JSON.stringify(aiCalls[0]!.messages)).toContain('Llegamos el 20 de diciembre')
    // Una conversación de otra marca del workspace compartido: se archiva sin datos.
    expect(patchOf(ID2)).toMatchObject({ archived: true, name: null })
    // Una vieja sin mensajes nuevos: no gasta IA.
    expect(patchOf(ID3)).not.toHaveProperty('intent')
    expect(run.cost_usd).toBeGreaterThan(0)
  })

  it('sin llave de IA (o CHAT_RADAR_AI=off) igual guarda quién habló de último', async () => {
    vi.stubEnv('CHAT_RADAR_AI', 'off')
    const run = await runChatRadar({ budgetMs: 20_000 })
    expect(run).toMatchObject({ ai: false, scanned: 2, classified: 0 })
    expect(aiCalls).toHaveLength(0)
    expect(patchOf(ID1)).toMatchObject({ last_dir: 'in' })
  })

  it('con tope de IA por corrida, lo que no alcanza queda para la siguiente', async () => {
    due = [due[0], { ...(due[0] as object), id: ID3, conversation_id: 'cv_ana' }]
    const run = await runChatRadar({ budgetMs: 20_000, maxAi: 1 })
    expect(run.classified).toBe(1)
    expect(aiCalls).toHaveLength(1)
  })

  it('si Superchat pide calma (429), para y no toca la conversación (sigue marcada para leer)', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = decodeURIComponent(String(url))
      calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
      if (u.endsWith('/rpc/chat_radar_due')) return new Response(JSON.stringify(due), { status: 200 })
      if (u.includes('/rpc/')) return new Response('0', { status: 200 })
      return new Response('{}', { status: 429 })
    })
    const run = await runChatRadar({ budgetMs: 20_000 })
    expect(run.busy).toBe(true)
    expect(patches()).toHaveLength(0)
  })

  it('si la IA falla, las estadísticas se guardan con el error', async () => {
    setAiClientForTests(() => ({ beta: { messages: { parse: async () => { throw new Error('caída') } } } }))
    await runChatRadar({ budgetMs: 20_000 })
    expect(patchOf(ID1)).toMatchObject({ last_dir: 'in', ai_error: 'ai_failed' })
    expect(patchOf(ID1)).not.toHaveProperty('classified_for')
  })
})

describe('avisos de Superchat', () => {
  it('un mensaje que entra o sale marca la conversación (por id o, si no viene, por celular)', async () => {
    await radarTouch('message_inbound', { conversation_id: 'cv_ana', created_at: '2026-11-26T15:00:00Z', from: { identifier: '+57 300 111 2233' } })
    await radarTouch('message_outbound', { to: { identifier: '+573001112233' } })
    await radarTouch('message_failed', { conversation_id: 'cv_ana' })
    const marks = calls.filter((c) => c.url.endsWith('/rpc/chat_radar_mark')).map((c) => c.body)
    expect(marks).toEqual([
      { p_conversation: 'cv_ana', p_phone10: null, p_dir: 'in', p_at: '2026-11-26T15:00:00.000Z' },
      expect.objectContaining({ p_conversation: null, p_phone10: '3001112233', p_dir: 'out' }),
    ])
  })

  it('el aviso de Campañas también alimenta el radar (entrantes y salientes de la línea; no los de otra marca)', async () => {
    await handleCampaignWebhook({ event: 'message_inbound', message: { conversation_id: 'cv_ana', content: { type: 'text', body: 'hola' }, from: { identifier: '+573001112233' }, to: { channel_id: 'mc_parasail' } } })
    await handleCampaignWebhook({ event: 'message_outbound', message: { conversation_id: 'cv_ana', from: { channel_id: 'mc_parasail' }, to: { identifier: '+573001112233' } } })
    await handleCampaignWebhook({ event: 'message_inbound', message: { conversation_id: 'cv_x', from: { identifier: '+573001112233' }, to: { channel_id: 'mc_otra_marca' } } })
    expect(calls.filter((c) => c.url.endsWith('/rpc/chat_radar_mark')).map((c) => c.body?.p_dir)).toEqual(['in', 'out'])
  })
})

describe('Copiloto: get_chat_radar', () => {
  const advisor = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
  const tool = () => {
    const ctx = new CrabyCtx(advisor, Date.now() + 30_000)
    return { ctx, t: buildRadarTools(ctx)[0] as unknown as { name: string; run: (i: Record<string, unknown>) => Promise<string> } }
  }

  it('consulta con la sesión de quien pregunta y resume cada cliente con el siguiente paso y la ventana de 24 h', async () => {
    list.rows = [
      { id: ID1, name: 'Ana Ruiz', phone10: '3001112233', owner: 'Laura Asesora', unanswered: true, last_in_at: recent(5), intent: 'alta', arrival: '2026-12-20', departure: '2026-12-24', pax: 4, interest: 'Parasail', summary: 'Preguntó cómo pagar', next_step: 'Mandarle el link de pago', window_open: true, arriving: true },
      { id: ID2, name: null, phone10: '3009998877', owner: null, ghosted: true, last_out_at: recent(30), intent: 'media', window_open: false, prospect_id: ID3, prospect_status: 'open' },
    ]
    const { ctx, t } = tool()
    expect(t.name).toBe('get_chat_radar')
    const out = await t.run({ bucket: 'todos', days: 7 })
    const req = calls.find((c) => c.url.endsWith('/rpc/chat_radar_list'))!
    expect(req.body).toEqual({ p_bucket: 'todos', p_days: 7, p_hours: 2, p_limit: 15 })
    expect(out).toContain('1 sin responder')
    expect(out).toContain('SIN RESPONDER: el cliente escribió hace 5 h')
    expect(out).toContain('TE DEJÓ EN VISTO: le escribimos hace 30 h')
    expect(out).toContain('Siguiente paso sugerido: Mandarle el link de pago')
    expect(out).toContain('Ventana de 24 h cerrada: solo con plantilla')
    expect(out).toContain(`prospect_id ${ID3}`)
    expect([...ctx.cards.values()].map((c) => [c.kind, c.href, c.tone])).toEqual([['chat', `#/admin/radar/${ID1}`, 'danger'], ['chat', `#/admin/radar/${ID2}`, 'info']])
  })

  it('un filtro desconocido se rechaza sin consultar', async () => {
    const out = await tool().t.run({ bucket: 'otros' })
    expect(out).toMatch(/bucket debe ser/)
    expect(calls.some((c) => c.url.endsWith('/rpc/chat_radar_list'))).toBe(false)
  })

  it('sin clientes, lo dice (y si el radar aún no ha leído Superchat, también)', () => {
    expect(radarText({ ...list, meta: {}, rows: [] }, 'sin_responder', 7)).toMatch(/todavía no ha leído Superchat[\s\S]*No hay chats sin responder/)
    expect(ago(recent(50))).toBe('hace 2 días')
  })
})
