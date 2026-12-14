// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatSend } from './_lib/admin/chatSend.js'
import type { Session } from './_lib/admin/session.js'

/**
 * POST /api/admin/chat-send: el mensaje sugerido sale DIRECTO en la conversación del cliente por Superchat (texto libre, sin plantilla).
 * El número sale del registro (con la sesión de quien envía), se espera a que WhatsApp lo confirme y queda en la bitácora.
 */

const BK = 'b0000000-0000-4000-8000-000000000001'
const QT = 'b0000000-0000-4000-8000-000000000002'
const advisor = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const provider = { ...advisor, me: { ...advisor.me, role: 'provider' } } as unknown as Session

let calls: { url: string; method: string; body?: Record<string, unknown>; auth?: string | null }[]
let booking: Record<string, unknown> | null
let post: { status: number; body: unknown }
let delivery: string
const read = async (r: Response) => (await r.json()) as Record<string, unknown>
const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  calls = []
  booking = { holder_phone: '3001234567', holder_name: 'Annie Peña' }
  post = { status: 200, body: { id: 'mr_1', status: 'processing', conversation_id: 'cv_1' } }
  delivery = 'sent'
  for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_x' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined, auth: new Headers(init.headers).get('authorization') })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.includes('/rest/v1/ops_bookings?id=eq.')) return ok(booking ? [booking] : [])
    if (u.includes('/rest/v1/quotes?id=eq.')) return ok([{ phone: null, first_name: 'Rita', last_name: 'Paz', wa_username: 'rita', wa_handle_id: 'ch_abc123', prospect_id: null }])
    // Su contacto de Superchat sale del potencial que tiene ese chat.
    if (u.includes('/rest/v1/prospects?wa_handle_id=eq.ch_abc123')) return ok([{ superchat_contact_id: 'ct_rita' }])
    if (u.endsWith('/v1.0/messages') && init.method === 'POST') return ok(post.body, post.status)
    if (u.includes('/v1.0/messages/mr_1')) return ok({ status: delivery, conversation_id: 'cv_1' })
    if (u.includes('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    return ok({}, 404)
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/** Corre el envío dejando pasar el tiempo de espera de la confirmación de WhatsApp. */
const run = async (s: Session, body: unknown) => {
  const p = chatSend(s, body)
  p.catch(() => undefined) // el rechazo lo revisa quien llama (así no queda «sin atender» mientras corre el tiempo)
  await vi.runAllTimersAsync()
  return p
}
const sent = () => calls.filter((c) => c.url.endsWith('/v1.0/messages') && c.method === 'POST')
const logs = () => calls.filter((c) => c.url.includes('/rest/v1/integration_log')).map((c) => c.body as { level: string; message: string })

describe('enviar el mensaje sugerido por Superchat', () => {
  it('«Avisar el cambio»: sale al celular de la reserva (leído con la sesión de quien envía), WhatsApp lo confirma y queda anotado', async () => {
    const r = await read(await run(advisor, { kind: 'booking', id: BK, text: '  Hola Annie, tu cabalgata quedó para el 1 de diciembre a las 6:30 a. m.  ' }))
    expect(r).toEqual({ ok: true, confirmed: true })
    expect(calls.find((c) => c.url.includes('/ops_bookings?id=eq.'))!.auth).toBe('Bearer jwt-asesor')
    expect(sent()).toHaveLength(1)
    expect(sent()[0]!.body).toEqual({ to: [{ identifier: '+573001234567' }], from: { channel_id: 'mc_x' }, content: { type: 'text', body: 'Hola Annie, tu cabalgata quedó para el 1 de diciembre a las 6:30 a. m.' } })
    expect(logs()).toEqual([expect.objectContaining({ level: 'info', message: 'Mensaje a reserva de Annie Peña enviado por Superchat → …4567 · lo envió Laura Asesora' })])
  })

  it('una cotización sin número sale a su contacto de Superchat (ct_…; el chat ch_… Superchat no lo acepta como destino)', async () => {
    await run(advisor, { kind: 'quote', id: QT, text: 'Hola Rita' })
    expect((sent()[0]!.body as { to: unknown }).to).toEqual([{ identifier: 'ct_rita' }])
  })

  it('conversación cerrada (más de 24 h): window_closed, sin reintentos, y queda como aviso', async () => {
    post = { status: 409, body: { message: 'Plazo de conversación cerrado' } }
    expect(await read(await run(advisor, { kind: 'booking', id: BK, text: 'Hola' }))).toEqual({ ok: false, reason: 'window_closed' })
    expect(sent()).toHaveLength(1)
    expect(logs()[0]).toEqual(expect.objectContaining({ level: 'warning', message: expect.stringContaining('NO enviado por Superchat (window_closed)') }))
  })

  it('Superchat lo acepta pero WhatsApp no lo entrega: not_delivered', async () => {
    delivery = 'sending_failed'
    expect(await read(await run(advisor, { kind: 'booking', id: BK, text: 'Hola' }))).toEqual({ ok: false, reason: 'not_delivered' })
  })

  it('el número nunca lo manda el panel: uno que venga en la petición se ignora; una reserva que no está a su vista no se envía', async () => {
    await run(advisor, { kind: 'booking', id: BK, phone: '+15550000000', text: 'Hola' })
    expect((sent()[0]!.body as { to: unknown }).to).toEqual([{ identifier: '+573001234567' }])
    calls = []
    booking = null
    expect(await code(run(advisor, { kind: 'booking', id: BK, text: 'Hola' }))).toBe('not_found')
    expect(sent()).toHaveLength(0)
  })

  it('datos inválidos, mensaje vacío o muy largo, y solo administrador y asesores', async () => {
    for (const body of [{ kind: 'cliente', id: BK, text: 'x' }, { kind: 'booking', id: 'no-es-id', text: 'x' }, { kind: 'booking', id: BK, text: '   ' }, { kind: 'booking', id: BK, text: 'x'.repeat(1001) }])
      expect(await code(run(advisor, body)), JSON.stringify(body).slice(0, 40)).toBe('invalid_data')
    expect(await code(run(provider, { kind: 'booking', id: BK, text: 'Hola' }))).toBe('forbidden')
    expect(sent()).toHaveLength(0)
  })

  it('sin Superchat configurado no intenta nada', async () => {
    vi.stubEnv('SUPERCHAT_API_KEY', '')
    expect(await code(run(advisor, { kind: 'booking', id: BK, text: 'Hola' }))).toBe('superchat_not_configured')
  })
})
