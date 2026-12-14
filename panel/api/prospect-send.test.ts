import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prospectSend, prospectTemplates } from './_lib/admin/prospects.js'
import type { Session } from './_lib/admin/session.js'

const SB = 'https://x.supabase.co'
const SC = 'https://api.superchat.com/v1.0'
const PID = '11111111-2222-4333-8444-555555555555'
type Call = { method: string; url: string; body?: unknown }

let calls: Call[]
let prospect: Record<string, unknown> | null
let optouts: string[]
let sendStatus: string

const advisor: Session = { token: 'jwt', me: { id: 'u2', role: 'advisor', full_name: 'Asesor', provider_id: null, provider_name: null }, setCookies: [] }
const provider: Session = { ...advisor, me: { ...advisor.me, role: 'provider' } }
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })

const TEMPLATE = {
  id: 'tn_potencial', name: 'recontacto_potencial', status: 'approved',
  content: { category: 'marketing', body: 'Hola {{1}}, ¿cómo vas con tu plan de {{2}} para el {{3}}?', variables: [{ position: 1 }, { position: 2 }, { position: 3 }], buttons: [] },
}

beforeEach(() => {
  calls = []
  prospect = { id: PID, holder_phone: '+573001112233', wa_handle_id: 'ch_wa1', status: 'open' }
  optouts = []
  sendStatus = 'processed'
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body })
    if (url === `${SC}/messages`) return json({ id: 'mr_1', status: sendStatus, conversation_id: 'cv_1' })
    if (url.startsWith(`${SC}/templates/`)) return json(TEMPLATE)
    if (url.startsWith(`${SC}/templates?`)) return json({ results: [TEMPLATE, { ...TEMPLATE, id: 'tn_doc', name: 'con_pdf', content: { ...TEMPLATE.content, header: { type: 'document' } } }], pagination: { next_cursor: null } })
    const path = new URL(url).pathname.replace('/rest/v1/', '')
    if (path === 'prospects') return json(prospect ? [prospect] : [])
    if (path === 'campaign_optouts') return json(optouts.map((phone) => ({ phone })))
    if (path === 'whatsapp_template_settings') return json([{ prospect_reminder_template_id: 'tn_potencial' }])
    if (path === 'rpc/prospect_template_sent') return json(null)
    if (path === 'integration_log') return new Response(null, { status: 201 })
    return json({}, 404)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const send = (body: Record<string, unknown>, s = advisor) => prospectSend(s, PID, body)
const variables = ['Ana', 'Cabalgata', '19 de diciembre']

describe('Potenciales · enviar plantilla desde el panel', () => {
  it('lista las plantillas que sirven (sin las de documento) y sugiere la de recordatorio', async () => {
    const res = await (await prospectTemplates(advisor)).json()
    expect(res.templates.map((t: { id: string }) => t.id)).toEqual(['tn_potencial'])
    expect(res.suggested).toBe('tn_potencial')
  })

  it('envía la plantilla al celular por Superchat y lo registra como seguimiento', async () => {
    const res = await (await send({ template_id: 'tn_potencial', variables })).json()
    expect(res).toMatchObject({ ok: true, via: 'phone', text: 'Hola Ana, ¿cómo vas con tu plan de Cabalgata para el 19 de diciembre?' })
    const msg = calls.find((c) => c.url === `${SC}/messages`)!
    expect(msg.body).toMatchObject({ to: [{ identifier: '+573001112233' }], from: { channel_id: 'mc_parasail' }, content: { template_id: 'tn_potencial' } })
    expect(calls.find((c) => c.url.endsWith('rpc/prospect_template_sent'))!.body).toEqual({ p_id: PID, p_template: 'recontacto_potencial' })
  })

  it('sin número: le escribe a su usuario de WhatsApp a través de su contacto de Superchat (ct_…; el ch_… Superchat no lo acepta)', async () => {
    prospect = { ...prospect, holder_phone: '', superchat_contact_id: 'ct_wa1' }
    const res = await (await send({ template_id: 'tn_potencial', variables })).json()
    expect(res.via).toBe('handle')
    expect((calls.find((c) => c.url === `${SC}/messages`)!.body as { to: unknown }).to).toEqual([{ identifier: 'ct_wa1' }])
  })

  it('sin número ni handle, con baja, o con variables vacías: no envía nada', async () => {
    await expect(send({ template_id: 'tn_potencial', variables: ['Ana', '', 'x'] })).rejects.toMatchObject({ code: 'missing_variables' })
    await expect(send({ template_id: 'tn_potencial', variables: ['Ana'] })).rejects.toMatchObject({ code: 'variables_incomplete' })
    optouts = ['+573001112233']
    await expect(send({ template_id: 'tn_potencial', variables })).rejects.toMatchObject({ code: 'opted_out' })
    prospect = { ...prospect, holder_phone: '', wa_handle_id: null }
    await expect(send({ template_id: 'tn_potencial', variables })).rejects.toMatchObject({ code: 'no_recipient' })
    expect(calls.some((c) => c.url === `${SC}/messages`)).toBe(false)
  })

  it('si Superchat lo rechaza no cuenta como seguimiento', async () => {
    sendStatus = 'sending_failed'
    const res = await (await send({ template_id: 'tn_potencial', variables })).json()
    expect(res.ok).toBe(false)
    expect(calls.some((c) => c.url.endsWith('rpc/prospect_template_sent'))).toBe(false)
  })

  it('solo administrador y asesores', async () => {
    await expect(send({ template_id: 'tn_potencial', variables }, provider)).rejects.toMatchObject({ status: 403 })
  })
})
