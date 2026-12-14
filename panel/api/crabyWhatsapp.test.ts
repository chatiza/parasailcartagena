// @vitest-environment node
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { setAiClientForTests } from './_lib/aiAssist.js'
import { todayInColombia } from './_lib/validate.js'
import { addDaysISO } from '../src/lib/dates.js'
import { ApiError, json } from './_lib/http.js'
import type { Session } from './_lib/admin/session.js'

/**
 * Copiloto en WhatsApp (número exclusivo del equipo con la API oficial de Meta). Un «mundo» falso (Supabase con sus reglas, Meta y Claude
 * guionado): firma del aviso, verificación, vinculación, quien no está vinculado, consultas, acciones con botones (confirmar, cancelar,
 * doble toque, de otra persona), duplicados y atrasados, resúmenes con la regla de las 24 horas y conectar.
 */

const pending = vi.hoisted(() => ({ list: [] as Promise<unknown>[] }))
vi.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => void pending.list.push(p) }))
const quoteSendMock = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('./_lib/admin/quotes.js', async (orig) => ({
  ...(await orig<object>()),
  quoteSend: vi.fn(async (s: Session, id: string) => {
    quoteSendMock.calls.push(`${s.token}:${id}`)
    return json({ ok: true, confirmed: true })
  }),
}))

const { processMessage, processWebhook, whatsappWebhook, whatsappVerify, parseCommand } = await import('./_lib/whatsapp/handler.js')
const { runWhatsappSummaries, briefLine } = await import('./_lib/whatsapp/summary.js')
const { whatsappConnect, whatsappCode, whatsappAdmin } = await import('./_lib/whatsapp/admin.js')
const { toWa, htmlToWa, actionWa } = await import('./_lib/whatsapp/format.js')
const { verifyToken, waConfig } = await import('./_lib/whatsapp/cloud.js')

const TOKEN = 'EAAG-system-user-token'
const PHONE_ID = '1122334455'
const SECRET = 'app-secret-123'
const SB = 'https://x.supabase.co'
const SITE = 'https://parasail.test'
const GRAPH = 'https://graph.facebook.com/v23.0'
const PID = 'a0000000-0000-4000-8000-0000000000a1'
const QID = 'a0000000-0000-4000-8000-0000000000b1'
const today = todayInColombia()

interface Person { user_id: string; email: string; name: string; role: 'admin' | 'advisor' }
const JAIDER: Person = { user_id: 'u1', email: 'jaider@x.co', name: 'Jaider Sánchez', role: 'admin' }
const LAURA: Person = { user_id: 'u2', email: 'laura@x.co', name: 'Laura Asesora', role: 'advisor' }
const PEDRO: Person = { user_id: 'u3', email: 'pedro@x.co', name: 'Pedro Asesor', role: 'advisor' }
const PEOPLE: Record<string, Person> = { u1: JAIDER, u2: LAURA, u3: PEDRO }
const WA = { jaider: '573001000001', laura: '573001000002', pedro: '573001000003', stranger: '573009999999' }

type Block = Record<string, unknown>
interface Action { id: string; user: string; kind: string; target: string; params: Record<string, unknown>; summary: string; channel: string; status: string; expired?: boolean }
interface DueRow { user: Person; window_open: boolean; template: string | null }
let codes: Record<string, string>
let links: Record<string, { user: string; active: boolean }>
let seen: Set<string>
let memory: Record<string, { role: string; text: string }[]>
let actions: Action[]
let meta: { path: string; body: Record<string, unknown>; auth?: string }[]
let sb: { url: string; method: string; body?: Record<string, unknown>; auth?: string }[]
let claude: Record<string, unknown>[]
let script: Block[][]
let waOn: boolean
let due: Record<string, DueRow[]>
let notif: Record<string, string>
let msgId: number

const toolUse = (name: string, input: Record<string, unknown>, id = `tu_${name}`): Block => ({ type: 'tool_use', id, name, input })
const text = (t: string): Block => ({ type: 'text', text: t })

