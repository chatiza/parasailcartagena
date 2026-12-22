// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { setAiClientForTests } from './_lib/aiAssist.js'
import { crabyAsk } from './_lib/craby.js'
import { crabyActionCancel, crabyActionConfirm, crabyActionsRecent, type ProposedAction } from './_lib/crabyActions.js'
import { todayInColombia } from './_lib/validate.js'
import { addDaysISO } from '../src/lib/dates.js'
import { json } from './_lib/http.js'
import type { Session } from './_lib/admin/session.js'

/**
 * Cometa · Etapa 2: Cometa PREPARA acciones (con la sesión de quien pregunta y validando lo que manda el modelo) y SOLO se hacen cuando el
 * asesor confirma: una sola vez, con las mismas funciones del panel, y el resultado lo anota el servidor.
 */

const templates = vi.hoisted(() => ({ list: [] as unknown[], send: { ok: true, reason: null as string | null } }))
vi.mock('./_lib/admin/campaigns.js', async (orig) => ({ ...(await orig<object>()), templateViews: async () => ({ templates: templates.list }) }))
vi.mock('./_lib/admin/prospects.js', async (orig) => ({
  ...(await orig<object>()),
  prospectSend: vi.fn(async () => json({ ok: templates.send.ok, reason: templates.send.reason, detail: null, via: 'phone', text: 'x' })),
}))

