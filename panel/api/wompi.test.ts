import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './wompi-webhook.js'
import type { BookingRow } from './_lib/store.js'
import { baseReference, createWompiCheckout, integritySignature, parseWompiEvent, verifyWompiEvent, wompiReference } from './_lib/wompi.js'
import { activeProvider, resetProviderCache } from './_lib/gateway.js'
import { reconcileBoldPayments } from './_lib/reconcile.js'

const ID = '53c198b6-2d03-4295-8fbe-5aedd31cd361'
const REF = `${ID}-wmi0abcd1`
const EVENTS = 'prod_events_secreto'
const base = (status: BookingRow['status']): BookingRow =>
  ({
    id: ID,
    created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    status,
    experience_id: 'cabalgata',
    date: '2026-10-30',
    slot_id: 'morning',
    duration_id: 'h1',
    adults: 2,
    children: 0,
    total_cop: 260000,
    amount_due_cop: 52000,
    lang: 'es',
    holder_name: 'Ana Pérez',
    holder_email: 'ana@correo.com',
    holder_phone: '+57 3001234567',
    lodging: 'Hotel Sol',
    bold_link_id: REF,
    bold_payment_url: 'https://checkout.wompi.co/p/?reference=x',
    bold_payment_id: null,
    pay_provider: 'wompi',
    paid_at: status === 'paid' ? '2026-10-28T18:35:00Z' : null,
  }) as BookingRow

/** Un aviso `transaction.updated` firmado como lo firma Wompi (propiedades + timestamp + secreto de Eventos). */
function event(opts: { status?: string; cents?: number; reference?: string; environment?: string; secret?: string } = {}) {
  const tx = { id: '1234-1610641025-49201', amount_in_cents: opts.cents ?? 5_200_000, reference: opts.reference ?? REF, status: opts.status ?? 'APPROVED', payment_method_type: 'CARD' }
  const timestamp = 1530291411
  const checksum = createHash('sha256').update(`${tx.id}${tx.status}${tx.amount_in_cents}${timestamp}${opts.secret ?? EVENTS}`).digest('hex').toUpperCase()
  return {
    event: 'transaction.updated',
    data: { transaction: tx },
    environment: opts.environment ?? 'prod',
    signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum },
    timestamp,
    sent_at: '2018-07-20T16:45:05.000Z',
  }
}
const request = (body: unknown) => new Request('https://x/api/wompi-webhook', { method: 'POST', body: JSON.stringify(body) })

let stored: BookingRow
let sent: { host: string; url: string; body: Record<string, unknown> }[]
let ledger: Record<string, unknown>[]
let logs: Record<string, unknown>[]
let wompiTxs: unknown[]
let settings: { active_provider: string } | null

