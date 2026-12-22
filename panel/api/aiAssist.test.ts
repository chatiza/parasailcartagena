import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { aiErrorCode, aiStatus, aiSuggest, buildSystemPrompt, estimateCostUsd, setAiClientForTests, transcript } from './_lib/aiAssist.js'
import type { Session } from './_lib/admin/session.js'

/** Paso 10 · Asistente de ventas con IA: junta la conversación de WhatsApp, el cliente y el catálogo, le pide a Claude el siguiente mensaje y anota el costo. */

const SB = 'https://x.supabase.co'
const SC = 'https://api.superchat.com/v1.0'
const PID = 'c0ffee00-0000-4000-8000-000000000001'
const advisor: Session = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session

const PARSED = { reply: 'Hola Ana 🪂 ¡Claro! Para el 20 de diciembre tengo cupo en el parasail de las 5 p. m. ¿Son 2 personas?', summary: 'Pregunta por el parasail para su llegada.', interest: 'alto', next_step: 'Enviarle la cotización con el abono.', offers: ['Parasail'] }
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let claimFails: string | null
let parsed: Record<string, unknown>
let params: Record<string, unknown> | null
let stop: string

beforeEach(() => {
  calls = []
  claimFails = null
  params = null
  stop = 'end_turn'
  parsed = PARSED
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: 'sk-ant-test', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rpc/ai_claim')) return claimFails ? ok({ message: claimFails }, 400) : ok({ id: 7, guide: 'Tuteamos. El parasail incluye chaleco salvavidas.', used_today: 3, daily_limit: 40 })
    if (u.endsWith('/rpc/ai_status')) return ok({ enabled: true, daily_limit: 40, used_today: 3 })
    if (u.endsWith('/rpc/ai_finish')) return new Response('', { status: 204 })
    if (u.includes('/rest/v1/prospects?id=eq.')) {
      return ok([{ id: PID, holder_name: 'Ana Ruiz', holder_phone: '+573001112233', wa_username: null, plan: 'Parasail', plan_date: '2026-12-20', pax: 2, notes: 'Pregunta por precios',
        note: null, status: 'open', followup_date: null, superchat_contact_id: 'ct_ana1', created_at: '2026-11-18T15:00:00Z' }])
    }
    if (u.includes('/rest/v1/customers?phone_key=eq.3001112233')) return ok([{ id: 'cust-1' }])
    if (u.endsWith('/rpc/customer_detail')) return ok({ bookings: [{ plan_name: 'Parasail', experience_id: 'parasail', date: '2025-12-21', booking_status: 'completed', payable_cop: 300000, is_sale: true }], quotes: [] })
    if (u.includes('/rest/v1/sale_products?')) return ok([{ name: 'Parasail', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'] }])
    if (u.startsWith(`${SC}/contacts/ct_ana1/conversations`)) {
      return ok({ results: [{ id: 'cv_otra', channel: { id: 'mc_otra_marca', type: 'whats_app' } }, { id: 'cv_parasail', channel: { id: 'mc_parasail', type: 'whats_app' } }] })
    }
    if (u.startsWith(`${SC}/conversations/cv_parasail/messages`)) {
      return ok({ results: [
        { direction: 'outbound', created_at: '2026-11-18T15:05:00Z', content: { type: 'text', body: '¡Hola Ana! Soy Laura de Parasail Cartagena 🪂' } },
        { direction: 'inbound', created_at: '2026-11-18T15:00:00Z', content: { type: 'text', body: 'Hola, ¿cuánto vale el parasail?' } },
        { direction: 'inbound', created_at: '2026-11-18T15:10:00Z', content: { type: 'text', body: '¿Hay cupo el 20 de diciembre en la tarde?' } },
      ] })
    }
    if (u.startsWith(`${SC}/conversations/cv_otra/messages`)) return ok({ results: [{ direction: 'inbound', created_at: '2026-11-18T15:00:00Z', content: { type: 'text', body: 'MENSAJE DE OTRA MARCA' } }] })
    return ok({}, 404)
  })
  setAiClientForTests(() => ({
    beta: {
      messages: {
        parse: async (p: Record<string, unknown>) => {
          params = p
          return { stop_reason: stop, model: 'claude-opus-5-5', parsed_output: stop === 'refusal' ? null : parsed, usage: { input_tokens: 3000, output_tokens: 800, cache_creation_input_tokens: 1500, cache_read_input_tokens: 0 } }
        },
      },
    },
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`/rpc/${name}`))

describe('sugerir respuesta', () => {
  it('lee la conversación de Parasail Cartagena (no la de otra marca), el cliente, su historial y el catálogo, y devuelve la sugerencia', async () => {
    const res = await aiSuggest(advisor, { kind: 'prospect', id: PID, goal: 'Cerrar la venta' })
    expect(await res.json()).toEqual({ ...PARSED, has_conversation: true, used_today: 3, daily_limit: 40 })
    expect(rpc('ai_claim')[0]!.body).toEqual({ p_kind: 'prospect', p_ref: PID })
    expect(params).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'medium' } })
    const system = (params!.system as { text: string; cache_control: unknown }[])[0]!
    expect(system.cache_control).toEqual({ type: 'ephemeral' })
    expect(system.text).toContain('Tuteamos. El parasail incluye chaleco salvavidas.')
    expect(system.text).toContain('- Parasail: $130.000 por persona · 60 min · horarios 05:00, 17:00')
    const user = (params!.messages as { content: string }[])[0]!.content
    expect(user).toContain('Asesor que va a enviar el mensaje: Laura Asesora')
    expect(user).toContain('- Fecha de la experiencia: 2026-12-20')
    expect(user).toContain('- Compró Parasail para el 2025-12-21')
    expect(user).toContain('Lo que quiere lograr el asesor con este mensaje: Cerrar la venta')
    // La conversación, en orden y con quién habla; nada de la otra marca.
    expect(user).toMatch(/Cliente: Hola, ¿cuánto vale el parasail\?\n.*Parasail Cartagena: ¡Hola Ana! Soy Laura de Parasail Cartagena 🪂\n.*Cliente: ¿Hay cupo el 20 de diciembre en la tarde\?/)
    expect(user).not.toContain('OTRA MARCA')
    // Queda anotado con sus tokens y su costo (con la llave de servicio).
    const fin = rpc('ai_finish')[0]!
    expect(fin.body).toEqual({ p_id: 7, p_model: 'claude-opus-5-5', p_input: 3000, p_output: 800, p_cache_read: 0, p_cache_write: 1500, p_cost: 0.0355, p_ok: true, p_error: null })
  })

  it('sin la llave de Anthropic en Vercel: lo dice, sin gastar del tope', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    await expect(aiSuggest(advisor, { kind: 'prospect', id: PID })).rejects.toMatchObject({ status: 503, code: 'ai_not_configured' })
    expect(rpc('ai_claim')).toEqual([])
  })

  it('apagado o con el tope del día: lo dice la base y no se llama a Claude', async () => {
    claimFails = 'ai_limit'
    await expect(aiSuggest(advisor, { kind: 'quote', id: PID })).rejects.toMatchObject({ code: 'ai_limit' })
    expect(params).toBeNull()
  })

  it('si Claude declina: lo explica y la sugerencia queda anotada como fallida', async () => {
    stop = 'refusal'
    await expect(aiSuggest(advisor, { kind: 'prospect', id: PID })).rejects.toMatchObject({ status: 422, code: 'ai_refused' })
    expect(rpc('ai_finish')[0]!.body).toMatchObject({ p_id: 7, p_ok: false, p_error: 'ai_refused', p_cost: 0 })
  })

  it('un pedido mal formado no llega a la base', async () => {
    await expect(aiSuggest(advisor, { kind: 'otro', id: PID })).rejects.toMatchObject({ status: 400 })
    await expect(aiSuggest(advisor, { kind: 'quote', id: 'x' })).rejects.toMatchObject({ status: 400 })
    await expect(aiSuggest(advisor, { kind: 'quote', id: PID, goal: 'x'.repeat(301) })).rejects.toMatchObject({ status: 400 })
    expect(calls).toEqual([])
  })

  it('el estado para mostrar el botón: encendido, la llave puesta y cuántas lleva hoy', async () => {
    expect(await (await aiStatus(advisor)).json()).toEqual({ enabled: true, daily_limit: 40, used_today: 3, configured: true })
  })
})