beforeEach(() => {
  pending.list = []
  quoteSendMock.calls = []
  codes = { LAURA234: 'u2', JADER234: 'u1', PEDRX234: 'u3' }
  links = {}
  seen = new Set()
  memory = {}
  actions = []
  meta = []
  sb = []
  claude = []
  script = []
  waOn = true
  due = { morning: [], evening: [] }
  notif = {}
  msgId = 0
  for (const [k, v] of Object.entries({
    SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: 'sk-ant-test', SITE_URL: SITE, VITE_WHATSAPP_NUMBER: '573150000000',
    WHATSAPP_CRABY_TOKEN: TOKEN, WHATSAPP_CRABY_PHONE_ID: PHONE_ID, WHATSAPP_CRABY_APP_SECRET: SECRET,
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string>; redirect?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const fail = (message: string) => ok({ message }, 400)
    const auth = new Headers(init.headers).get('authorization') ?? undefined
    // ---------------- Meta (Graph API) ----------------
    if (u.startsWith('https://graph.facebook.com/')) {
      const path = u.slice(GRAPH.length + 1)
      meta.push({ path, body: body ?? {}, auth })
      if (path.startsWith(`${PHONE_ID}?fields=`)) return ok({ id: PHONE_ID, display_phone_number: '+57 300 111 2233', verified_name: 'Copiloto Parasail Cartagena', quality_rating: 'GREEN' })
      if (path === `${PHONE_ID}/messages`) {
        expect(auth).toBe(`Bearer ${TOKEN}`)
        if (body?.status === 'read') return ok({ success: true })
        return ok({ messaging_product: 'whatsapp', messages: [{ id: `wamid.out${++msgId}` }] })
      }
      return ok({ success: true })
    }
    if (u.startsWith(SITE)) return ok({ error: 'unauthorized' }, 401)
    sb.push({ url: u, method: init.method ?? 'GET', body, auth })
    const userOf = () => (auth?.startsWith('Bearer jwt-') ? auth.slice('Bearer jwt-'.length) : null)
    // ---------------- Supabase Auth ----------------
    if (u.endsWith('/auth/v1/admin/generate_link')) {
      const p = Object.values(PEOPLE).find((x) => x.email === body?.email)
      return p ? ok({ hashed_token: `hash-${p.user_id}` }) : ok({ msg: 'not found' }, 404)
    }
    if (u.endsWith('/auth/v1/verify')) {
      const id = String(body?.token_hash ?? '').replace('hash-', '')
      return PEOPLE[id] ? ok({ access_token: `jwt-${id}` }) : ok({ msg: 'invalid' }, 403)
    }
    if (u.includes('/auth/v1/logout')) return new Response(null, { status: 204 })
    if (u.includes('/auth/v1/admin/users/')) return ok({ id: 'u1', email: JAIDER.email })
    if (u.endsWith('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    // ---------------- Base de datos ----------------
    const rpc = /\/rpc\/([a-z_]+)$/.exec(u)?.[1]
    const me = userOf()
    if (rpc?.startsWith('craby_wa_') && !['craby_wa_unlink', 'craby_wa_my_status', 'craby_wa_link_code', 'craby_wa_admin_summary'].includes(rpc)) expect(auth).toBe('Bearer service')
    switch (rpc) {
      case 'app_me': {
        const p = me ? PEOPLE[me] : null
        return ok(p ? { id: p.user_id, role: p.role, full_name: p.name, provider_id: null, provider_name: null } : null)
      }
      case 'craby_wa_seen': {
        const id = String(body!.p_message_id)
        const fresh = !seen.has(id)
        seen.add(id)
        return ok(fresh)
      }
      case 'craby_wa_link_claim': {
        const user = codes[String(body!.p_code)]
        if (!user) return ok({ status: 'invalid_code' })
        const other = Object.entries(links).find(([w, l]) => w === body!.p_wa && l.user !== user && l.active)
        if (other) return ok({ status: 'wa_in_use' })
        delete codes[String(body!.p_code)]
        links[String(body!.p_wa)] = { user, active: true }
        memory[user] = []
        return ok({ status: 'ok', user_id: user, name: PEOPLE[user]!.name, role: PEOPLE[user]!.role })
      }
      case 'craby_wa_identity': {
        const l = links[String(body!.p_wa)]
        if (!l) return ok({ status: 'unlinked' })
        if (!l.active) return ok({ status: 'revoked' })
        if (!waOn) return ok({ status: 'off' })
        const p = PEOPLE[l.user]!
        return ok({ status: 'ok', user_id: p.user_id, email: p.email, name: p.name, role: p.role, wa_id: body!.p_wa })
      }
      case 'craby_wa_history': return ok((memory[body!.p_user as string] ?? []).slice(-(body!.p_limit as number)))
      case 'craby_wa_remember': (memory[body!.p_user as string] ??= []).push({ role: String(body!.p_role), text: String(body!.p_text) }); return new Response(null, { status: 204 })
      case 'craby_wa_forget': memory[body!.p_user as string] = []; return new Response(null, { status: 204 })
      case 'craby_wa_unlink': {
        for (const l of Object.values(links)) if (l.user === me) l.active = false
        return new Response(null, { status: 204 })
      }
      case 'craby_wa_notifications_due': return ok((due[String(body!.p_kind)] ?? []).map((d) => ({ ...d.user, wa_id: `57300100000${d.user.user_id.slice(1)}`, window_open: d.window_open, template: d.template, template_lang: 'es_CO' })))
      case 'craby_wa_notification_claim': {
        const k = `${String(body!.p_user)}:${String(body!.p_kind)}`
        if (notif[k]) return ok(false)
        notif[k] = 'sending'
        return ok(true)
      }
      case 'craby_wa_notification_done': notif[`${String(body!.p_user)}:${String(body!.p_kind)}`] = `${String(body!.p_status)}:${String(body!.p_via)}${body!.p_error ? `:${String(body!.p_error)}` : ''}`; return ok(true)
      case 'craby_wa_set_number': return new Response(null, { status: 204 })
      case 'craby_wa_link_code': return ok({ code: 'LAURA234', expires_at: '2026-11-19T16:10:00Z', phone_digits: '573001112233', display_phone: '+57 300 111 2233' })
      case 'craby_wa_admin_summary': return ok({ settings: { enabled: true }, links: [], notifications_7d: { sent: 0, failed: 0, template: 0 }, actions_7d: 0 })
      case 'copilot_claim': return ok({ id: 11, guide: '', used_today: 3, daily_limit: 40 })
      case 'copilot_finish': case 'craby_action_finish': return new Response(null, { status: 204 })
      case 'craby_action_propose': {
        const id = `a0000000-0000-4000-8000-${String(actions.length + 1).padStart(12, '0')}`
        actions.push({ id, user: me!, kind: String(body!.p_kind), target: String(body!.p_target), params: body!.p_params as Record<string, unknown>, summary: String(body!.p_summary), channel: String(body!.p_channel), status: 'pending' })
        return ok({ id, expires_at: '2026-11-19T16:15:00Z', reused: false })
      }
      case 'craby_action_claim': case 'craby_action_cancel': {
        const a = actions.find((x) => x.id === body!.p_id && x.user === me)
        if (!a) return fail('not_found')
        if (a.status !== 'pending') return fail('action_used')
        if (rpc === 'craby_action_claim' && a.expired) return fail('action_expired')
        a.status = rpc === 'craby_action_claim' ? 'executing' : 'cancelled'
        return rpc === 'craby_action_claim' ? ok({ id: a.id, kind: a.kind, target_id: a.target, params: a.params, summary: a.summary }) : new Response(null, { status: 204 })
      }
      case 'crm_today': return ok({ counts: { total: 3, due: 2, late: 1, hot: 0, expiring: 0, fresh: 0, leads: 0 } })
      case 'team_month': return ok({ me: null, sales: [] })
      case undefined: break
      default: return new Response(null, { status: 204 })
    }
    if (u.includes('/rest/v1/ops_bookings?')) return new Response(JSON.stringify([{ id: 'b1', date: today, adults: 2, children: 0, payable_cop: 100, paid_cop: 100, attendance_status: 'pending' }]), { status: 200, headers: { 'content-range': '0-0/1' } })
    if (u.includes('/rest/v1/sale_products?')) return ok([])
    if (u.includes('/rest/v1/prospects?id=eq.')) return ok(u.includes(PID) ? [{ id: PID, holder_name: 'Ana Ruiz', holder_phone: '+573001112233', wa_handle_id: null, status: 'open', owner_id: 'u2', plan: 'Parasail', plan_date: null, followup_date: null }] : [])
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

let mid = 0
const now = () => String(Math.floor(Date.now() / 1000))
const msg = (from: string, body: string) => ({ from, id: `wamid.in${++mid}`, timestamp: now(), type: 'text', text: { body } })
const tap = (from: string, id: string) => ({ from, id: `wamid.in${++mid}`, timestamp: now(), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } })
const cfg = () => waConfig()!
const send = (m: ReturnType<typeof msg> | ReturnType<typeof tap>, name = 'Laura') => processMessage(cfg(), m, name)
/** Lo que Copiloto le mandó a ese WhatsApp: los textos, y de los mensajes con botones, el cuerpo. */
const out = (to?: string) => meta.filter((c) => c.path === `${PHONE_ID}/messages` && !c.body.status && (to === undefined || c.body.to === to))
const texts = (to?: string) => out(to).map((c) => String((c.body.text as { body?: string } | undefined)?.body ?? ((c.body.interactive as { body?: { text?: string } } | undefined)?.body?.text) ?? ''))
const rpcCalls = (fn: string) => sb.filter((c) => c.url.endsWith(`/rpc/${fn}`))
/** Vincula ese WhatsApp con el código solo (el formato «Copiloto CÓDIGO» del enlace del panel lo prueba «vinculación segura»). */
const link = async (who: keyof typeof WA, code: string) => {
  await send(msg(WA[who], code))
  meta = []
  sb = []
}

describe('el aviso de Meta', () => {
  const hook = (raw: string, sig: string | null) => new Request(`${SITE}/api/admin/whatsapp/webhook`, { method: 'POST', body: raw, headers: sig ? { 'x-hub-signature-256': sig } : {} })
  const sign = (raw: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
  const payload = (phoneId = PHONE_ID) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneId }, contacts: [{ wa_id: WA.stranger, profile: { name: 'Alguien' } }], messages: [msg(WA.stranger, 'hola')] } }] }] })

  it('sin la firma de Meta, o con otra firma: 401 y no se procesa nada', async () => {
    const raw = payload()
    await expect(whatsappWebhook(hook(raw, null))).rejects.toMatchObject({ status: 401 })
    await expect(whatsappWebhook(hook(raw, sign(raw, 'otro-secreto')))).rejects.toMatchObject({ status: 401 })
    expect(pending.list).toHaveLength(0)
    const res = await whatsappWebhook(hook(raw, sign(raw)))
    expect(res.status).toBe(200)
    await Promise.all(pending.list)
    expect(texts(WA.stranger)[0]).toContain('solo para el equipo')
  })

  it('solo atiende al número de Copiloto (los demás números de la cuenta se ignoran)', async () => {
    await processWebhook(cfg(), JSON.parse(payload('999')) as never)
    expect(out()).toHaveLength(0)
    expect(rpcCalls('craby_wa_seen')).toHaveLength(0)
  })

  it('verificación al registrar el aviso: responde el «challenge» solo con la clave correcta', async () => {
    const ok = whatsappVerify(new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': verifyToken(SECRET), 'hub.challenge': '12345' }))
    expect(await ok.text()).toBe('12345')
    expect(() => whatsappVerify(new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'adivinada', 'hub.challenge': '12345' }))).toThrow(ApiError)
  })

  it('el mismo mensaje dos veces (reintento de Meta): se responde una sola vez; uno con más de 30 minutos de atraso, no se responde', async () => {
    const m = msg(WA.stranger, 'hola')
    await send(m)
    await send(m)
    expect(out(WA.stranger)).toHaveLength(1)
    meta = []
    await send({ ...msg(WA.stranger, 'hola'), timestamp: String(Math.floor(Date.now() / 1000) - 31 * 60) })
    expect(out()).toHaveLength(0)
  })
})

