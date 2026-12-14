// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { setAiClientForTests } from './_lib/aiAssist.js'
import { todayInColombia } from './_lib/validate.js'
import { addDaysISO } from '../src/lib/dates.js'
import { json } from './_lib/http.js'
import type { Session } from './_lib/admin/session.js'

/**
 * Copiloto en Telegram. Un «mundo» falso (Supabase con sus reglas, Telegram y Claude guionado) para comprobar las pruebas obligatorias:
 * vinculación de gerente y asesor, usuario no autorizado, consultas, acciones, confirmar y rechazar, vencimiento, duplicados,
 * resúmenes programados, aislamiento entre personas y permisos. El ciclo de herramientas es el REAL de la librería de Claude.
 */

const pending = vi.hoisted(() => ({ list: [] as Promise<unknown>[] }))
vi.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => void pending.list.push(p) }))
const quoteSendMock = vi.hoisted(() => ({ result: { ok: true, confirmed: true } as Record<string, unknown>, calls: [] as string[] }))
vi.mock('./_lib/admin/quotes.js', async (orig) => ({
  ...(await orig<object>()),
  quoteSend: vi.fn(async (s: Session, id: string) => {
    quoteSendMock.calls.push(`${s.token}:${id}`)
    return json(quoteSendMock.result)
  }),
}))

const { processUpdate, buildTurns, telegramWebhook } = await import('./_lib/telegram/handler.js')
const { runTelegramSummaries } = await import('./_lib/telegram/summary.js')
const { telegramAdmin, telegramCode, telegramConnect } = await import('./_lib/telegram/admin.js')
const { toHtml, chunks, cardsHtml } = await import('./_lib/telegram/format.js')
const { webhookSecret } = await import('./_lib/telegram/bot.js')

const TOKEN = '123456:TEST-bot-token'
const SB = 'https://x.supabase.co'
const SITE = 'https://parasail.test'
const PID = 'a0000000-0000-4000-8000-0000000000a1'
const QID = 'a0000000-0000-4000-8000-0000000000b1'
const today = todayInColombia()

interface Person { user_id: string; email: string; name: string; role: 'admin' | 'advisor' }
const JAIDER: Person = { user_id: 'u1', email: 'jaider@x.co', name: 'Jaider Sánchez', role: 'admin' }
const LAURA: Person = { user_id: 'u2', email: 'laura@x.co', name: 'Laura Asesora', role: 'advisor' }
const PEDRO: Person = { user_id: 'u3', email: 'pedro@x.co', name: 'Pedro Asesor', role: 'advisor' }
const PEOPLE: Record<string, Person> = { u1: JAIDER, u2: LAURA, u3: PEDRO }
const TG = { jaider: 9001, laura: 9002, pedro: 9003, stranger: 9666 }

type Block = Record<string, unknown>
interface Action { id: string; user: string; kind: string; target: string; params: Record<string, unknown>; summary: string; channel: string; status: string; expired?: boolean }
let codes: Record<string, string>
let links: Record<number, { user: string; active: boolean }>
let seen: Set<number>
let memory: Record<string, { role: string; text: string }[]>
let actions: Action[]
let tg: { method: string; body: Record<string, unknown> }[]
let sb: { url: string; method: string; body?: Record<string, unknown>; auth?: string }[]
let claude: Record<string, unknown>[]
let script: Block[][]
let telegramOn: boolean
let blockedChats: Set<number>
let due: Record<string, Person[]>
let notif: Record<string, string>
let msgId: number

const toolUse = (name: string, input: Record<string, unknown>, id = `tu_${name}`): Block => ({ type: 'tool_use', id, name, input })
const text = (t: string): Block => ({ type: 'text', text: t })