const SB = 'https://x.supabase.co'
const PID = 'a0000000-0000-4000-8000-0000000000a1'
const QID = 'a0000000-0000-4000-8000-0000000000b1'
const AID = 'a0000000-0000-4000-8000-0000000000c1'
const advisor: Session = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const admin: Session = { token: 'jwt-admin', me: { id: 'u1', role: 'admin', full_name: 'Jaider Sánchez', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session

const today = todayInColombia()
type Block = Record<string, unknown>
let sb: { url: string; method: string; body?: Record<string, unknown>; auth?: string }[]
let claude: Record<string, unknown>[]
let script: Block[][]
let prospect: Record<string, unknown>
let quote: Record<string, unknown>
let claimed: Record<string, unknown> | string
let rpcFails: Record<string, string>

const toolUse = (name: string, input: Record<string, unknown>, id = `tu_${name}`): Block => ({ type: 'tool_use', id, name, input })
const text = (t: string): Block => ({ type: 'text', text: t })

beforeEach(() => {
  sb = []
  claude = []
  script = []
  rpcFails = {}
  templates.list = [{ id: 'tpl_recordatorio', name: 'recordatorio_viaje', status: 'approved', blocker: null, body: 'Hola {{1}}, ¿seguimos con tu plan de {{2}}?', positions: { body: 2, buttons: 0, total: 2 }, variables: [{ position: 1, display_name: 'nombre' }, { position: 2, display_name: 'plan' }], buttons: [], header: null, category: 'MARKETING', group: 'marketing' }]
  templates.send = { ok: true, reason: null }
  prospect = { id: PID, holder_name: 'Ana Ruiz', holder_phone: '+573001112233', wa_handle_id: null, status: 'open', owner_id: null, plan: 'Velero', plan_date: addDaysISO(today, 10), followup_date: null }
  quote = { id: QID, number: 12, first_name: 'Luis', last_name: 'Paz', phone: '3005000002', wa_username: null, status: 'open', valid_until: addDaysISO(today, 3), total_cop: 300000, online_paid_cop: null, remind_expiry: false, sent_at: null }
  claimed = { id: AID, kind: 'prospect_followup', target_id: PID, params: { next: addDaysISO(today, 2), note: 'Le mandé precios' }, summary: 'Registrar seguimiento de Ana Ruiz' }
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: 'sk-ant-test', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_x' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = decodeURIComponent(String(url))
    sb.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined, auth: new Headers(init.headers).get('authorization') ?? undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    const rpc = /\/rpc\/([a-z_]+)$/.exec(u)?.[1]
    if (rpc && rpcFails[rpc]) return ok({ message: rpcFails[rpc] }, 400)
    if (rpc === 'copilot_claim') return ok({ id: 11, guide: '', used_today: 1, daily_limit: 40 })
    if (rpc === 'copilot_finish' || rpc === 'craby_action_finish' || rpc === 'craby_action_cancel') return new Response(null, { status: 204 })
    if (rpc === 'craby_action_propose') {
      const n = proposed().length
      return ok({ id: n === 1 ? AID : `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`, expires_at: '2026-11-19T16:15:00Z', reused: false })
    }
    if (rpc === 'craby_action_claim') return typeof claimed === 'string' ? ok({ message: claimed }, 400) : ok(claimed)
    if (rpc === 'crm_team') return ok([{ id: 'u3', name: 'Pedro Asesor', role: 'advisor' }, { id: 'u4', name: 'Pedro Pablo', role: 'advisor' }, { id: 'u2', name: 'Laura Asesora', role: 'advisor' }])
    if (rpc === 'craby_actions_recent') return ok({ counts: { done: 3 }, rows: [] })
    if (rpc) return new Response(null, { status: 204 })
    if (u.includes('/rest/v1/sale_products?')) return ok([])
    if (u.includes('/rest/v1/prospects?id=eq.')) return ok(u.includes(PID) ? [prospect] : [])
    if (u.includes('/rest/v1/quotes?id=eq.')) return ok(u.includes(QID) ? [quote] : [])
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

const ask = (s: Session, tools: Block[]) => {
  script = [tools, [text('Te lo dejé listo, confírmalo.')]]
  return crabyAsk(s, { messages: [{ role: 'user', text: 'hazlo' }] }).then((r) => r.json() as Promise<{ reply: string; actions: ProposedAction[] }>)
}
/** Lo que Cometa le devolvió a Claude en la última pregunta (la vuelta después de las herramientas). */
const toolResult = (): string => {
  const msgs = claude[claude.length - 1]!.messages as { content: unknown }[]
  return (msgs[msgs.length - 1]!.content as { type: string; content: unknown }[]).filter((b) => b.type === 'tool_result').map((b) => String(b.content)).join('\n')
}
const proposed = () => sb.filter((c) => c.url.endsWith('/rpc/craby_action_propose')).map((c) => c.body)

describe('Cometa prepara acciones (no las hace)', () => {
  it('«ya le escribí a Ana, el próximo el viernes»: queda PREPARADA con su botón, nada se hace en el panel', async () => {
    const next = addDaysISO(today, 2)
    const r = await ask(advisor, [toolUse('prepare_followup', { prospect_id: PID, next_date: next, note: 'Le mandé precios del velero' })])
    expect(proposed()).toEqual([{ p_kind: 'prospect_followup', p_target: PID, p_params: { next, note: 'Le mandé precios del velero' }, p_summary: expect.stringMatching(/^Registrar seguimiento de Ana Ruiz y agendar el próximo para el /), p_channel: 'panel' }])
    expect(sb.find((c) => c.url.endsWith('/rpc/craby_action_propose'))!.auth).toBe('Bearer jwt-asesor')
    expect(sb.some((c) => c.url.endsWith('/rpc/prospect_followup'))).toBe(false)
    expect(toolResult()).toContain('Acción PREPARADA, todavía NO hecha')
    expect(r.actions).toEqual([expect.objectContaining({ id: AID, kind: 'prospect_followup', confirm: 'Confirmar', tone: 'normal', details: ['Nota: «Le mandé precios del velero»', 'Le interesa: Velero'] })])
  })

  it('no le cree al modelo: potencial cerrado, fecha pasada, después del viaje, ya tiene dueño, «otro» sin nota', async () => {
    prospect = { ...prospect, owner_id: 'u3' }
    await ask(advisor, [
      toolUse('prepare_followup', { prospect_id: PID, next_date: addDaysISO(today, -1) }, 'a'),
      toolUse('prepare_schedule_followup', { prospect_id: PID, date: addDaysISO(today, 20) }, 'b'),
      toolUse('prepare_take_prospect', { prospect_id: PID }, 'c'),
      toolUse('prepare_mark_lost', { prospect_id: PID, reason: 'otro' }, 'd'),
      toolUse('prepare_followup', { prospect_id: 'Ana', next_date: today }, 'e'),
    ])
    const res = toolResult()
    expect(res).toContain('no puede ser en el pasado')
    expect(res).toContain('El seguimiento es antes de la experiencia')
    expect(res).toContain('ya lo tiene otra persona')
    expect(res).toContain('hace falta una nota')
    expect(res).toContain('prospect_id no es un id válido')
    expect(proposed()).toHaveLength(0)
    prospect = { ...prospect, status: 'won' }
    await ask(advisor, [toolUse('prepare_take_prospect', { prospect_id: PID })])
    expect(toolResult()).toContain('ya está cerrado')
  })

  it('recordatorio automático por WhatsApp, tomar y marcar perdido', async () => {
    const r = await ask(advisor, [
      toolUse('prepare_schedule_followup', { prospect_id: PID, date: addDaysISO(today, 5), auto_whatsapp: true }, 'a'),
      toolUse('prepare_take_prospect', { prospect_id: PID }, 'b'),
      toolUse('prepare_mark_lost', { prospect_id: PID, reason: 'precio' }, 'c'),
    ])
    expect(proposed().map((p) => [p!.p_kind, p!.p_params])).toEqual([['prospect_reminder', { date: addDaysISO(today, 5), auto: true }], ['prospect_take', {}], ['prospect_lost', { reason: 'precio' }]])
    expect(proposed()[0]!.p_summary).toMatch(/^Programar el recordatorio automático por WhatsApp a Ana Ruiz para el /)
    expect(proposed()[2]!.p_summary).toBe('Marcar a Ana Ruiz como perdido (Precio)')
    expect(r.actions.find((a) => a.kind === 'prospect_lost')).toMatchObject({ confirm: 'Marcar perdido', tone: 'danger' })
  })

  it('reasignar es solo del administrador y por nombre (sin ambigüedades)', async () => {
    await ask(advisor, [toolUse('prepare_followup', { prospect_id: PID, next_date: today })])
    expect((claude[0]!.tools as { name: string }[]).some((t) => t.name === 'prepare_assign_prospect')).toBe(false)
    await ask(admin, [toolUse('prepare_assign_prospect', { prospect_id: PID, advisor_name: 'pedro' }, 'a'), toolUse('prepare_assign_prospect', { prospect_id: PID, advisor_name: 'Pedro Pablo' }, 'b')])
    expect(toolResult()).toContain('Hay varias personas con ese nombre: Pedro Asesor, Pedro Pablo')
    expect(proposed().at(-1)).toMatchObject({ p_kind: 'prospect_assign', p_params: { owner: 'u4', owner_name: 'Pedro Pablo' }, p_summary: 'Asignar a Ana Ruiz a Pedro Pablo' })
  })

  it('cotización: recordatorio de vencimiento y envío por WhatsApp (solo si se puede enviar)', async () => {
    const r = await ask(advisor, [toolUse('prepare_quote_reminder', { quote_id: QID, on: true }, 'a'), toolUse('prepare_send_quote', { quote_id: QID }, 'b')])
    expect(proposed().map((p) => p!.p_summary)).toEqual(['Activar el recordatorio de vencimiento de la COT-0012 (Luis Paz)', 'Enviar por WhatsApp la COT-0012 a Luis Paz ($300.000)'])
    expect(r.actions.find((a) => a.kind === 'quote_send')).toMatchObject({ confirm: 'Enviar por WhatsApp', tone: 'send' })
    quote = { ...quote, valid_until: addDaysISO(today, -1), remind_expiry: true }
    await ask(advisor, [toolUse('prepare_send_quote', { quote_id: QID }, 'a'), toolUse('prepare_quote_reminder', { quote_id: QID, on: true }, 'b')])
    expect(toolResult()).toContain('está vencida')
    expect(toolResult()).toContain('ya tiene el recordatorio activado')
  })

  it('plantilla de WhatsApp: con el texto final para revisar y las variables completas', async () => {
    const r = await ask(advisor, [
      toolUse('get_whatsapp_templates', {}, 'a'),
      toolUse('prepare_send_template', { prospect_id: PID, template_id: 'tpl_recordatorio', variables: ['Ana'] }, 'b'),
      toolUse('prepare_send_template', { prospect_id: PID, template_id: 'tpl_recordatorio', variables: ['Ana', 'velero al amanecer'] }, 'c'),
    ])
    const res = toolResult()
    expect(res).toContain('id tpl_recordatorio · «recordatorio_viaje» · 2 variables')
    expect(res).toContain('La plantilla lleva 2 variables y mandaste 1')
    expect(r.actions[0]).toMatchObject({ kind: 'prospect_template', tone: 'send', details: ['Mensaje: «Hola Ana, ¿seguimos con tu plan de velero al amanecer?»'] })
  })
})

describe('Confirmar: una sola vez, con las funciones del panel, y el resultado lo dice el panel', () => {
  it('registrar seguimiento: llama la misma función del panel con la sesión del asesor y anota «hecha»', async () => {
    const r = await (await crabyActionConfirm(advisor, AID)).json()
    expect(sb.find((c) => c.url.endsWith('/rpc/craby_action_claim'))).toMatchObject({ body: { p_id: AID }, auth: 'Bearer jwt-asesor' })
    const call = sb.find((c) => c.url.endsWith('/rpc/prospect_followup'))!
    expect(call).toMatchObject({ body: { p_id: PID, p_next: addDaysISO(today, 2), p_note: 'Le mandé precios' }, auth: 'Bearer jwt-asesor' })
    expect(r).toMatchObject({ status: 'done', message: expect.stringContaining('Seguimiento registrado') })
    expect(sb.find((c) => c.url.endsWith('/rpc/craby_action_finish'))!).toMatchObject({ body: { p_id: AID, p_ok: true, p_error: null }, auth: 'Bearer service' })
  })

  it('si la regla del panel la rechaza, queda «falló» con el porqué y el error llega al asesor', async () => {
    rpcFails.prospect_followup = 'invalid_date'
    await expect(crabyActionConfirm(advisor, AID)).rejects.toMatchObject({ code: 'invalid_date' })
    expect(sb.find((c) => c.url.endsWith('/rpc/craby_action_finish'))!.body).toMatchObject({ p_ok: false, p_error: 'invalid_date' })
  })

  it('dos clics (o vencida): la base no la entrega otra vez y no se ejecuta nada', async () => {
    claimed = 'action_used'
    await expect(crabyActionConfirm(advisor, AID)).rejects.toMatchObject({ code: 'action_used' })
    claimed = 'action_expired'
    await expect(crabyActionConfirm(advisor, AID)).rejects.toMatchObject({ code: 'action_expired' })
    expect(sb.some((c) => c.url.endsWith('/rpc/prospect_followup') || c.url.endsWith('/rpc/craby_action_finish'))).toBe(false)
  })

  it('cada acción usa su función del panel', async () => {
    const cases: [Record<string, unknown>, string, Record<string, unknown>][] = [
      [{ kind: 'prospect_reminder', target_id: PID, params: { date: '2026-12-01', auto: true } }, 'set_prospect_reminder', { p_id: PID, p_date: '2026-12-01', p_auto: true }],
      [{ kind: 'prospect_take', target_id: PID, params: {} }, 'take_prospect', { p_id: PID }],
      [{ kind: 'prospect_lost', target_id: PID, params: { reason: 'precio' } }, 'mark_prospect_lost', { p_id: PID, p_reason: 'precio' }],
      [{ kind: 'prospect_assign', target_id: PID, params: { owner: 'u4', owner_name: 'Pedro Pablo' } }, 'assign_prospect', { p_id: PID, p_owner: 'u4' }],
      [{ kind: 'quote_reminder', target_id: QID, params: { on: false } }, 'set_quote_expiry_reminder', { p_id: QID, p_on: false }],
    ]
    for (const [c, fn, args] of cases) {
      sb = []
      claimed = { id: AID, summary: 'x', ...c }
      expect((await (await crabyActionConfirm(admin, AID)).json()).status).toBe('done')
      expect(sb.find((x) => x.url.endsWith(`/rpc/${fn}`))!.body).toEqual(args)
    }
  })

  it('enviar cotización: revisa que se pueda y le pasa el envío de siempre (4 mensajes con su avance) al panel', async () => {
    claimed = { id: AID, kind: 'quote_send', target_id: QID, params: {}, summary: 'Enviar la COT-0012' }
    const r = await (await crabyActionConfirm(advisor, AID)).json()
    expect(r).toEqual({ status: 'done', message: 'Envío iniciado: sigue su avance en la cotización.', handoff: { kind: 'quote_send', quote_id: QID } })
    quote = { ...quote, status: 'sold' }
    await expect(crabyActionConfirm(advisor, AID)).rejects.toMatchObject({ code: 'quote_closed' })
  })

  it('plantilla: la envía con el envío del panel; si WhatsApp no la acepta, queda «falló»', async () => {
    claimed = { id: AID, kind: 'prospect_template', target_id: PID, params: { template_id: 'tpl_recordatorio', variables: ['Ana', 'velero'] }, summary: 'Enviar plantilla' }
    expect(await (await crabyActionConfirm(advisor, AID)).json()).toMatchObject({ status: 'done' })
    const { prospectSend } = await import('./_lib/admin/prospects.js')
    expect(prospectSend).toHaveBeenCalledWith(advisor, PID, { template_id: 'tpl_recordatorio', variables: ['Ana', 'velero'] })
    templates.send = { ok: false, reason: 'window_closed' }
    await expect(crabyActionConfirm(advisor, AID)).rejects.toMatchObject({ code: 'wa_not_sent' })
  })

  it('cancelar, el historial (administrador) y los permisos', async () => {
    expect(await (await crabyActionCancel(advisor, AID)).json()).toEqual({ status: 'cancelled' })
    expect(sb.find((c) => c.url.endsWith('/rpc/craby_action_cancel'))!.body).toEqual({ p_id: AID })
    expect(await (await crabyActionsRecent(admin)).json()).toEqual({ counts: { done: 3 }, rows: [] })
    await expect(crabyActionsRecent(advisor)).rejects.toMatchObject({ status: 403 })
    await expect(crabyActionConfirm(advisor, 'x')).rejects.toMatchObject({ status: 404 })
    const reception = { ...advisor, me: { ...advisor.me, role: 'reception' } } as Session
    await expect(crabyActionConfirm(reception, AID)).rejects.toMatchObject({ status: 403 })
  })
})