beforeEach(() => {
  sent = []
  ledger = []
  logs = []
  wompiTxs = []
  settings = { active_provider: 'wompi' }
  resetProviderCache()
  for (const [k, v] of Object.entries({
    WOMPI_PUBLIC_KEY: 'pub_prod_abc',
    WOMPI_PRIVATE_KEY: 'prv_prod_abc',
    WOMPI_EVENTS_SECRET: EVENTS,
    WOMPI_INTEGRITY_SECRET: 'prod_integrity_xyz',
    BOLD_API_KEY: 'bold',
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    RESEND_API_KEY: 're_test',
    TEAM_EMAIL: 'equipo@parasailcartagena.com',
    SUPERCHAT_API_KEY: 'sk',
    SUPERCHAT_CHANNEL_ID: 'mc1',
    ADVISOR_WHATSAPP: '+573101112233',
    SUPERCHAT_TPL_PAID_CUSTOMER: 'tpl_pc',
    SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pa',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    if (url.includes('/rest/v1/payment_gateway_settings')) return new Response(JSON.stringify(settings ? [settings] : []), { status: settings ? 200 : 404 })
    if (url.includes('/rest/v1/bookings') && method === 'GET') return new Response(JSON.stringify([stored]), { status: 200 })
    if (url.includes('/rest/v1/bookings') && method === 'PATCH') {
      if (url.includes('status=neq.paid') && stored.status === 'paid') return new Response('[]', { status: 200 })
      if (url.includes('status=in.') && stored.status === 'paid') return new Response('[]', { status: 200 })
      stored = { ...stored, ...JSON.parse(init.body ?? '{}') }
      return new Response(JSON.stringify([stored]), { status: 200 })
    }
    if (url.includes('/rest/v1/booking_events')) return new Response('', { status: 201 })
    if (url.includes('/rest/v1/payments')) {
      if (method !== 'GET') ledger.push(JSON.parse(init.body ?? '{}'))
      return new Response('[]', { status: 201 })
    }
    if (url.includes('/rest/v1/integration_log')) {
      if (method === 'POST') logs.push(JSON.parse(init.body ?? '{}'))
      return new Response('', { status: 201 })
    }
    if (url.startsWith('https://production.wompi.co/v1/transactions')) return new Response(JSON.stringify({ data: wompiTxs }), { status: 200 })
    sent.push({ host: new URL(url).host, url, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} })
    return new Response('{}', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const settle = () => new Promise((r) => setTimeout(r, 30))

describe('Wompi: firma de integridad y link del Web Checkout', () => {
  it('la firma es la del ejemplo de la documentación de Wompi', () => {
    expect(integritySignature('sk8-438k4-xmxm392-sn2m', 2490000, null, 'prod_integrity_Z5mMke9x0k8gpErbDqwrJXMqsI6SFli6')).toBe('37c8407747e595535433ef8f6a811d853cd943046624a0ec04662b17bbf33bf5')
  })
  it('el link lleva el monto en centavos, una referencia única de la reserva y la firma con la expiración', () => {
    const exp = new Date('2026-11-28T15:30:00.000Z')
    const link = createWompiCheckout({ reference: ID, amount: 52000, redirectUrl: 'https://parasail.co/?reserva=x', expiresAt: exp }, 1_800_000_000_000)
    const u = new URL(link.url)
    expect(u.origin + u.pathname).toBe('https://checkout.wompi.co/p/')
    expect(u.searchParams.get('amount-in-cents')).toBe('5200000')
    expect(u.searchParams.get('currency')).toBe('COP')
    expect(u.searchParams.get('public-key')).toBe('pub_prod_abc')
    expect(u.searchParams.get('reference')).toBe(link.id)
    expect(baseReference(link.id)).toBe(ID)
    expect(u.searchParams.get('signature:integrity')).toBe(integritySignature(link.id, 5200000, exp.toISOString(), 'prod_integrity_xyz'))
    // La llave privada y los secretos nunca van en el link.
    expect(link.url).not.toContain('prv_')
    expect(link.url).not.toContain('integrity_xyz')
  })
  it('una llave pegada dos veces en Vercel (con un salto de línea) se usa una sola vez: Wompi la reconoce', () => {
    vi.stubEnv('WOMPI_PUBLIC_KEY', 'pub_prod_abc\npub_prod_abc')
    vi.stubEnv('WOMPI_INTEGRITY_SECRET', 'prod_integrity_xyz\nprod_integrity_xyz')
    const exp = new Date('2026-11-28T15:30:00.000Z')
    const link = createWompiCheckout({ reference: ID, amount: 13000, redirectUrl: 'https://parasail.co/', expiresAt: exp }, 1_800_000_000_000)
    const u = new URL(link.url)
    expect(u.searchParams.get('public-key')).toBe('pub_prod_abc')
    expect(u.searchParams.get('signature:integrity')).toBe(integritySignature(link.id, 1300000, exp.toISOString(), 'prod_integrity_xyz'))
  })
  it('cada sesión de pago tiene una referencia distinta (Wompi no admite repetirla)', () => {
    expect(wompiReference(ID, 1)).not.toBe(wompiReference(ID, 2))
    expect(baseReference(wompiReference(`cot-${ID}`, Date.now()))).toBe(`cot-${ID}`)
  })
})

describe('Wompi: verificación del aviso', () => {
  it('acepta la firma correcta (sin importar mayúsculas) y rechaza la de otro secreto', () => {
    expect(verifyWompiEvent(event(), null)).toBe(true)
    expect(verifyWompiEvent(event({ secret: 'otro' }), null)).toBe(false)
  })
  it('un monto cambiado invalida la firma', () => {
    const e = event()
    e.data.transaction.amount_in_cents = 100
    expect(verifyWompiEvent(e, null)).toBe(false)
  })
  it('sin secreto de Eventos configurado no se acepta nada', () => {
    vi.stubEnv('WOMPI_EVENTS_SECRET', '')
    expect(verifyWompiEvent(event(), null)).toBe(false)
  })
  it('convierte los centavos a pesos y el estado a resultado', () => {
    expect(parseWompiEvent(event())?.transaction.amount).toBe(52000)
    expect(parseWompiEvent(event({ status: 'DECLINED' }))?.outcome).toBe('rejected')
    expect(parseWompiEvent(event({ status: 'VOIDED' }))?.outcome).toBe('void')
    expect(parseWompiEvent(event({ status: 'PENDING' }))?.outcome).toBe('ignored')
  })
})

describe('webhook de Wompi', () => {
  it('pago aprobado por el monto cobrado: la reserva queda pagada y salen los avisos', async () => {
    stored = base('pending_payment')
    const res = await POST(request(event()))
    expect(res.status).toBe(200)
    expect(stored.status).toBe('paid')
    expect(stored.bold_payment_id).toBe('wompi:1234-1610641025-49201')
    await settle()
    expect(sent.filter((s) => s.host === 'api.superchat.com').length).toBeGreaterThan(0)
    expect(sent.filter((s) => s.host === 'api.resend.com')).toHaveLength(2)
  })
  it('firma inválida: 401 y no se toca la reserva', async () => {
    stored = base('pending_payment')
    const res = await POST(request(event({ secret: 'falso' })))
    expect(res.status).toBe(401)
    expect(stored.status).toBe('pending_payment')
  })
  it('monto distinto: no confirma y deja el pago por verificar', async () => {
    stored = base('pending_payment')
    const res = await POST(request(event({ cents: 1_000_000 })))
    expect(res.status).toBe(200)
    expect(stored.status).toBe('pending_payment')
    expect(ledger.some((p) => p.status === 'pending_verification' && p.amount_cop === 10000)).toBe(true)
  })
  it('rechazo: la reserva pendiente pasa a pago fallido', async () => {
    stored = base('pending_payment')
    await POST(request(event({ status: 'DECLINED' })))
    expect(stored.status).toBe('payment_failed')
  })
  it('un aviso del ambiente de pruebas con llaves de producción se ignora', async () => {
    stored = base('pending_payment')
    const res = await POST(request(event({ environment: 'test' })))
    expect(res.status).toBe(200)
    expect(stored.status).toBe('pending_payment')
  })
  it('una referencia que no es de Parasail Cartagena no se toca', async () => {
    stored = base('pending_payment')
    const res = await POST(request(event({ reference: 'pedido-de-otra-tienda-123' })))
    expect(await res.json()).toEqual({ ok: true, ignored: 'not_parasail' })
    expect(stored.status).toBe('pending_payment')
  })
})

describe('pasarela activa', () => {
  it('usa la elegida en el panel', async () => {
    expect(await activeProvider()).toBe('wompi')
  })
  it('si la elegida no tiene llaves cobra con la otra (y lo registra)', async () => {
    vi.stubEnv('WOMPI_PUBLIC_KEY', '')
    expect(await activeProvider()).toBe('bold')
    await settle()
    expect(logs.some((l) => String(l.message).includes('no tiene sus llaves'))).toBe(true)
  })
  it('sin la tabla de ajustes (migración pendiente) cobra con Bold', async () => {
    settings = null
    expect(await activeProvider()).toBe('bold')
  })
})

describe('conciliación con Wompi', () => {
  it('si el aviso no llegó y hay una transacción APROBADA por el monto, confirma la reserva', async () => {
    stored = base('pending_payment')
    wompiTxs = [
      { id: 'tx-1', status: 'DECLINED', amount_in_cents: 5_200_000, reference: REF },
      { id: 'tx-2', status: 'APPROVED', amount_in_cents: 5_200_000, reference: REF },
    ]
    const out = await reconcileBoldPayments()
    expect(out.confirmed).toBe(1)
    expect(stored.status).toBe('paid')
    expect(stored.bold_payment_id).toBe('wompi:tx-2')
  })
  it('aprobada por otro monto: no confirma', async () => {
    stored = base('pending_payment')
    wompiTxs = [{ id: 'tx-3', status: 'APPROVED', amount_in_cents: 100_000, reference: REF }]
    const out = await reconcileBoldPayments()
    expect(out.confirmed).toBe(0)
    expect(stored.status).toBe('pending_payment')
  })
})