beforeEach(() => {
  pending.list = []
  quoteSendMock.result = { ok: true, confirmed: true }
  quoteSendMock.calls = []
  codes = { LAURA234: 'u2', JAIDE234: 'u1', PEDRO234: 'u3' }
  links = {}
  seen = new Set()
  memory = {}
  actions = []
  tg = []
  sb = []
  claude = []
  script = []
  telegramOn = true
  blockedChats = new Set()
  due = { morning: [], evening: [] }
  notif = {}
  msgId = 100
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: 'sk-ant-test', TELEGRAM_BOT_TOKEN: TOKEN, SITE_URL: SITE })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string>; redirect?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const fail = (message: string) => ok({ message }, 400)
    // ---------------- Telegram ----------------
    if (u.startsWith('https://api.telegram.org/')) {
      expect(u.startsWith(`https://api.telegram.org/bot${TOKEN}/`)).toBe(true)
      const method = u.split('/').pop()!
      tg.push({ method, body: body ?? {} })
      if (method === 'sendMessage' && blockedChats.has(body?.chat_id as number)) return ok({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 403)
      if (method === 'getMe') return ok({ ok: true, result: { id: 1, username: 'copilotoparasail_bot', first_name: 'Copiloto' } })
      if (method === 'getWebhookInfo') return ok({ ok: true, result: { url: `${SITE}/api/admin/telegram/webhook`, pending_update_count: 0 } })
      if (method === 'sendMessage') return ok({ ok: true, result: { message_id: ++msgId } })
      return ok({ ok: true, result: true })
    }
    // El propio aviso (la prueba de «Conectar»): sin secreto, 401.
    if (u.startsWith(SITE)) return ok({ error: 'unauthorized' }, 401)
    const auth = new Headers(init.headers).get('authorization') ?? undefined
    sb.push({ url: u, method: init.method ?? 'GET', body, auth })
    const userOf = () => (auth?.startsWith('Bearer jwt-') ? auth.slice('Bearer jwt-'.length) : null)
    // ---------------- Supabase Auth ----------------
    if (u.endsWith('/auth/v1/admin/generate_link')) {
      expect(auth).toBe('Bearer service')
      const p = Object.values(PEOPLE).find((x) => x.email === body?.email)
      return p ? ok({ id: p.user_id, email: p.email, hashed_token: `hash-${p.user_id}`, verification_type: 'magiclink' }) : ok({ msg: 'not found' }, 404)
    }
    if (u.endsWith('/auth/v1/verify')) {
      const id = String(body?.token_hash ?? '').replace('hash-', '')
      return body?.type === 'magiclink' && PEOPLE[id] ? ok({ access_token: `jwt-${id}`, refresh_token: 'r', expires_in: 3600, user: { id } }) : ok({ msg: 'invalid' }, 403)
    }
    if (u.includes('/auth/v1/logout')) return new Response(null, { status: 204 })
    if (u.includes('/auth/v1/admin/users/')) return ok({ id: 'u1', email: JAIDER.email })
    if (u.endsWith('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    // ---------------- Base de datos ----------------
    const rpc = /\/rpc\/([a-z_]+)$/.exec(u)?.[1]
    const me = userOf()
    if (rpc?.startsWith('telegram_') && !['telegram_unlink', 'telegram_my_status', 'telegram_link_code', 'telegram_admin_summary'].includes(rpc)) expect(auth).toBe('Bearer service')
    switch (rpc) {
      case 'app_me': {
        const p = me ? PEOPLE[me] : null
        return ok(p ? { id: p.user_id, role: p.role, full_name: p.name, provider_id: null, provider_name: null } : null)
      }
      case 'telegram_seen': {
        const id = body!.p_update_id as number
        const fresh = !seen.has(id)
        seen.add(id)
        return ok(fresh)
      }
      case 'telegram_link_claim': {
        const user = codes[String(body!.p_code)]
        if (!user) return ok({ status: 'invalid_code' })
        const other = Object.entries(links).find(([t, l]) => Number(t) === body!.p_tg_user && l.user !== user && l.active)
        if (other) return ok({ status: 'tg_in_use' })
        delete codes[String(body!.p_code)]
        links[body!.p_tg_user as number] = { user, active: true }
        memory[user] = []
        return ok({ status: 'ok', user_id: user, name: PEOPLE[user]!.name, role: PEOPLE[user]!.role })
      }
      case 'telegram_identity': {
        const l = links[body!.p_tg_user as number]
        if (!l) return ok({ status: 'unlinked' })
        if (!l.active) return ok({ status: 'revoked' })
        if (!telegramOn) return ok({ status: 'off' })
        const p = PEOPLE[l.user]!
        return ok({ status: 'ok', user_id: p.user_id, email: p.email, name: p.name, role: p.role, chat_id: Object.entries(links).find(([, x]) => x.user === p.user_id)![0] })
      }
      case 'telegram_history': return ok((memory[body!.p_user as string] ?? []).slice(-(body!.p_limit as number)))
      case 'telegram_remember': (memory[body!.p_user as string] ??= []).push({ role: String(body!.p_role), text: String(body!.p_text) }); return new Response(null, { status: 204 })
      case 'telegram_forget': memory[body!.p_user as string] = []; return new Response(null, { status: 204 })
      case 'telegram_unlink': {
        for (const l of Object.values(links)) if (l.user === me) l.active = false
        return new Response(null, { status: 204 })
      }
      case 'telegram_notifications_due': return ok((due[String(body!.p_kind)] ?? []).map((p) => ({ ...p, chat_id: 7000 + Number(p.user_id.slice(1)) })))
      case 'telegram_notification_claim': {
        const k = `${String(body!.p_user)}:${String(body!.p_kind)}`
        if (notif[k]) return ok(false)
        notif[k] = 'sending'
        return ok(true)
      }
      case 'telegram_notification_done': notif[`${String(body!.p_user)}:${String(body!.p_kind)}`] = `${String(body!.p_status)}${body!.p_error ? `:${String(body!.p_error)}` : ''}`; return ok(true)
      case 'telegram_set_bot': return new Response(null, { status: 204 })
      case 'telegram_link_code': return ok({ code: 'LAURA234', expires_at: '2026-11-19T16:10:00Z', bot_username: 'copilotoparasail_bot' })
      case 'telegram_admin_summary': return ok({ settings: { enabled: true, bot_username: 'copilotoparasail_bot' }, links: [], notifications_7d: { sent: 0, failed: 0 }, actions_7d: 0 })
      case 'copilot_claim': return ok({ id: 11, guide: '', used_today: 3, daily_limit: 40 })
      case 'copilot_finish': case 'craby_action_finish': return new Response(null, { status: 204 })
      case 'craby_action_propose': {
        const id = `a0000000-0000-4000-8000-${String(actions.length + 1).padStart(12, '0')}`
        actions.push({ id, user: me!, kind: String(body!.p_kind), target: String(body!.p_target), params: body!.p_params as Record<string, unknown>, summary: String(body!.p_summary), channel: String(body!.p_channel), status: 'pending' })
        return ok({ id, expires_at: '2026-11-19T16:15:00Z', reused: false })
      }
      case 'craby_action_claim': case 'craby_action_cancel': {
        // Las mismas reglas de la base: solo quien la preparó, una sola vez y antes de vencer.
        const a = actions.find((x) => x.id === body!.p_id && x.user === me)
        if (!a) return fail('not_found')
        if (a.status !== 'pending') return fail('action_used')
        if (rpc === 'craby_action_claim' && a.expired) return fail('action_expired')
        a.status = rpc === 'craby_action_claim' ? 'executing' : 'cancelled'
        return rpc === 'craby_action_claim' ? ok({ id: a.id, kind: a.kind, target_id: a.target, params: a.params, summary: a.summary }) : new Response(null, { status: 204 })
      }
      case 'crm_today': return ok({ counts: { total: 3, due: 2, late: 1, hot: 0, expiring: 0, fresh: 0, leads: 0 } })
      case 'team_month': return ok({ me: me === 'u2' ? { sales_count: 4, sales_cop: 900000, goal_cop: 3000000, projection_cop: 2500000 } : null, sales: me === 'u2' ? [{ sold_at: new Date().toISOString(), net: 300000 }] : [], days_elapsed: 19, days_total: 30 })
      case undefined: break
      default: return new Response(null, { status: 204 })
    }
    if (u.includes('/rest/v1/ops_bookings?')) return new Response(JSON.stringify([{ id: 'b1', date: today, adults: 2, children: 0, payable_cop: 100, paid_cop: 100, attendance_status: 'pending' }]), { status: 200, headers: { 'content-range': '0-0/1' } })
    if (u.includes('/rest/v1/sale_products?')) return ok([])
    if (u.includes('/rest/v1/prospects?id=eq.')) return ok(u.includes(PID) ? [{ id: PID, holder_name: 'Ana Ruiz', holder_phone: '+573001112233', wa_handle_id: null, status: 'open', owner_id: 'u2', plan: 'Velero', plan_date: null, followup_date: null }] : [])
    if (u.includes('/rest/v1/quotes?id=eq.')) return ok(u.includes(QID) ? [{ id: QID, number: 7, first_name: 'Luis', last_name: 'Paz', phone: '3005000002', wa_username: null, status: 'open', valid_until: addDaysISO(today, 3), total_cop: 300000, online_paid_cop: null, remind_expiry: false, sent_at: null }] : [])
    return ok({}, 404)
  })
  setAiClientForTests(() => new Anthropic({
    apiKey: 'sk-ant-test',
    maxRetries: 0,
    fetch: (async (_url: string, init: { body?: string }) => {
      claude.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      const content = script.shift() ?? [text('Listo.')]
      return new Response(JSON.stringify({ id: `m${claude.length}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch,
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

let uid = 5000
const msg = (from: number, t: string, chatType = 'private') => ({ update_id: ++uid, message: { message_id: uid, from: { id: from, first_name: 'Persona', username: 'alguien' }, chat: { id: from, type: chatType }, text: t } })
const tap = (from: number, data: string, t = '📝 Para confirmar: Registrar seguimiento de Ana Ruiz\nVence en 15 minutos. Nada se hace hasta que confirmes.') =>
  ({ update_id: ++uid, callback_query: { id: `cb${uid}`, from: { id: from }, data, message: { message_id: 77, chat: { id: from, type: 'private' }, text: t } } })
const send = (u: Parameters<typeof processUpdate>[1]) => processUpdate(TOKEN, u)
const sent = (chat?: number) => tg.filter((c) => c.method === 'sendMessage' && (chat === undefined || c.body.chat_id === chat)).map((c) => String(c.body.text))
const edits = () => tg.filter((c) => c.method === 'editMessageText').map((c) => String(c.body.text))
const rpcCalls = (fn: string) => sb.filter((c) => c.url.endsWith(`/rpc/${fn}`))
const link = async (who: keyof typeof TG, code: string) => {
  await send(msg(TG[who], `/start ${code}`))
  tg = []
  sb = []
}

describe('vinculación segura', () => {
  it('el gerente (administrador) se vincula con el enlace del panel (/start CÓDIGO) y queda identificado por su id de Telegram', async () => {
    await send(msg(TG.jaider, '/start JAIDE234'))
    expect(rpcCalls('telegram_link_claim')[0]!.body).toMatchObject({ p_code: 'JAIDE234', p_tg_user: TG.jaider, p_chat: TG.jaider, p_name: 'Persona (@alguien)' })
    expect(sent(TG.jaider)[0]).toContain('Tu Telegram quedó vinculado a Copiloto como administrador')
    expect(links[TG.jaider]).toEqual({ user: 'u1', active: true })
  })

  it('el asesor se vincula mandando solo el código (sin importar mayúsculas)', async () => {
    await send(msg(TG.laura, 'laura234'))
    expect(sent(TG.laura)[0]).toContain('como asesor')
    expect(links[TG.laura]).toEqual({ user: 'u2', active: true })
  })

  it('un código que no sirve no vincula y lo dice; el @nombre de Telegram nunca identifica a nadie', async () => {
    await send(msg(TG.stranger, '/start ZZZZ9999'))
    expect(sent(TG.stranger)[0]).toContain('Ese código no sirve o ya venció')
    expect(links[TG.stranger]).toBeUndefined()
    expect(JSON.stringify(rpcCalls('telegram_identity').map((c) => c.body))).not.toContain('alguien')
  })

  it('un Telegram ya vinculado a otra persona no se puede usar con otro código', async () => {
    await link('laura', 'LAURA234')
    await send(msg(TG.laura, '/start PEDRO234'))
    expect(sent(TG.laura)[0]).toContain('ya está vinculado a otra persona')
    expect(links[TG.laura]).toEqual({ user: 'u2', active: true })
  })
})

describe('usuario no autorizado', () => {
  it('quien no está vinculado no ve ni un dato: solo cómo vincularse (no se abre sesión ni se llama a Claude)', async () => {
    await send(msg(TG.stranger, '¿Qué reservas hay hoy?'))
    await send(msg(TG.stranger, '/hoy'))
    expect(sent(TG.stranger)).toHaveLength(2)
    expect(sent(TG.stranger)[0]).toContain('vincula tu cuenta desde el panel')
    expect(claude).toHaveLength(0)
    expect(sb.some((c) => c.url.includes('/auth/v1/') || c.url.includes('ops_bookings') || c.url.includes('crm_today'))).toBe(false)
  })

  it('a quien el administrador le revocó el acceso: no responde con datos', async () => {
    await link('laura', 'LAURA234')
    links[TG.laura]!.active = false
    await send(msg(TG.laura, '¿Qué reservas hay hoy?'))
    expect(sent(TG.laura)[0]).toContain('está desactivado')
    expect(claude).toHaveLength(0)
  })

  it('Copiloto en Telegram apagado: lo dice y no responde', async () => {
    await link('laura', 'LAURA234')
    telegramOn = false
    await send(msg(TG.laura, 'hola'))
    expect(sent(TG.laura)[0]).toContain('está apagado')
    expect(claude).toHaveLength(0)
  })

  it('grupos y otros bots: se ignoran', async () => {
    await link('laura', 'LAURA234')
    await send(msg(TG.laura, '¿reservas?', 'group'))
    await send({ update_id: ++uid, message: { message_id: 1, from: { id: 55, is_bot: true }, chat: { id: 55, type: 'private' }, text: 'hola' } })
    expect(tg).toHaveLength(0)
  })
})

describe('consultas: el mismo Copiloto, con la sesión de la persona', () => {
  it('pregunta en palabras normales: responde con las herramientas del panel, como esa persona, y cierra la sesión', async () => {
    await link('laura', 'LAURA234')
    script = [[toolUse('get_today_agenda', {})], [text('Tienes **1 seguimiento atrasado**.\n```mensaje\nHola Ana 👋 ¿seguimos?\n```')]]
    await send(msg(TG.laura, '¿Qué tengo pendiente?'))
    // Sesión de Laura (enlace de un solo uso canjeado al instante) y todas las consultas con SU token.
    expect(sb.find((c) => c.url.endsWith('/auth/v1/admin/generate_link'))!.body).toEqual({ type: 'magiclink', email: 'laura@x.co' })
    expect(rpcCalls('crm_today')[0]!.auth).toBe('Bearer jwt-u2')
    expect(rpcCalls('copilot_claim')[0]!.auth).toBe('Bearer jwt-u2')
    // Solo se cierra la sesión que se abrió (la del panel sigue).
    const logout = sb.find((c) => c.url.includes('/auth/v1/logout'))!
    expect(logout.url).toContain('scope=local')
    expect(logout.auth).toBe('Bearer jwt-u2')
    // El mismo cerebro, con lo propio de Telegram.
    const sys = (claude[0]!.system as { text: string }[])[0]!.text
    expect(sys).toContain('Eres Copiloto')
    expect(sys).toContain('Canal: TELEGRAM')
    expect(JSON.stringify(claude[0]!.messages)).toContain('Laura Asesora, asesor comercial, por Telegram')
    const out = sent(TG.laura).join('\n')
    expect(out).toContain('<b>1 seguimiento atrasado</b>')
    expect(out).toContain('<pre>Hola Ana 👋 ¿seguimos?</pre>')
    expect(tg.some((c) => c.method === 'sendChatAction')).toBe(true)
    expect(memory.u2).toEqual([{ role: 'user', text: '¿Qué tengo pendiente?' }, { role: 'assistant', text: expect.stringContaining('1 seguimiento atrasado') }])
  })

  it('recuerda la conversación de esa persona (y solo la suya)', async () => {
    await link('laura', 'LAURA234')
    await link('pedro', 'PEDRO234')
    memory.u2 = [{ role: 'user', text: 'cupos velero sábado' }, { role: 'assistant', text: 'Hay 6 cupos.' }]
    memory.u3 = [{ role: 'user', text: 'SECRETO DE PEDRO' }, { role: 'assistant', text: 'ok' }]
    script = [[text('Para 4 sí caben.')]]
    await send(msg(TG.laura, '¿y para 4?'))
    expect(rpcCalls('telegram_history')[0]!.body).toEqual({ p_user: 'u2', p_limit: 12 })
    const msgs = JSON.stringify(claude[0]!.messages)
    expect(msgs).toContain('cupos velero sábado')
    expect(msgs).not.toContain('SECRETO DE PEDRO')
    expect(memory.u3).toHaveLength(2)
  })

  it('atajos: /hoy sin IA; /pendientes es una pregunta a Copiloto; /cupos sin datos los pide; /nuevo borra la memoria', async () => {
    await link('laura', 'LAURA234')
    await send(msg(TG.laura, '/hoy'))
    expect(claude).toHaveLength(0)
    expect(sent(TG.laura)[0]).toContain('Tu día')
    expect(sent(TG.laura)[0]).toContain('1 seguimiento atrasado')
    script = [[text('Empieza por Ana.')]]
    await send(msg(TG.laura, '/pendientes'))
    expect(JSON.stringify(claude[0]!.messages)).toContain('¿Qué tengo pendiente hoy?')
    tg = []
    await send(msg(TG.laura, '/cupos'))
    expect(sent(TG.laura)[0]).toContain('¿De qué producto y para qué fecha?')
    expect(claude).toHaveLength(1)
    await send(msg(TG.laura, '/nuevo'))
    expect(memory.u2).toEqual([])
  })

  it('/anuncios: el administrador tiene las herramientas de anuncios; un asesor no', async () => {
    await link('jaider', 'JAIDE234')
    script = [[text('Así van.')]]
    await send(msg(TG.jaider, '/anuncios esta semana'))
    expect(JSON.stringify(claude[0]!.messages)).toContain('¿Cómo van los anuncios esta semana?')
    expect((claude[0]!.tools as { name: string }[]).map((t) => t.name)).toContain('get_ads_performance')
    await link('laura', 'LAURA234')
    script = [[text('Eso solo lo ve el administrador.')]]
    await send(msg(TG.laura, '/anuncios'))
    expect((claude[1]!.tools as { name: string }[]).map((t) => t.name)).not.toContain('get_ads_performance')
  })

  it('si Copiloto no puede responder (tope del día), lo dice con el texto del panel y la pregunta no queda en la memoria', async () => {
    await link('laura', 'LAURA234')
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (String(url).endsWith('/rpc/copilot_claim') ? new Response(JSON.stringify({ message: 'copilot_limit' }), { status: 400 }) : base(url, init)))
    await send(msg(TG.laura, '¿cupos?'))
    expect(sent(TG.laura)[0]).toContain('Llegaste al tope de preguntas a Copiloto de hoy')
    expect(memory.u2).toEqual([])
  })
})

describe('acciones con confirmación', () => {
  const prepare = async () => {
    await link('laura', 'LAURA234')
    script = [[toolUse('prepare_followup', { prospect_id: PID, next_date: addDaysISO(today, 2), note: 'Le mandé precios' })], [text('Te lo dejé listo: confírmalo abajo.')]]
    await send(msg(TG.laura, 'ya le escribí a Ana, el próximo pasado mañana'))
    return actions[0]!
  }

  it('Copiloto la PREPARA (no la hace): llega con botones de confirmar y cancelar, y queda anotada como de Telegram', async () => {
    const a = await prepare()
    expect(a).toMatchObject({ user: 'u2', kind: 'prospect_followup', channel: 'telegram', status: 'pending' })
    expect(rpcCalls('prospect_followup')).toHaveLength(0)
    const card = tg.filter((c) => c.method === 'sendMessage').pop()!
    expect(String(card.body.text)).toContain('Para confirmar:')
    expect(card.body.reply_markup).toEqual({ inline_keyboard: [[{ text: '✅ Confirmar', callback_data: `ok:${a.id}` }, { text: '✖️ Cancelar', callback_data: `no:${a.id}` }]] })
    expect(memory.u2![1]!.text).toContain('[Acciones que preparaste, cada una con su botón para confirmar o cancelar: «Registrar seguimiento de Ana Ruiz')
  })

  it('confirmar: se hace UNA vez con la función del panel y la sesión de quien confirma; el mensaje muestra el resultado real', async () => {
    const a = await prepare()
    tg = []
    sb = []
    await send(tap(TG.laura, `ok:${a.id}`))
    expect(rpcCalls('craby_action_claim')[0]!.auth).toBe('Bearer jwt-u2')
    expect(rpcCalls('prospect_followup')).toHaveLength(1)
    expect(rpcCalls('prospect_followup')[0]!.auth).toBe('Bearer jwt-u2')
    expect(tg.find((c) => c.method === 'answerCallbackQuery')!.body.text).toBe('Confirmando…')
    expect(tg.find((c) => c.method === 'editMessageReplyMarkup')!.body.reply_markup).toEqual({ inline_keyboard: [] })
    expect(edits().pop()).toContain('✅ <b>Hecho.</b> Seguimiento registrado.')
    expect(memory.u2!.pop()!.text).toContain('confirmada y hecha (el panel respondió: Seguimiento registrado.')
    // Un segundo toque (duplicado) no la repite ni pisa el resultado.
    tg = []
    await send(tap(TG.laura, `ok:${a.id}`))
    expect(rpcCalls('prospect_followup')).toHaveLength(1)
    expect(edits()).toHaveLength(0)
  })

  it('rechazar: queda cancelada y no se hace nada', async () => {
    const a = await prepare()
    tg = []
    await send(tap(TG.laura, `no:${a.id}`))
    expect(a.status).toBe('cancelled')
    expect(rpcCalls('prospect_followup')).toHaveLength(0)
    expect(edits().pop()).toContain('Cancelada.')
    expect(memory.u2!.pop()!.text).toBe('[Acción «Registrar seguimiento de Ana Ruiz»: cancelada por el asesor]')
  })

  it('vencida (más de 15 minutos): no se hace y lo dice', async () => {
    const a = await prepare()
    a.expired = true
    tg = []
    await send(tap(TG.laura, `ok:${a.id}`))
    expect(rpcCalls('prospect_followup')).toHaveLength(0)
    expect(edits().pop()).toContain('Esa acción venció')
  })

  it('otra persona no puede confirmar una acción ajena (la base solo se la deja a quien la preparó)', async () => {
    const a = await prepare()
    await link('pedro', 'PEDRO234')
    await send(tap(TG.pedro, `ok:${a.id}`))
    expect(rpcCalls('craby_action_claim')[0]!.auth).toBe('Bearer jwt-u3')
    expect(a.status).toBe('pending')
    expect(rpcCalls('prospect_followup')).toHaveLength(0)
    expect(edits().pop()).toContain('No se hizo')
  })

  it('un botón de alguien sin vínculo: no hace nada', async () => {
    const a = await prepare()
    tg = []
    await send(tap(TG.stranger, `ok:${a.id}`))
    expect(tg.map((c) => c.method)).toEqual(['answerCallbackQuery'])
    expect(a.status).toBe('pending')
  })

  it('enviar una cotización desde Telegram: al confirmar se mandan los 4 mensajes de siempre (en el servidor) y se informa cómo salió', async () => {
    await link('laura', 'LAURA234')
    script = [[toolUse('prepare_send_quote', { quote_id: QID })], [text('Lista para enviar.')]]
    await send(msg(TG.laura, 'envíale la cotización a Luis'))
    const a = actions[0]!
    expect(a.kind).toBe('quote_send')
    await send(tap(TG.laura, `ok:${a.id}`))
    expect(quoteSendMock.calls).toEqual([`jwt-u2:${QID}`])
    expect(edits().pop()).toContain('Cotización enviada por WhatsApp')
  })
})

describe('duplicados y seguridad del aviso', () => {
  it('la misma actualización de Telegram dos veces: se procesa una sola vez', async () => {
    await link('laura', 'LAURA234')
    script = [[text('Hola Laura.')], [text('Otra vez.')]]
    const u = msg(TG.laura, 'hola')
    await send(u)
    await send(u)
    expect(claude).toHaveLength(1)
    expect(sent(TG.laura)).toHaveLength(1)
  })

  it('el aviso exige el secreto de Telegram (sin él: 401 y no se procesa nada)', async () => {
    const req = (secret?: string) => new Request(`${SITE}/api/admin/telegram/webhook`, { method: 'POST', headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {}, body: JSON.stringify(msg(TG.stranger, 'hola')) })
    const { handle } = await import('./_lib/http.js')
    expect((await handle(() => telegramWebhook(req()))).status).toBe(401)
    expect((await handle(() => telegramWebhook(req('otro-secreto')))).status).toBe(401)
    expect(pending.list).toHaveLength(0)
    const okRes = await handle(() => telegramWebhook(req(webhookSecret(TOKEN))))
    expect(okRes.status).toBe(200)
    await Promise.all(pending.list)
    expect(sent(TG.stranger)[0]).toContain('vincula tu cuenta')
    // Sin la llave del bot configurada, la ruta no existe.
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '')
    expect((await handle(() => telegramWebhook(req(webhookSecret(TOKEN))))).status).toBe(404)
  })
})

describe('resúmenes programados', () => {
  it('a cada persona que le toca: se aparta, se arma con SU sesión, se manda y se anota (una sola vez)', async () => {
    due.morning = [LAURA, PEDRO]
    due.evening = [LAURA]
    const r = await runTelegramSummaries(6)
    expect(r).toEqual({ sent: 3, failed: 0 })
    expect(notif).toEqual({ 'u2:morning': 'sent', 'u3:morning': 'sent', 'u2:evening': 'sent' })
    const laura = sent(7002)
    expect(laura[0]).toContain('Buenos días, Laura')
    expect(laura[1]).toContain('Cierre del día, Laura')
    expect(laura[1]).toContain('Hoy vendiste <b>1 reserva</b>')
    expect(rpcCalls('crm_today').map((c) => c.auth).sort()).toEqual(['Bearer jwt-u2', 'Bearer jwt-u2', 'Bearer jwt-u3'])
    expect(sb.filter((c) => c.url.includes('/auth/v1/logout'))).toHaveLength(3)
    // La siguiente revisión no repite nada (ya están apartados).
    tg = []
    expect(await runTelegramSummaries(6)).toEqual({ sent: 0, failed: 0 })
    expect(sent()).toHaveLength(0)
  })

  it('si Telegram lo rechaza (bot bloqueado), queda anotado como fallido y en Integraciones; los demás salen', async () => {
    due.morning = [LAURA, PEDRO]
    blockedChats.add(7002)
    expect(await runTelegramSummaries(6)).toEqual({ sent: 1, failed: 1 })
    expect(notif['u2:morning']).toBe('failed:telegram_403')
    expect(notif['u3:morning']).toBe('sent')
    expect(sb.find((c) => c.url.endsWith('/rest/v1/integration_log'))!.body).toMatchObject({ source: 'telegram', level: 'warning' })
  })

  it('como mucho N por revisión; sin la llave del bot, nada', async () => {
    due.morning = [LAURA, PEDRO, JAIDER]
    expect((await runTelegramSummaries(2)).sent).toBe(2)
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '')
    expect(await runTelegramSummaries(6)).toEqual({ sent: 0, failed: 0 })
  })
})

describe('panel: conectar el bot y vincular', () => {
  const admin = { token: 'jwt-u1', me: { id: 'u1', role: 'admin', full_name: 'Jaider Sánchez', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
  const advisor = { token: 'jwt-u2', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session

  it('conectar: revisa la llave, guarda el @ del bot, registra el aviso con su secreto y prueba la sesión; la llave nunca sale', async () => {
    const r = await (await telegramConnect(admin)).json()
    expect(r).toEqual({ bot_username: 'copilotoparasail_bot', webhook: true, probe: 401, session_ok: true })
    const hook = tg.find((c) => c.method === 'setWebhook')!.body
    expect(hook).toMatchObject({ url: `${SITE}/api/admin/telegram/webhook`, secret_token: webhookSecret(TOKEN), allowed_updates: ['message', 'callback_query'], drop_pending_updates: true })
    expect(rpcCalls('telegram_set_bot')[0]!.body).toEqual({ p_username: 'copilotoparasail_bot' })
    const summary = await (await telegramAdmin(admin)).text()
    expect(summary).not.toContain(TOKEN)
    expect(JSON.parse(summary)).toMatchObject({ configured: true, webhook: { connected: true, pending: 0 } })
  })

  it('conectar es solo del administrador', async () => {
    await expect(telegramConnect(advisor)).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('el código para vincular trae el enlace directo al bot', async () => {
    expect(await (await telegramCode(advisor)).json()).toMatchObject({ code: 'LAURA234', link: 'https://t.me/copilotoparasail_bot?start=LAURA234' })
  })
})

describe('formato para Telegram', () => {
  it('escapa el HTML, convierte la negrita y los bloques de mensaje', () => {
    expect(toHtml('**Ana** <debe> $380 & más\n```mensaje\nHola <Ana>\n```')).toBe('<b>Ana</b> &lt;debe&gt; $380 &amp; más\n✉️ <i>Mensaje para copiar:</i>\n<pre>Hola &lt;Ana&gt;</pre>')
  })

  it('las tarjetas son enlaces al panel (que pide iniciar sesión como siempre)', () => {
    expect(cardsHtml([{ kind: 'reserva', id: 'x', title: 'Ana <R>', subtitle: 'Velero', href: '#/admin/reservas/x' }], SITE)).toBe('📅 <b>Ana &lt;R&gt;</b> · Velero\n<a href="https://parasail.test/admin#/admin/reservas/x">Abrir en el panel</a>')
  })

  it('parte los mensajes largos por párrafos', () => {
    const parts = chunks(Array.from({ length: 30 }, (_, i) => `Párrafo ${i} ${'x'.repeat(300)}`).join('\n\n'), 1000)
    expect(parts.length).toBeGreaterThan(5)
    expect(parts.every((p) => p.length <= 1000)).toBe(true)
  })

  it('la memoria se vuelve una conversación alternada que empieza y termina con la persona', () => {
    expect(buildTurns([{ role: 'assistant', text: 'huérfano' }, { role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }, { role: 'assistant', text: '[Acción: hecha]' }], 'c')).toEqual([
      { role: 'user', text: 'a' }, { role: 'assistant', text: 'b\n\n[Acción: hecha]' }, { role: 'user', text: 'c' },
    ])
  })
})