describe('vinculación segura', () => {
  it('el asesor manda el código que dejó escrito el enlace del panel y queda identificado por su WhatsApp', async () => {
    await send(msg(WA.laura, 'Copiloto LAURA234'))
    expect(rpcCalls('craby_wa_link_claim')[0]!.body).toEqual({ p_code: 'LAURA234', p_wa: WA.laura, p_name: 'Laura' })
    expect(texts(WA.laura)[0]).toContain('Tu WhatsApp quedó vinculado a Copiloto como asesor')
    // Y el menú con botones para empezar.
    const menu = out(WA.laura).pop()!.body.interactive as { action: { buttons: { reply: { id: string } }[] } }
    expect(menu.action.buttons.map((b) => b.reply.id)).toEqual(['cmd:hoy', 'cmd:pendientes', 'cmd:ventas'])
  })

  it('solo el código (sin importar mayúsculas) también sirve; un código que no sirve no vincula', async () => {
    await send(msg(WA.jaider, 'jader234'))
    expect(texts(WA.jaider)[0]).toContain('como administrador')
    await send(msg(WA.pedro, 'ZZZZ2345'))
    expect(texts(WA.pedro)[0]).toContain('Ese código no sirve o ya venció')
    expect(links[WA.pedro]).toBeUndefined()
  })

  it('con el acceso revocado: no responde datos, pero un código nuevo del panel lo vuelve a vincular', async () => {
    links[WA.laura] = { user: 'u2', active: false }
    await send(msg(WA.laura, '¿cupos?'))
    expect(texts(WA.laura)[0]).toContain('desactivado')
    expect(claude).toHaveLength(0)
    meta = []
    await send(msg(WA.laura, 'LAURA234'))
    expect(texts(WA.laura)[0]).toContain('Tu WhatsApp quedó vinculado')
    expect(links[WA.laura]).toEqual({ user: 'u2', active: true })
  })

  it('un WhatsApp ya vinculado a otra persona no se puede usar con otro código (lo rechaza la base y lo dice)', async () => {
    links[WA.pedro] = { user: 'u3', active: false }
    // La base responde que ese WhatsApp sigue activo para otra persona.
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (String(url).endsWith('/rpc/craby_wa_link_claim') ? new Response(JSON.stringify({ status: 'wa_in_use' }), { status: 200 }) : base(url, init)))
    await send(msg(WA.pedro, 'PEDRX234'))
    expect(texts(WA.pedro)[0]).toContain('ya está vinculado a otra persona')
  })

  it('quien no está vinculado (un cliente que encontró el número) no ve ni un dato: se le dice que es del equipo y a dónde escribir', async () => {
    await send(msg(WA.stranger, '¿cuánto cuesta el parasail?'))
    const t = texts(WA.stranger)[0]!
    expect(t).toContain('solo para el equipo')
    expect(t).toContain('https://wa.me/573150000000')
    expect(claude).toHaveLength(0)
    expect(sb.some((c) => c.url.endsWith('/auth/v1/admin/generate_link'))).toBe(false)
  })

  it('revocado o apagado: no responde con datos', async () => {
    await link('laura', 'LAURA234')
    links[WA.laura]!.active = false
    await send(msg(WA.laura, '¿cupos?'))
    expect(texts(WA.laura)[0]).toContain('desactivado')
    links[WA.laura]!.active = true
    waOn = false
    await send(msg(WA.laura, '¿cupos?'))
    expect(texts(WA.laura)[1]).toContain('apagado')
    expect(claude).toHaveLength(0)
  })
})

