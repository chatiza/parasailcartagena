// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './admin.js'

/**
 * Aviso al cliente de RESERVA CANCELADA (plantilla `reserva_cancelada`, sin botones) al anular una reserva o una cotización que no pagó.
 * Una sola vez (la base la reclama y la suelta si el envío falla) y solo con la plantilla aprobada.
 */

const BID = '0f0e0d0c-0b0a-4908-8706-050403020101'
const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let role: string
let claimBooking: Record<string, unknown>
let claimQuote: Record<string, unknown>
let tplStatus: string
let panel: Record<string, string>
let messageStatus: number

beforeEach(() => {
  calls = []
  role = 'admin'
  tplStatus = 'approved'
  panel = { cancel_customer_template_id: 'tpl_cancel' }
  messageStatus = 200
  claimBooking = { ok: true, holder_name: 'Karina Durán', holder_phone: '3001112233', plan_name: null, experience_id: 'parasail', date: '2026-11-28', adults: 2, children: 0 }
  claimQuote = { ok: true }
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon',
    SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_x',
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    calls.push({ url: u, method: init.method ?? 'GET', body })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rest/v1/rpc/app_me')) return ok({ id: 'u1', role, full_name: 'Laura', provider_id: null, provider_name: null })
    if (u.endsWith('/rpc/claim_booking_cancel_notice')) return ok(body?.p_release ? { ok: true } : claimBooking)
    if (u.endsWith('/rpc/claim_quote_cancel_notice')) return ok(body?.p_release ? { ok: true } : claimQuote)
    if (u.includes('/rest/v1/quotes?id=eq.')) return ok([{ id: QID, slug: 'K7P2QX9M', status: 'cancelled', phone: '3005556677', first_name: 'Ana María', online_paid_cop: null }])
    if (u.endsWith('/rest/v1/rpc/quote_by_token')) {
      return ok({ id: QID, slug: 'K7P2QX9M', code: 'COT-0037', state: 'cancelled', items: [{ name: 'Parasail', date: '2026-11-29', adults: 3, children: 1 }] })
    }
    if (u.includes('/rest/v1/whatsapp_template_settings')) return ok([panel])
    if (u.includes('/v1.0/templates/')) return ok({ id: 'tpl_cancel', status: tplStatus, content: { variables: [{ position: 1 }, { position: 2 }] } })
    if (u.endsWith('/v1.0/messages')) return messageStatus === 200 ? ok({ id: 'm1', status: 'processing', conversation_id: 'cv_1' }) : ok({ errors: [{ title: 'bad' }] }, messageStatus)
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const post = (route: string) => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', route)
  return POST(new Request(url, { method: 'POST', headers: { cookie: 'mc_at=user.jwt', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: '{}' }))
}
const sent = () => calls.filter((c) => c.url.endsWith('/v1.0/messages')).map((c) => c.body as { to: { identifier: string }[]; content: { template_id: string; variables: { value: string }[] } })
const releases = (fn: string) => calls.filter((c) => c.url.endsWith(`/rpc/${fn}`) && c.body?.p_release === true)

describe('reserva anulada: aviso al cliente', () => {
  it('le llega «reserva_cancelada» con su nombre y lo que reservó', async () => {
    expect(await (await post(`bookings/${BID}/cancel-notice`)).json()).toEqual({ ok: true })
    const [m] = sent()
    expect(m!.to).toEqual([{ identifier: '+573001112233' }])
    expect(m!.content.template_id).toBe('tpl_cancel')
    expect(m!.content.variables.map((v) => v.value)).toEqual(['Karina', expect.stringMatching(/^Parasail para el \S+ 28 nov · 2 personas$/)])
    expect(releases('claim_booking_cancel_notice')).toHaveLength(0)
  })

  it('sin plantilla o en revisión no envía ni gasta el aviso', async () => {
    panel = {}
    expect(await (await post(`bookings/${BID}/cancel-notice`)).json()).toEqual({ ok: false, reason: 'template_not_configured' })
    panel = { cancel_customer_template_id: 'tpl_cancel' }
    tplStatus = 'pending'
    expect(await (await post(`bookings/${BID}/cancel-notice`)).json()).toEqual({ ok: false, reason: 'template_pending' })
    expect(sent()).toHaveLength(0)
    expect(calls.some((c) => c.url.endsWith('/rpc/claim_booking_cancel_notice'))).toBe(false)
  })

  it('ya avisada o con pagos: la base no la entrega y no sale nada', async () => {
    claimBooking = { error: 'paid' }
    expect(await (await post(`bookings/${BID}/cancel-notice`)).json()).toEqual({ ok: false, reason: 'paid' })
    claimBooking = { error: 'already_sent' }
    expect(await (await post(`bookings/${BID}/cancel-notice`)).json()).toEqual({ ok: false, reason: 'already_sent' })
    expect(sent()).toHaveLength(0)
  })

  it('si Superchat no lo acepta, suelta la marca para poder reintentar', async () => {
    messageStatus = 400
    expect(await (await post(`bookings/${BID}/cancel-notice`)).json()).toEqual({ ok: false, reason: 'rejected' })
    expect(releases('claim_booking_cancel_notice')).toHaveLength(1)
  })

  it('solo el administrador (es quien cancela reservas)', async () => {
    role = 'advisor'
    expect((await post(`bookings/${BID}/cancel-notice`)).status).toBe(403)
    expect(sent()).toHaveLength(0)
  })
})

describe('cotización anulada: aviso al cliente', () => {
  it('asesor: le llega «reserva_cancelada» con el plan de la cotización', async () => {
    role = 'advisor'
    expect(await (await post(`quotes/${QID}/cancel-notice`)).json()).toEqual({ ok: true })
    const [m] = sent()
    expect(m!.to).toEqual([{ identifier: '+573005556677' }])
    expect(m!.content.variables.map((v) => v.value)).toEqual(['Ana', expect.stringMatching(/^Parasail para el \S+ 29 nov · 4 personas$/)])
  })

  it('con pago en línea la base no la entrega', async () => {
    claimQuote = { error: 'paid' }
    expect(await (await post(`quotes/${QID}/cancel-notice`)).json()).toEqual({ ok: false, reason: 'paid' })
    expect(sent()).toHaveLength(0)
  })
})
