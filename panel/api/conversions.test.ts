import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildGa4Purchase, buildMetaPurchase, sendPurchaseConversions } from './_lib/conversions.js'
import { sanitizeAttribution } from './_lib/validate.js'
import type { BookingRow } from './_lib/store.js'

const booking = {
  id: '11111111-1111-1111-1111-111111111111',
  status: 'paid',
  experience_id: 'cabalgata',
  adults: 2,
  children: 0,
  total_cop: 130000,
  amount_due_cop: 26000,
  holder_name: 'Ana María Pérez',
  holder_email: ' Ana@Correo.com ',
  holder_phone: '+57 300 123 4567',
  paid_at: '2026-10-30T15:00:00.000Z',
  attribution: { utm_source: 'facebook', utm_campaign: 'verano', fbp: 'fb.1.1.2', fbc: 'fb.1.1.abc', ga_client_id: '123.456', ip: '203.0.113.9', ua: 'UA' },
} as unknown as BookingRow
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('conversiones', () => {
  it('Meta: Purchase con id de deduplicación, valor de la venta y datos personales con hash', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = buildMetaPurchase(booking, 'https://parasailcartagena.com', 'TEST1').data[0] as Record<string, any>
    expect(e.event_id).toBe(booking.id)
    expect(e.event_time).toBe(Math.floor(Date.parse('2026-10-30T15:00:00Z') / 1000))
    expect(e.custom_data).toMatchObject({ currency: 'COP', value: 130000, paid_online: 26000 })
    expect(e.user_data.em).toEqual([sha('ana@correo.com')])
    expect(e.user_data.ph).toEqual([sha('573001234567')])
    expect(e.user_data.fn).toEqual([sha('ana')])
    expect(e.user_data.ln).toEqual([sha('maría pérez')])
    expect(e.user_data).toMatchObject({ fbp: 'fb.1.1.2', fbc: 'fb.1.1.abc', client_ip_address: '203.0.113.9' })
    expect(JSON.stringify(e)).not.toContain('Ana@Correo')
    expect(buildMetaPurchase(booking, undefined, 'TEST1').test_event_code).toBe('TEST1')
    expect(buildMetaPurchase(booking, undefined).test_event_code).toBeUndefined()
  })

  it('GA4: usa el client_id del navegador o, si no hay, el id de la reserva', () => {
    expect(buildGa4Purchase(booking).client_id).toBe('123.456')
    expect(buildGa4Purchase({ ...booking, attribution: null } as BookingRow).client_id).toBe(booking.id)
    expect(buildGa4Purchase(booking).events[0]!.params).toMatchObject({ transaction_id: booking.id, value: 130000, currency: 'COP', campaign: 'verano' })
  })

  it('sin credenciales no llama a nadie; con credenciales envía a Meta y a GA4', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => (calls.push(url), new Response('{}')))
    await sendPurchaseConversions(booking)
    expect(calls).toEqual([])
    for (const [k, v] of Object.entries({ META_PIXEL_ID: '123456789', META_CAPI_TOKEN: 't', GA4_ID: 'G-ABC', GA4_API_SECRET: 's' })) vi.stubEnv(k, v)
    await sendPurchaseConversions(booking)
    expect(calls.some((u) => u.startsWith('https://graph.facebook.com/') && u.includes('/123456789/events'))).toBe(true)
    expect(calls.some((u) => u.startsWith('https://www.google-analytics.com/mp/collect') && u.includes('measurement_id=G-ABC'))).toBe(true)
  })

  it('un fallo de red no lanza error (corre en segundo plano)', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('down')
    })
    for (const [k, v] of Object.entries({ META_PIXEL_ID: '123456789', META_CAPI_TOKEN: 't' })) vi.stubEnv(k, v)
    await expect(sendPurchaseConversions(booking)).resolves.toBeUndefined()
  })

  it('la atribución del cliente se sanea: solo claves conocidas, texto corto', () => {
    const out = sanitizeAttribution({ utm_source: ' facebook\n', utm_campaign: 'x'.repeat(500), evil: 'x', fbclid: 5, ip: '1.1.1.1' })
    expect(out).toEqual({ utm_source: 'facebook', utm_campaign: 'x'.repeat(200), canal: 'facebook' })
    expect(sanitizeAttribution(null)).toEqual({})
  })
})