describe('consultas: el mismo Copiloto, con la sesión de la persona', () => {
  it('responde con las herramientas del panel como esa persona; el mensaje para el cliente sale aparte', async () => {
    await link('laura', 'LAURA234')
    script = [[toolUse('get_today_agenda', {})], [text('Tienes **1 seguimiento atrasado**.\n```mensaje\nHola Ana 👋 ¿seguimos?\n```\nEscríbele hoy.')]]
    await send(msg(WA.laura, '¿Qué tengo pendiente?'))
    expect(rpcCalls('crm_today')[0]!.auth).toBe('Bearer jwt-u2')
    const sys = (claude[0]!.system as { text: string }[])[0]!.text
    expect(sys).toContain('Canal: WHATSAPP')
    expect(sys).not.toContain('Canal: TELEGRAM')
    expect(JSON.stringify(claude[0]!.messages)).toContain('Laura Asesora, asesor comercial, por WhatsApp')
    const t = texts(WA.laura)
    expect(t[0]).toContain('Tienes *1 seguimiento atrasado*.')
    expect(t[0]).toContain('te lo mando aparte')
    expect(t[1]).toBe('Hola Ana 👋 ¿seguimos?')
    // Leído y «escribiendo…» mientras piensa.
    expect(meta.some((c) => c.body.status === 'read' && (c.body.typing_indicator as { type: string }).type === 'text')).toBe(true)
    expect(memory.u2).toEqual([{ role: 'user', text: '¿Qué tengo pendiente?' }, { role: 'assistant', text: expect.stringContaining('1 seguimiento atrasado') }])
  })

  it('recuerda la conversación de esa persona (y solo la suya)', async () => {
    await link('laura', 'LAURA234')
    await link('pedro', 'PEDRX234')
    memory.u2 = [{ role: 'user', text: 'cupos parasail sábado' }, { role: 'assistant', text: 'Hay 6 cupos.' }]
    memory.u3 = [{ role: 'user', text: 'SECRETO DE PEDRO' }, { role: 'assistant', text: 'ok' }]
    script = [[text('Para 4 sí caben.')]]
    await send(msg(WA.laura, '¿y para 4?'))
    expect(rpcCalls('craby_wa_history')[0]!.body).toEqual({ p_user: 'u2', p_limit: 12 })
    const msgs = JSON.stringify(claude[0]!.messages)
    expect(msgs).toContain('cupos parasail sábado')
    expect(msgs).not.toContain('SECRETO DE PEDRO')
  })

  it('palabras clave: «hoy» sin IA; «pendientes» es una pregunta; «/cupos» sin datos los pide; «nuevo» borra la memoria; el botón «Mi día» también', async () => {
    await link('laura', 'LAURA234')
    await send(msg(WA.laura, 'Hoy'))
    expect(claude).toHaveLength(0)
    expect(texts(WA.laura)[0]).toContain('*Tu día*')
    expect(texts(WA.laura)[0]).toContain('1 seguimiento atrasado')
    script = [[text('Empieza por Ana.')]]
    await send(msg(WA.laura, 'pendientes'))
    expect(JSON.stringify(claude[0]!.messages)).toContain('¿Qué tengo pendiente hoy?')
    meta = []
    await send(msg(WA.laura, '/cupos'))
    expect(texts(WA.laura)[0]).toContain('¿De qué producto y para qué fecha?')
    await send(msg(WA.laura, 'nuevo'))
    expect(memory.u2).toEqual([])
    meta = []
    await send(tap(WA.laura, 'cmd:hoy'))
    expect(texts(WA.laura)[0]).toContain('*Tu día*')
    expect(claude).toHaveLength(1)
  })

  it('«desvincular» desde WhatsApp quita el vínculo con la sesión de la persona', async () => {
    await link('laura', 'LAURA234')
    await send(msg(WA.laura, 'desvincular'))
    expect(rpcCalls('craby_wa_unlink')[0]!.auth).toBe('Bearer jwt-u2')
    expect(links[WA.laura]!.active).toBe(false)
  })

  it('audios, fotos y demás: dice que por ahora solo entiende texto', async () => {
    await link('laura', 'LAURA234')
    await send({ from: WA.laura, id: 'wamid.audio', timestamp: now(), type: 'audio' } as never)
    expect(texts(WA.laura)[0]).toContain('solo entiendo mensajes de texto')
  })
})