describe('piezas', () => {
  it('la conversación: en orden, con quién habla, plantillas y archivos, y solo los últimos', () => {
    const lines = transcript([
      { direction: 'inbound', created_at: '2026-11-18T15:02:00Z', content: { type: 'media', caption: 'foto del hotel' } },
      { direction: 'outbound', created_at: '2026-11-18T15:01:00Z', content: { type: 'whats_app_template', variables: [{ position: 1, value: 'Ana' }] } },
      { direction: 'inbound', created_at: '2026-11-18T15:03:00Z', content: { type: 'text', body: 'gracias' } },
    ], 2)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/Cliente: \[archivo\] foto del hotel$/)
    expect(lines[1]).toMatch(/Cliente: gracias$/)
    expect(transcript([{ direction: 'outbound', created_at: '2026-11-18T15:01:00Z', content: { type: 'whats_app_template', variables: [{ position: 1, value: 'Ana' }] } }])[0]).toMatch(/Parasail Cartagena: \[plantilla de WhatsApp\] con: Ana$/)
  })

  it('las instrucciones sin guía ni catálogo no inventan precios', () => {
    const s = buildSystemPrompt('', [])
    expect(s).toContain('(sin guía: usa el sentido común comercial)')
    expect(s).toContain('(el catálogo está vacío: no menciones precios)')
  })

  it('el costo (precios de Claude Opus 5.5)', () => {
    expect(estimateCostUsd({ input_tokens: 1_000_000 })).toBe(4)
    expect(estimateCostUsd({ output_tokens: 1_000_000 })).toBe(20)
    expect(estimateCostUsd({ input_tokens: 2000, output_tokens: 500, cache_read_input_tokens: 10_000 })).toBe(0.02)
  })

  it('los errores de la API en palabras del panel', () => {
    const as = <T extends object>(C: { prototype: T }): T => Object.create(C.prototype) as T
    expect(aiErrorCode(as(Anthropic.AuthenticationError))).toEqual({ status: 503, code: 'ai_key_invalid' })
    expect(aiErrorCode(as(Anthropic.RateLimitError))).toEqual({ status: 429, code: 'ai_busy' })
    expect(aiErrorCode(as(Anthropic.APIConnectionTimeoutError))).toEqual({ status: 503, code: 'ai_unavailable' })
    expect(aiErrorCode(as(Anthropic.BadRequestError))).toEqual({ status: 502, code: 'ai_failed' })
    expect(aiErrorCode(new Error('x'))).toEqual({ status: 502, code: 'ai_failed' })
  })
})
