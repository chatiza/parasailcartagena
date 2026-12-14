// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleConfirmReservationTap, isConfirmReservationTap } from './_lib/reservationPdf.js'
import { handleCampaignWebhook } from './_lib/campaigns.js'

/** «Confirmar reserva» en el mensaje de pago recibido: al cliente le llega solo el PDF actualizado de su reserva (ventas de cotización). */

const NOW = Date.parse('2026-11-28T05:40:00Z')
const SOLD = { id: 'q1', slug: 'HP9BDVV7', phone: '+57 300 111 0001', first_name: 'Jaider Sánchez', sold_at: '2026-11-28T05:35:00Z' }
const PUB = {
  id: 'q1', slug: 'HP9BDVV7', code: 'COT-0070', created_at: '2026-11-28T05:30:00Z', valid_until: '2026-12-01', state: 'sold', first_name: 'Jaider', last_name: 'Sánchez',
  hotel: null, message: null, total_cop: 60000, deposit_cop: 6000, paid_cop: 6000, balance_cop: 54000, seller: 'Laura', pay_plan: 'deposit',
  items: [{ name: 'Velero', description: null, date: '2026-11-28', start_time: '05:00', adults: 1, children: 0, infants: 0, per_person: true, unit_price_cop: 60000, discount_cop: 0, total_cop: 60000 }],
  bold_link_id: null, bold_link_url: null, bold_link_amount: null, bold_link_at: null,
}
let calls: { url: string; method: string; body?: unknown }[]
let sold: Record<string, unknown>[]

beforeEach(() => {
  calls = []
  sold = [SOLD]
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: unknown } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.includes('/rest/v1/quotes?status=eq.sold')) return ok(sold)
    if (u.endsWith('/rpc/quote_by_token')) return ok(PUB)
    if (u.includes('/rest/v1/quotes?id=eq.')) return ok([{ pay_plan: 'deposit' }])
    if (u === 'https://api.superchat.com/v1.0/files') return ok({ id: 'fi_reserva' })
    if (u === 'https://api.superchat.com/v1.0/messages') return ok({ id: `mr_${calls.length}`, status: 'processing', conversation_id: 'cv_1' })
    if (u.includes('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const sent = () => calls.filter((c) => c.url === 'https://api.superchat.com/v1.0/messages').map((c) => c.body as { to: { identifier: string }[]; content: Record<string, unknown> })
const tap = (body = 'Confirmar reserva', from = '+573001110001') => handleConfirmReservationTap({ from: { identifier: from }, content: { body } }, NOW)

describe('el cliente toca «Confirmar reserva»', () => {
  it('reconoce el botón y nada más', () => {
    expect(isConfirmReservationTap('Confirmar reserva')).toBe(true)
    expect(isConfirmReservationTap('confirmar reserva ✅')).toBe(true)
    expect(isConfirmReservationTap('¿Cómo confirmo la reserva del velero?')).toBe(false)
    expect(isConfirmReservationTap('Confirmar')).toBe(false)
  })

  it('le llega «Aquí tienes tu reserva» y el PDF actualizado de su reserva («Reserva-0070.pdf»)', async () => {
    expect(await tap()).toBe(true)
    const upload = calls.find((c) => c.url === 'https://api.superchat.com/v1.0/files')!
    expect(((upload.body as FormData).get('file') as File).name).toBe('Reserva-0070.pdf')
    expect(sent().map((m) => m.content)).toEqual([
      { type: 'text', body: '¡Listo, Jaider! Aquí tienes tu reserva 👇' },
      { type: 'media', file_id: 'fi_reserva' },
    ])
    expect(sent()[0]!.to).toEqual([{ identifier: '+573001110001' }])
  })

  it('sin una venta de cotización reciente (p. ej. una reserva de la web) no hace nada: la atiende el equipo', async () => {
    sold = [{ ...SOLD, phone: '3009998877' }]
    expect(await tap()).toBe(false)
    expect(sent()).toHaveLength(0)
  })

  it('llega por el aviso de Superchat de mensajes que entran', async () => {
    const out = await handleCampaignWebhook({ event: 'message_inbound', message: { content: { type: 'text', body: 'Confirmar reserva' }, from: { identifier: '+573001110001' }, to: { channel_id: 'mc_parasail' } } })
    expect(out).toMatchObject({ action: 'reservation_pdf' })
  })
})