describe('acciones con confirmación (botones de WhatsApp)', () => {
  const prepare = async () => {
    await link('laura', 'LAURA234')
    script = [[toolUse('prepare_followup', { prospect_id: PID, next_date: addDaysISO(today, 2), note: 'Le mandé precios' })], [text('Te lo dejé listo: confírmalo abajo.')]]
    await send(msg(WA.laura, 'ya le escribí a Ana, el próximo pasado mañana'))
    return actions[0]!
  }

  it('Copiloto la PREPARA (no la hace): llega con los botones Confirmar y Cancelar, y queda anotada como de WhatsApp', async () => {
    const a = await prepare()
    expect(a).toMatchObject({ user: 'u2', kind: 'prospect_followup', channel: 'whatsapp', status: 'pending' })
    expect(rpcCalls('prospect_followup')).toHaveLength(0)
    const card = out(WA.laura).pop()!.body
    expect(card.type).toBe('interactive')
    const i = card.interactive as { body: { text: string }; action: { buttons: { reply: { id: string; title: string } }[] } }
    expect(i.body.text).toContain('*Para confirmar:* Registrar seguimiento de Ana Ruiz')
    expect(i.action.buttons.map((b) => b.reply)).toEqual([{ id: `ok:${a.id}`, title: '✅ Confirmar' }, { id: `no:${a.id}`, title: '✖️ Cancelar' }])
  })

  it('confirmar: se hace UNA vez con la sesión de quien confirma; un segundo toque solo recibe «ya se había procesado»', async () => {
    const a = await prepare()
    meta = []
    sb = []
    await send(tap(WA.laura, `ok:${a.id}`))
    expect(rpcCalls('craby_action_claim')[0]!.auth).toBe('Bearer jwt-u2')
    expect(rpcCalls('prospect_followup')).toHaveLength(1)
    expect(texts(WA.laura).pop()).toContain('✅ *Hecho:* Registrar seguimiento de Ana Ruiz')
    expect(memory.u2!.pop()!.text).toContain('confirmada y hecha')
    meta = []
    await send(tap(WA.laura, `ok:${a.id}`))
    expect(rpcCalls('prospect_followup')).toHaveLength(1)
    expect(texts(WA.laura)).toEqual(['Esa acción ya se había procesado: no hice nada más.'])
  })

  it('cancelar: no se hace nada; vencida: lo dice', async () => {
    const a = await prepare()
    meta = []
    await send(tap(WA.laura, `no:${a.id}`))
    expect(a.status).toBe('cancelled')
    expect(texts(WA.laura)[0]).toContain('Cancelada')
    script = [[toolUse('prepare_followup', { prospect_id: PID, next_date: addDaysISO(today, 3) })], [text('Listo.')]]
    await send(msg(WA.laura, 'mejor en 3 días'))
    const b = actions[1]!
    b.expired = true
    meta = []
    await send(tap(WA.laura, `ok:${b.id}`))
    expect(texts(WA.laura)[0]).toContain('No se hizo')
    expect(rpcCalls('prospect_followup')).toHaveLength(0)
  })

  it('otra persona no puede confirmar una acción ajena', async () => {
    const a = await prepare()
    await link('pedro', 'PEDRX234')
    await send(tap(WA.pedro, `ok:${a.id}`))
    expect(a.status).toBe('pending')
    expect(rpcCalls('prospect_followup')).toHaveLength(0)
  })

  it('enviar una cotización: al confirmar se mandan los 4 mensajes de siempre y se informa cómo salió', async () => {
    await link('laura', 'LAURA234')
    script = [[toolUse('prepare_send_quote', { quote_id: QID })], [text('Lista para enviar.')]]
    await send(msg(WA.laura, 'mándale la cotización a Luis'))
    const a = actions[0]!
    expect(a.kind).toBe('quote_send')
    meta = []
    await send(tap(WA.laura, `ok:${a.id}`))
    expect(quoteSendMock.calls).toEqual([`jwt-u2:${QID}`])
    expect(texts(WA.laura).pop()).toContain('Cotización enviada por WhatsApp')
  })
})

describe('resúmenes programados y la regla de las 24 horas', () => {
  it('ventana abierta: el resumen completo como texto (gratis); cerrada: la plantilla con nombre, resumen en una línea y botón', async () => {
    due.morning = [{ user: LAURA, window_open: true, template: 'craby_resumen_manana' }, { user: PEDRO, window_open: false, template: 'craby_resumen_manana' }]
    const r = await runWhatsappSummaries()
    expect(r).toEqual({ sent: 2, failed: 0 })
    expect(texts('573001000002')[0]).toContain('*Buenos días, Laura.*')
    const tpl = out('573001000003')[0]!.body
    expect(tpl.type).toBe('template')
    expect(tpl.template).toEqual({
      name: 'craby_resumen_manana',
      language: { code: 'es_CO' },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: 'Pedro' }, { type: 'text', text: expect.stringMatching(/^hoy 1 reserva .*· 3 pendientes$/) }] },
        { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'cmd:hoy' }] },
      ],
    })
    expect(String((tpl.template as { components: { parameters: { text?: string }[] }[] }).components[0]!.parameters[1]!.text)).not.toMatch(/\n/)
    expect(notif).toEqual({ 'u2:morning': 'sent:text', 'u3:morning': 'sent:template' })
    // Una segunda revisión no los repite.
    meta = []
    await runWhatsappSummaries()
    expect(out()).toHaveLength(0)
  })

  it('ventana cerrada y sin plantilla: no se manda (Meta lo rechazaría) y queda anotado por qué', async () => {
    due.evening = [{ user: LAURA, window_open: false, template: null }]
    const r = await runWhatsappSummaries()
    expect(r).toEqual({ sent: 0, failed: 1 })
    expect(out()).toHaveLength(0)
    expect(notif['u2:evening']).toBe('failed:template:outside_window')
  })

  it('el botón «Ver detalle» de la plantilla del cierre: Copiloto responde el cierre completo', async () => {
    await link('laura', 'LAURA234')
    await send({ from: WA.laura, id: 'wamid.tpl', timestamp: now(), type: 'button', button: { payload: 'cmd:cierre', text: 'Ver detalle' } } as never)
    expect(texts(WA.laura)[0]).toContain('*Cierre del día, Laura*')
  })

  it('sin las llaves de Meta, nada', async () => {
    vi.stubEnv('WHATSAPP_CRABY_TOKEN', '')
    due.morning = [{ user: LAURA, window_open: true, template: null }]
    expect(await runWhatsappSummaries()).toEqual({ sent: 0, failed: 0 })
  })
})

describe('conectar (administrador)', () => {
  const admin = { token: 'jwt-u1', me: { id: 'u1', role: 'admin', full_name: 'Jaider Sánchez' }, setCookies: [] } as unknown as Session
  const advisor = { token: 'jwt-u2', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora' }, setCookies: [] } as unknown as Session

  it('sin el id de la app: verifica el número, lo guarda y deja el aviso como paso manual; las llaves nunca salen', async () => {
    const r = (await (await whatsappConnect(admin)).json()) as Record<string, unknown>
    expect(r).toMatchObject({ display_phone: '+57 300 111 2233', subscribed: 'manual', webhook: 'manual', session_ok: true })
    expect(rpcCalls('craby_wa_set_number')[0]!.body).toEqual({ p_display: '+57 300 111 2233', p_digits: '573001112233', p_name: 'Copiloto Parasail Cartagena' })
    expect(JSON.stringify(r)).not.toContain(TOKEN)
    expect(JSON.stringify(r)).not.toContain(SECRET)
  })

  it('con los ids de la app y de la cuenta: suscribe la app y registra el aviso con la clave de la app (en la cabecera)', async () => {
    vi.stubEnv('WHATSAPP_CRABY_APP_ID', '777000')
    vi.stubEnv('WHATSAPP_CRABY_WABA_ID', '888000')
    const r = (await (await whatsappConnect(admin)).json()) as Record<string, unknown>
    expect(r).toMatchObject({ subscribed: 'ok', webhook: 'ok' })
    const reg = meta.find((c) => c.path === '777000/subscriptions')!
    expect(reg.auth).toBe(`Bearer 777000|${SECRET}`)
    expect(reg.body).toEqual({ object: 'whatsapp_business_account', callback_url: `${SITE}/api/admin/whatsapp/webhook`, verify_token: verifyToken(SECRET), fields: 'messages' })
    expect(meta.find((c) => c.path === '888000/subscribed_apps')!.auth).toBe(`Bearer ${TOKEN}`)
  })

  it('conectar y ver los ajustes son solo del administrador; el código trae el enlace wa.me con el código escrito', async () => {
    await expect(whatsappConnect(advisor)).rejects.toMatchObject({ status: 403 })
    await expect(whatsappAdmin(advisor)).rejects.toMatchObject({ status: 403 })
    const c = (await (await whatsappCode(advisor)).json()) as { link: string }
    expect(c.link).toBe('https://wa.me/573001112233?text=Copiloto%20LAURA234')
  })
})

describe('formato y comandos', () => {
  it('la negrita y los títulos al estilo de WhatsApp; los bloques de mensaje salen aparte', () => {
    const r = toWa('## Hoy\nTienes **2 reservas** y `COT-0007`.\n```mensaje\nHola!\n```')
    expect(r.text).toContain('*Hoy*')
    expect(r.text).toContain('*2 reservas*')
    expect(r.text).toContain('`COT-0007`')
    expect(r.drafts).toEqual(['Hola!'])
  })

  it('los resúmenes en HTML de Telegram pasan a WhatsApp (negrita, cursiva, enlaces y entidades)', () => {
    expect(htmlToWa('<b>Hola, Ana &amp; Luis.</b> <i>ver</i> <a href="https://x.co/a">Abrir</a> 3 &lt; 4')).toBe('*Hola, Ana & Luis.* _ver_ Abrir: https://x.co/a 3 < 4')
  })

  it('la tarjeta de una acción nunca pasa del límite de WhatsApp para mensajes con botones', () => {
    const t = actionWa({ id: 'x', kind: 'prospect_followup', summary: 'S'.repeat(300), details: Array.from({ length: 6 }, () => 'd'.repeat(300)), confirm: 'Confirmar', tone: 'normal', expires_at: '' })
    expect(t.length).toBeLessThanOrEqual(1000)
    expect(t).toContain('Vence en 15 minutos')
  })

  it('palabras sueltas conocidas son atajos; las preguntas normales van a Copiloto', () => {
    expect(parseCommand('Hoy')).toEqual(['hoy', ''])
    expect(parseCommand('mañana!')).toEqual(['manana', ''])
    expect(parseCommand('/cupos parasail sábado')).toEqual(['cupos', 'parasail sábado'])
    expect(parseCommand('¿hay cupos hoy?')).toBeNull()
  })

  it('el resumen en una línea para la plantilla', () => {
    expect(briefLine({ name: 'Ana', today: { date: today, bookings: 3, pax: 12, arriving: 2 }, tomorrow: { date: today, bookings: 2, pax: 4, owing: 1 }, pending: 4, alerts: [] }, 'morning'))
      .toBe('hoy 3 reservas (12 personas) · mañana 2 reservas (1 con saldo) · 4 pendientes')
    expect(briefLine({ name: 'Ana', today: { date: today, bookings: 3, pax: 12, arriving: 2 }, tomorrow: { date: today, bookings: 1, pax: 4, owing: 0 }, pending: 0, alerts: [] }, 'evening'))
      .toBe('mañana 1 reserva · sin pendientes')
  })
})
