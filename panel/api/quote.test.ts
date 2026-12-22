import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './quote.js'
import { POST as webhook } from './bold-webhook.js'
import type { QuoteForClient } from './_lib/quotes.js'
import { teamNetHash } from './_lib/quoteTeamIp.js'

/** Cotizaciones del lado del servidor: el enlace del cliente, su PDF, el link de pago y el aviso de Bold que la convierte en venta. */

const TOKEN = 'K7P2QX9M'
const TEN = 'K7P2QX9MHT' // los códigos de 10 de antes
const OLD_TOKEN = 'a'.repeat(64)
const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
const BOOKINGS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']

const quote = (over: Partial<QuoteForClient> = {}): QuoteForClient => ({
  id: QID, slug: TOKEN, code: 'COT-0007', created_at: '2026-11-13T15:00:00Z', valid_until: '2099-11-20', state: 'open',
  first_name: 'Ana', last_name: 'Cotiza', message: 'Incluye fotos y video', total_cop: 970000, deposit_cop: 300000, paid_cop: 0, seller: 'Laura',
  items: [
    { name: 'Parasail', description: 'Al atardecer', date: '2099-11-21', start_time: '17:00', adults: 2, children: 1, infants: 1, per_person: true, unit_price_cop: 130000, discount_cop: 20000, total_cop: 370000 },
    { name: 'Parasail privado (bote completo)', description: null, date: null, start_time: null, adults: 2, children: 0, infants: 0, per_person: false, unit_price_cop: 600000, discount_cop: 0, total_cop: 600000 },
  ],
  bold_link_id: null, bold_link_url: null, bold_link_amount: null, bold_link_at: null,
  ...over,
})

let current: QuoteForClient | null
let calls: { url: string; method: string; body: unknown }[]
let paidResult: Record<string, unknown>
let quoteRow: Record<string, unknown> | null
/** Lo que responde quote_confirm_attendance (el cliente confirmó su asistencia en «Todo en la actividad»). */
let confirmResult: Record<string, unknown>

beforeEach(() => {
  current = quote()
  calls = []
  paidResult = { status: 'sold', booking_id: BOOKINGS[0] }
  confirmResult = { status: 'sold', booking_id: BOOKINGS[0] }
  quoteRow = { id: QID, number: 7, status: 'open', deposit_cop: 300000, bold_link_amount: 300000, online_paid_cop: null }
  for (const [k, v] of Object.entries({
    SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', BOLD_API_KEY: 'bold', BOLD_SECRET_KEY: 'secreto', SITE_URL: 'https://parasail.test',
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ url, method, body })
    if (url.endsWith('/rest/v1/rpc/quote_by_token')) return new Response(JSON.stringify(current), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/quote_paid_online')) return new Response(JSON.stringify(paidResult), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/quote_confirm_attendance')) return new Response(JSON.stringify(confirmResult), { status: 200 })
    if (url.includes('/rest/v1/quotes?') && method === 'GET') return new Response(JSON.stringify(quoteRow ? [quoteRow] : []), { status: 200 })
    if (url.includes('/rest/v1/quotes?') && method === 'PATCH') return new Response(null, { status: 204 })
    if (url.includes('/rest/v1/quote_items')) return new Response(JSON.stringify(BOOKINGS.map((booking_id) => ({ booking_id }))), { status: 200 })
    if (url === 'https://parasail.test/photos/parasail-700.jpg' || url === 'https://x.supabase.co/storage/v1/object/public/product-photos/abc-123.jpg')
      return new Response(readFileSync('public/photos/parasail-700.jpg'), { status: 200, headers: { 'content-type': 'image/jpeg' } })
    if (url.startsWith('https://integrations.api.bold.co/online/link/v1')) return new Response(JSON.stringify({ payload: { payment_link: 'LNK_NEW', url: 'https://checkout.bold.co/payment/LNK_NEW' } }), { status: 200 })
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const get = (q: string) => GET(new Request(`https://parasail.test/api/quote?${q}`, { headers: { 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 200)}` } }))
const pay = (origin = 'https://parasail.test') => POST(new Request(`https://parasail.test/api/quote?t=${TOKEN}&action=pay`, { method: 'POST', headers: { origin, 'x-forwarded-for': `10.1.0.${Math.floor(Math.random() * 200)}` }, body: '{}' }))

describe('enlace del cliente (/q/<enlace>)', () => {
  it('devuelve la cotización sin el id interno ni los datos del link de Bold, y cuenta la visita', async () => {
    // Parasail no lleva hospedaje: aunque la base aún mande el hotel de una cotización vieja, el cliente no lo ve.
    current = { ...quote({ bold_link_id: 'LNK_OLD', bold_link_url: 'https://checkout.bold.co/payment/LNK_OLD' }), hotel: 'Hotel Sol' } as QuoteForClient
    const res = await get(`t=${TOKEN}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
    const data = (await res.json()) as Record<string, unknown>
    expect(data.code).toBe('COT-0007')
    expect(data.can_pay).toBe(true)
    for (const k of ['id', 'bold_link_id', 'bold_link_url', 'bold_link_amount', 'bold_link_at', 'hotel']) expect(data).not.toHaveProperty(k)
    expect(calls.find((c) => c.url.endsWith('quote_by_token'))?.body).toEqual({ p_token: TOKEN, p_track: true })
  })

  it('con track=0 (el equipo la mira, o la página se recarga esperando el pago) NO cuenta como visita del cliente', async () => {
    expect((await get(`t=${TOKEN}&track=0`)).status).toBe(200)
    expect(calls.find((c) => c.url.endsWith('quote_by_token'))?.body).toEqual({ p_token: TOKEN, p_track: false })
  })

  it('desde la red del equipo que creó, editó o envió la cotización (el asesor abre su propio enlace) NO cuenta como visita', async () => {
    const team = (ip: string) => GET(new Request(`https://parasail.test/api/quote?t=${TOKEN}`, { headers: { 'x-real-ip': ip } }))
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.includes('/rest/v1/quote_team_ips?')) {
        calls.push({ url, method: 'GET', body: undefined })
        return new Response(JSON.stringify(url.includes('quotes.slug=eq.K7P2QX9M') && url.includes(`ip_hash=eq.${teamNetHash(new Request('https://x', { headers: { 'x-real-ip': '181.49.12.7' } }))}`) ? [{ quote_id: QID }] : []), { status: 200 })
      }
      return base(url, init)
    })
    expect((await team('181.49.12.7')).status).toBe(200)
    expect(calls.find((c) => c.url.endsWith('quote_by_token'))?.body).toEqual({ p_token: TOKEN, p_track: false })
    // El cliente, desde otra red, sí cuenta.
    calls = []
    expect((await team('190.24.8.99')).status).toBe(200)
    expect(calls.find((c) => c.url.endsWith('quote_by_token'))?.body).toEqual({ p_token: TOKEN, p_track: true })
  })

  it('abre con el código corto (en mayúsculas o minúsculas), con el de 10 de antes y con el enlace largo de antes', async () => {
    expect((await get(`t=${TOKEN.toLowerCase()}`)).status).toBe(200)
    expect((await get(`t=${TEN}`)).status).toBe(200)
    expect((await get(`t=${OLD_TOKEN}`)).status).toBe(200)
    expect(calls.filter((c) => c.url.endsWith('quote_by_token')).map((c) => (c.body as { p_token: string }).p_token)).toEqual([TOKEN.toLowerCase(), TEN, OLD_TOKEN])
  })

  it('un enlace inventado o mal formado: «no existe» (y uno mal formado ni consulta la base)', async () => {
    current = null
    expect((await get(`t=${TOKEN}`)).status).toBe(404)
    calls = []
    expect((await get('t=../../etc')).status).toBe(404)
    expect((await get('t=K7P2QX90')).status).toBe(404) // el 0 no existe en los códigos
    expect((await get('t=K7P2QX9MH')).status).toBe(404) // ni códigos de 9
    expect(calls).toHaveLength(0)
  })

  it('vercel.json lleva /cot/<código de 8 o de 10> a la página y al PDF, y los enlaces de antes (/cotizacion/…) también', () => {
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: { source: string; destination: string }[] }
    for (const prefix of ['/cot/', '/cotizacion/']) {
      const route = (dest: string): RegExp => new RegExp(`^${cfg.rewrites.find((r) => r.source.startsWith(prefix) && r.destination === dest)!.source.replace(':code(', '(')}$`)
      const page = route('/cotizacion.html')
      const pdf = route('/api/quote?t=:code&format=pdf')
      for (const code of [TOKEN, TEN]) {
        expect(page.test(`${prefix}${code}`)).toBe(true)
        expect(pdf.test(`${prefix}${code}.pdf`)).toBe(true)
      }
      expect(page.test(`${prefix}K7P2QX9`)).toBe(false)
      expect(pdf.test(`${prefix}K7P2QX9MHTX.pdf`)).toBe(false)
    }
  })

  it('sin Bold configurado no ofrece pagar en línea', async () => {
    vi.stubEnv('BOLD_API_KEY', '')
    const data = (await (await get(`t=${TOKEN}`)).json()) as { can_pay: boolean }
    expect(data.can_pay).toBe(false)
  })

  it('el PDF se genera (con la marca) y descargarlo no cuenta como visita', async () => {
    const res = await get(`t=${TOKEN}&format=pdf`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toContain('Cotizacion-0007.pdf')
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
    expect(bytes.length).toBeGreaterThan(5000)
    expect(calls.find((c) => c.url.endsWith('quote_by_token'))?.body).toEqual({ p_token: TOKEN, p_track: false })
  })

  it('vendida, el PDF ya es la RESERVA: se llama «Reserva-0007.pdf» y no dice «Cotización» ni «COT-»', async () => {
    current = quote({ state: 'sold', paid_cop: 52000, balance_cop: 918000 })
    const res = await get(`t=${TOKEN}&format=pdf`)
    expect(res.headers.get('content-disposition')).toContain('Reserva-0007.pdf')
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()))
    expect(doc.getTitle()).toBe('Reserva N.º 0007 · Parasail Cartagena')
    // Abierta sigue siendo la cotización.
    current = quote()
    const open = await PDFDocument.load(new Uint8Array(await (await get(`t=${TOKEN}&format=pdf`)).arrayBuffer()))
    expect(open.getTitle()).toBe('Cotización COT-0007 · Parasail Cartagena')
  })

  it('el PDF lleva la foto de cada producto: las de la web desde el sitio y las subidas desde Storage', async () => {
    const base = quote().items[0]!
    current = quote({ items: [{ ...base, photo: '/photos/parasail-700.jpg' }, { ...base, photo: '/fotos/abc-123.jpg' }, { ...base, photo: null }] })
    const res = await get(`t=${TOKEN}&format=pdf`)
    expect(res.status).toBe(200)
    expect(calls.some((c) => c.url === 'https://parasail.test/photos/parasail-700.jpg')).toBe(true)
    expect(calls.some((c) => c.url === 'https://x.supabase.co/storage/v1/object/public/product-photos/abc-123.jpg')).toBe(true)
    const withPhotos = (await res.arrayBuffer()).byteLength
    current = quote({ items: [{ ...base, photo: null }, { ...base, photo: null }, { ...base, photo: null }] })
    const without = (await (await get(`t=${TOKEN}&format=pdf`)).arrayBuffer()).byteLength
    expect(withPhotos - without).toBeGreaterThan(40_000) // la foto (~47 KB) va incrustada una sola vez aunque se repita
  })

  it('con fotos (miniaturas) una cotización de 4 productos, nota y botón de pago cabe en UNA hoja', async () => {
    const base = { ...quote().items[0]!, photo: '/photos/parasail-700.jpg' }
    current = quote({ items: [base, { ...base, description: null }, { ...base, description: null }, { ...base, photo: null, description: null }] })
    const doc = await PDFDocument.load(new Uint8Array(await (await get(`t=${TOKEN}&format=pdf`)).arrayBuffer()))
    expect(doc.getPageCount()).toBe(1)
  })

  it('con el vuelo, el PDF lleva el enlace al mapa del punto de salida (también la reserva); sin el vuelo, no', async () => {
    const mapLinks = async () => {
      const doc = await PDFDocument.load(new Uint8Array(await (await get(`t=${TOKEN}&format=pdf`)).arrayBuffer()))
      return doc.context.enumerateIndirectObjects().filter(([, o]) => o.toString().includes('Muelle%20de%20los%20Pegasos')).length
    }
    const base = quote().items[0]!
    const flight = { ...base, name: 'Parasail' }
    current = quote({ items: [flight] })
    expect(await mapLinks()).toBe(1)
    current = quote({ state: 'sold', paid_cop: 52000, balance_cop: 918000, items: [flight] })
    expect(await mapLinks()).toBe(1)
    current = quote({ items: [{ ...base, name: 'Video con drone' }] })
    expect(await mapLinks()).toBe(0)
  })

  it('4 productos con el vuelo, TODOS con foto, y nota: también en UNA hoja (con la versión corta de lo que incluye)', async () => {
    const base = { ...quote().items[0]!, name: 'Parasail', description: null, photo: '/photos/parasail-700.jpg' }
    current = quote({ items: [base, base, base, base] })
    const doc = await PDFDocument.load(new Uint8Array(await (await get(`t=${TOKEN}&format=pdf`)).arrayBuffer()))
    expect(doc.getPageCount()).toBe(1)
  })

  it('una foto que no llega (o una ruta que no es nuestra) no impide el PDF', async () => {
    current = quote({ items: [{ ...quote().items[0]!, photo: '/photos/no-existe.jpg' }, { ...quote().items[0]!, photo: 'https://otro-sitio.com/x.jpg' }] })
    const res = await get(`t=${TOKEN}&format=pdf`)
    expect(res.status).toBe(200)
    expect(calls.some((c) => c.url.includes('otro-sitio'))).toBe(false)
  })

  it('el PDF de una cotización con muchos productos se reparte en varias páginas', async () => {
    current = quote({ items: Array.from({ length: 14 }, (_, i) => ({ ...quote().items[0]!, name: `Producto ${i + 1}`, description: 'Incluye guía bilingüe, chaleco y equipo de vuelo, fotos profesionales y bebida de bienvenida para todo el grupo.' })) })
    const res = await get(`t=${TOKEN}&format=pdf`)
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()))
    expect(doc.getPageCount()).toBeGreaterThan(1)
  })
})

describe('pagar en línea', () => {
  it('crea el link de Bold por lo que confirma (abono), con referencia cot-<id>, y lo guarda en la cotización', async () => {
    const res = await pay()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: 'https://checkout.bold.co/payment/LNK_NEW' })
    const bold = calls.find((c) => c.url.startsWith('https://integrations.api.bold.co'))!.body as { amount: { total_amount: number }; reference: string; callback_url: string; description: string }
    expect(bold.amount.total_amount).toBe(300000)
    expect(bold.reference).toBe(`cot-${QID}`)
    expect(bold.callback_url).toBe(`https://parasail.test/cot/${TOKEN.toLowerCase()}?pago=1`)
    expect(bold.description).toContain('COT-0007')
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.url).toContain(`quotes?id=eq.${QID}&status=eq.open`)
    expect(patch.body).toMatchObject({ bold_link_id: 'LNK_NEW', bold_link_amount: 300000 })
  })

  it('reutiliza el link vigente del mismo valor (no crea otro en Bold)', async () => {
    current = quote({ bold_link_id: 'LNK_OLD', bold_link_url: 'https://checkout.bold.co/payment/LNK_OLD', bold_link_amount: 300000, bold_link_at: new Date().toISOString() })
    expect(await (await pay()).json()).toEqual({ url: 'https://checkout.bold.co/payment/LNK_OLD' })
    expect(calls.some((c) => c.url.startsWith('https://integrations.api.bold.co'))).toBe(false)
  })

  it('si cambió el valor a pagar, crea un link nuevo', async () => {
    current = quote({ bold_link_url: 'https://checkout.bold.co/payment/LNK_OLD', bold_link_amount: 200000, bold_link_at: new Date().toISOString() })
    expect(await (await pay()).json()).toEqual({ url: 'https://checkout.bold.co/payment/LNK_NEW' })
  })

  it('vencida, vendida o anulada: no se paga', async () => {
    current = quote({ state: 'expired' })
    expect(await (await pay()).json()).toEqual({ error: 'quote_expired' })
    current = quote({ state: 'sold' })
    expect((await pay()).status).toBe(409)
    current = quote({ state: 'cancelled' })
    expect((await pay()).status).toBe(409)
  })

  it('solo desde la propia web', async () => {
    expect((await pay('https://otro-sitio.com')).status).toBe(403)
  })
})

const confirm = () => POST(new Request(`https://parasail.test/api/quote?t=${TOKEN}&action=confirm`, { method: 'POST', headers: { origin: 'https://parasail.test', 'x-forwarded-for': `10.2.0.${Math.floor(Math.random() * 200)}` }, body: '{}' }))

describe('formas de pago', () => {
  it('la página recibe la forma de pago; sin la migración (o en las de antes) es «Abono»', async () => {
    expect(await (await get(`t=${TOKEN}&track=0`)).json()).toMatchObject({ pay_plan: 'deposit', can_pay: true, can_confirm: false })
    quoteRow = { ...quoteRow, pay_plan: 'commission' }
    expect(await (await get(`t=${TOKEN}&track=0`)).json()).toMatchObject({ pay_plan: 'commission', can_pay: true })
  })

  it('«Todo en la actividad»: no se paga en línea (no hay link de Bold), se confirma la asistencia', async () => {
    quoteRow = { ...quoteRow, pay_plan: 'onsite' }
    current = quote({ deposit_cop: 0 })
    expect(await (await get(`t=${TOKEN}&track=0`)).json()).toMatchObject({ pay_plan: 'onsite', can_pay: false, can_confirm: true })
    expect(await (await pay()).json()).toEqual({ error: 'nothing_to_pay' })
    expect(calls.some((c) => c.url.startsWith('https://integrations.api.bold.co'))).toBe(false)
  })

  it('el cliente confirma su asistencia: la base la vuelve venta (se bloquean los cupos) y sale la confirmación como una venta manual', async () => {
    quoteRow = { ...quoteRow, pay_plan: 'onsite' }
    current = quote({ deposit_cop: 0 })
    const res = await confirm()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'sold' })
    expect(calls.find((c) => c.url.endsWith('quote_confirm_attendance'))?.body).toEqual({ p_id: QID })
    await settle()
    for (const id of BOOKINGS) expect(calls.some((c) => c.url.includes(`/rest/v1/bookings?id=eq.${id}`))).toBe(true)
  })

  it('confirmar en una cotización que no es «Todo en la actividad» no hace nada', async () => {
    const res = await confirm()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'not_onsite' })
    expect(calls.some((c) => c.url.endsWith('quote_confirm_attendance'))).toBe(false)
  })

  it('sin cupo al confirmar: no se vende, se le dice al cliente y queda el error para el asesor', async () => {
    quoteRow = { ...quoteRow, pay_plan: 'onsite' }
    current = quote({ deposit_cop: 0 })
    confirmResult = { status: 'not_converted', error: 'sold_out' }
    const res = await confirm()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'sold_out' })
    await settle()
    const log = calls.find((c) => c.url.includes('integration_log') && c.method === 'POST')
    expect(JSON.stringify(log?.body)).toContain('ya no había cupo')
    expect(calls.some((c) => c.url.includes(`/rest/v1/bookings?id=eq.`))).toBe(false)
  })

  it('/pagar/<código> (el botón «En línea» de WhatsApp) lleva directo a Bold por el valor de la cotización', async () => {
    const res = await get(`t=${TOKEN}&action=go`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://checkout.bold.co/payment/LNK_NEW')
    expect(calls.find((c) => c.url.startsWith('https://integrations.api.bold.co'))?.body).toMatchObject({ amount_type: 'CLOSE', amount: { total_amount: 300000 } })
  })

  it('/pagar/<código> de una cotización que ya no se puede pagar lleva a su página (nunca a un error)', async () => {
    current = quote({ state: 'sold' })
    const res = await get(`t=${TOKEN}&action=go`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`/cot/${TOKEN.toLowerCase()}`)
  })

  it('vercel.json lleva /pagar/<código> al pago', () => {
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: { source: string; destination: string }[] }
    expect(cfg.rewrites).toContainEqual({ source: '/pagar/:code([A-Za-z0-9]{8,10})', destination: '/api/quote?t=:code&action=go' })
  })

  it('confirmar dos veces no repite nada', async () => {
    quoteRow = { ...quoteRow, pay_plan: 'onsite' }
    current = quote({ state: 'sold' })
    expect(await (await confirm()).json()).toEqual({ status: 'already_sold' })
    expect(calls.some((c) => c.url.endsWith('quote_confirm_attendance'))).toBe(false)
  })
})

const signed = (reference: string, amount = 300000, type = 'SALE_APPROVED') => {
  const body = JSON.stringify({ id: `evt-${Math.random()}`, type, subject: 'PAY-Q', data: { payment_id: 'PAY-Q', amount: { currency: 'COP', total: amount }, metadata: { reference } } })
  const signature = createHmac('sha256', 'secreto').update(Buffer.from(body).toString('base64')).digest('hex')
  return webhook(new Request('https://x/api/bold-webhook', { method: 'POST', headers: { 'x-bold-signature': signature }, body }))
}
const settle = () => new Promise((r) => setTimeout(r, 30))

describe('aviso de Bold de una cotización', () => {
  it('pago aprobado por el valor del link: la base la convierte en venta y cada reserva nueva se confirma como una venta manual', async () => {
    const res = await signed(`cot-${QID}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, quote: 'sold' })
    expect(calls.find((c) => c.url.endsWith('quote_paid_online'))?.body).toEqual({ p_id: QID, p_amount: 300000, p_payment_id: 'PAY-Q', p_convert: true })
    await settle()
    // Cada reserva nueva se lee para mandar su confirmación (WhatsApp) y su fila de la hoja.
    for (const id of BOOKINGS) expect(calls.some((c) => c.url.includes(`/rest/v1/bookings?id=eq.${id}`))).toBe(true)
    expect(calls.some((c) => c.url.includes('/rest/v1/booking_events') && c.method === 'POST')).toBe(true)
  })

  it('valor distinto al del link (pagó el link viejo): el pago queda guardado en la cotización, sin venderse sola, y a la vista', async () => {
    paidResult = { status: 'paid_not_converted', error: 'amount_mismatch' }
    const res = await signed(`cot-${QID}`, 100)
    expect(await res.json()).toEqual({ ok: true, quote: 'paid_not_converted' })
    expect(calls.find((c) => c.url.endsWith('quote_paid_online'))?.body).toEqual({ p_id: QID, p_amount: 100, p_payment_id: 'PAY-Q', p_convert: false })
    await settle()
    expect(calls.some((c) => c.url.includes('/rest/v1/bookings?id=eq.'))).toBe(false)
    expect(calls.find((c) => c.url.includes('integration_log'))?.body).toMatchObject({ level: 'error', message: expect.stringMatching(/COT-0007.*link vigente/) })
  })

  it('pago con la cotización ya vendida a mano: queda «por verificar» en sus reservas (no se ignora) y no se repite la confirmación', async () => {
    paidResult = { status: 'paid_after_sale' }
    expect(await (await signed(`cot-${QID}`)).json()).toEqual({ ok: true, quote: 'paid_after_sale' })
    await settle()
    expect(calls.find((c) => c.url.includes('integration_log'))?.body).toMatchObject({ level: 'error', message: expect.stringContaining('por verificar') })
    // Solo se actualiza la fila de la hoja; al cliente no le llega otra confirmación.
    expect(calls.some((c) => c.url.includes('/rest/v1/bookings?id=eq.'))).toBe(false)
    for (const id of BOOKINGS) expect(calls.some((c) => c.url.includes(`admin_bookings?id=eq.${id}`))).toBe(true)
  })

  it('un segundo pago distinto sobre una cotización pagada sin convertir: queda como error para revisarlo en Bold', async () => {
    paidResult = { status: 'extra_payment' }
    expect(await (await signed(`cot-${QID}`)).json()).toEqual({ ok: true, quote: 'extra_payment' })
    await settle()
    expect(calls.find((c) => c.url.includes('integration_log'))?.body).toMatchObject({ level: 'error', message: expect.stringContaining('SEGUNDO pago') })
  })

  it('pago aprobado de una cotización que ya no existe (eliminada): error a la vista, no un simple aviso', async () => {
    quoteRow = null
    expect(await (await signed(`cot-${QID}`)).json()).toEqual({ ok: true, quote: 'not_found' })
    await settle()
    expect(calls.find((c) => c.url.includes('integration_log'))?.body).toMatchObject({ level: 'error', message: expect.stringContaining('ya no existe') })
  })

  it('pagó pero no se pudo convertir (sin cupo): queda el error a la vista y no se avisa a nadie', async () => {
    paidResult = { status: 'paid_not_converted', error: 'sold_out' }
    const res = await signed(`cot-${QID}`)
    expect(await res.json()).toEqual({ ok: true, quote: 'paid_not_converted' })
    await settle()
    expect(calls.some((c) => c.url.includes('/rest/v1/bookings?id=eq.'))).toBe(false)
    expect(calls.find((c) => c.url.includes('integration_log'))?.body).toMatchObject({ level: 'error', message: expect.stringContaining('conviértela a mano') })
  })

  it('aviso repetido (ya vendida): responde bien y no repite avisos', async () => {
    paidResult = { status: 'already_sold' }
    expect(await (await signed(`cot-${QID}`)).json()).toEqual({ ok: true, quote: 'already_sold' })
    await settle()
    expect(calls.some((c) => c.url.includes('/rest/v1/bookings?id=eq.'))).toBe(false)
  })

  it('un rechazo solo se registra: la cotización sigue abierta para volver a intentar', async () => {
    expect(await (await signed(`cot-${QID}`, 300000, 'SALE_REJECTED')).json()).toEqual({ ok: true, quote: 'ignored' })
    expect(calls.some((c) => c.url.endsWith('quote_paid_online'))).toBe(false)
  })

  it('una referencia que no es nuestra se sigue ignorando sin tocar la base', async () => {
    expect(await (await signed('cot-otra-cosa')).json()).toEqual({ ok: true, ignored: 'not_parasail' })
    expect(calls.some((c) => c.url.includes('supabase'))).toBe(false)
  })
})

describe('conciliación con Bold (el aviso del pago no llegó)', () => {
  const LINK = 'LNK_QUOTE1'
  let link: Record<string, unknown>
  beforeEach(() => {
    link = { id: LINK, status: 'PAID', total: 300000, reference: `cot-${QID}`, transaction_id: 'TX-1', is_sandbox: false }
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.includes('/rest/v1/quotes?online_paid_cop=is.null')) {
        calls.push({ url, method: 'GET', body: undefined })
        return new Response(JSON.stringify([{ id: QID, number: 7, status: 'open', bold_link_id: LINK, bold_link_amount: 300000, deposit_cop: 300000 }]), { status: 200 })
      }
      if (url === `https://integrations.api.bold.co/online/link/v1/${LINK}`) {
        calls.push({ url, method: 'GET', body: undefined })
        return new Response(JSON.stringify({ payload: link }), { status: 200 })
      }
      return base(url, init)
    })
  })

  it('link de la cotización PAGADO: se registra igual que con el aviso (venta + confirmaciones)', async () => {
    const { reconcileQuoteLinks } = await import('./_lib/quote-payments.js')
    expect(await reconcileQuoteLinks()).toEqual({ checked: 1, applied: 1 })
    expect(calls.find((c) => c.url.endsWith('quote_paid_online'))?.body).toEqual({ p_id: QID, p_amount: 300000, p_payment_id: 'TX-1', p_convert: true })
    await settle()
    for (const id of BOOKINGS) expect(calls.some((c) => c.url.includes(`/rest/v1/bookings?id=eq.${id}`))).toBe(true)
  })

  it('solo mira las cotizaciones con link reciente y sin pago registrado', async () => {
    const { reconcileQuoteLinks } = await import('./_lib/quote-payments.js')
    await reconcileQuoteLinks(Date.parse('2026-11-16T15:00:00Z'))
    const q = decodeURIComponent(calls.find((c) => c.url.includes('/rest/v1/quotes?online_paid_cop=is.null'))!.url)
    expect(q).toContain('bold_link_id=not.is.null')
    expect(q).toContain('bold_link_at=gte.2026-11-16T13:00:00.000Z') // hasta 2 h atrás
    expect(q).toContain('bold_link_at=lte.2026-11-16T14:58:00.000Z') // le da 2 min al aviso normal
  })

  it('sin pagar todavía (ACTIVE): no hace nada', async () => {
    link = { ...link, status: 'ACTIVE' }
    const { reconcileQuoteLinks } = await import('./_lib/quote-payments.js')
    expect(await reconcileQuoteLinks()).toEqual({ checked: 1, applied: 0 })
    expect(calls.some((c) => c.url.endsWith('quote_paid_online'))).toBe(false)
  })

  it('un pago de PRUEBAS en producción o con otra referencia NO se registra (queda el error)', async () => {
    link = { ...link, is_sandbox: true }
    const { reconcileQuoteLinks } = await import('./_lib/quote-payments.js')
    await reconcileQuoteLinks()
    link = { ...link, is_sandbox: false, reference: 'cot-otra' }
    await reconcileQuoteLinks()
    expect(calls.some((c) => c.url.endsWith('quote_paid_online'))).toBe(false)
    expect(calls.filter((c) => c.url.includes('integration_log')).map((c) => (c.body as { message: string }).message).join(' ')).toMatch(/PRUEBAS.*referencia/)
  })

  it('el mismo pago ya registrado por el aviso: la base lo reconoce y no cuenta doble', async () => {
    paidResult = { status: 'duplicate' }
    const { reconcileQuoteLinks } = await import('./_lib/quote-payments.js')
    expect(await reconcileQuoteLinks()).toEqual({ checked: 1, applied: 0 })
  })
})

describe('vencida: «Pedir que me la renueven»', () => {
  const renew = () => POST(new Request(`https://parasail.test/api/quote?t=${TOKEN}&action=renew`, { method: 'POST', headers: { origin: 'https://parasail.test', 'x-forwarded-for': `10.3.0.${Math.floor(Math.random() * 200)}` }, body: '{}' }))
  let renewResult: string
  beforeEach(() => {
    renewResult = 'requested'
    current = quote({ state: 'expired', valid_until: '2026-11-20' })
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.endsWith('/rest/v1/rpc/request_quote_renewal')) {
        calls.push({ url, method: 'POST', body: JSON.parse(init.body ?? '{}') })
        return new Response(JSON.stringify(renewResult), { status: 200 })
      }
      if (url.endsWith('/rest/v1/rpc/claim_quote_renew_requests')) {
        calls.push({ url, method: 'POST', body: undefined })
        return new Response('[]', { status: 200 })
      }
      return base(url, init)
    })
    // 10 a. m. en Colombia: el aviso al asesor sale enseguida.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())
  const rpcs = () => calls.filter((c) => c.url.includes('/rpc/')).map((c) => c.url.split('/rpc/')[1])

  it('queda pedido en la cotización y el asesor recibe el aviso enseguida (de día)', async () => {
    const res = await renew()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'requested' })
    expect(calls.find((c) => c.url.endsWith('/rpc/request_quote_renewal'))?.body).toEqual({ p_id: QID })
    await vi.waitFor(() => expect(rpcs()).toContain('claim_quote_renew_requests'))
  })
  it('si ya lo pidió hoy, responde lo mismo sin repetir el aviso', async () => {
    renewResult = 'already_requested'
    expect(await (await renew()).json()).toEqual({ status: 'already_requested' })
    expect(rpcs()).not.toContain('claim_quote_renew_requests')
  })
  it('de noche queda pedido, pero el aviso espera a la mañana (la tarea de cada 5 minutos)', async () => {
    vi.setSystemTime(new Date('2026-12-10T04:00:00Z')) // 11 p. m. en Colombia
    expect(await (await renew()).json()).toEqual({ status: 'requested' })
    await new Promise((r) => setTimeout(r, 20))
    expect(rpcs()).not.toContain('claim_quote_renew_requests')
  })
  it('vigente (la renovaron mientras tanto) o cerrada: lo dice para que la página se recargue', async () => {
    renewResult = 'not_expired'
    expect(await (await renew()).json()).toEqual({ error: 'not_expired' })
    renewResult = 'quote_closed'
    expect((await renew()).status).toBe(409)
  })
  it('un enlace que no existe: 404', async () => {
    current = null
    expect((await renew()).status).toBe(404)
  })
  it('solo desde la propia web', async () => {
    const res = await POST(new Request(`https://parasail.test/api/quote?t=${TOKEN}&action=renew`, { method: 'POST', headers: { origin: 'https://otro-sitio.com' }, body: '{}' }))
    expect(res.status).toBe(403)
  })
  it('la página de la vencida sabe si ya lo pidió (en las últimas 24 h): entonces no muestra el botón otra vez', async () => {
    quoteRow = { ...quoteRow, renew_requested_at: '2026-12-09T13:00:00Z' }
    expect(await (await get(`t=${TOKEN}&track=0`)).json()).toMatchObject({ state: 'expired', renew_requested: true })
    quoteRow = { ...quoteRow, renew_requested_at: '2026-12-07T13:00:00Z' }
    expect(await (await get(`t=${TOKEN}&track=0`)).json()).not.toHaveProperty('renew_requested')
    // Vigente: ni se consulta.
    current = quote()
    calls = []
    await get(`t=${TOKEN}&track=0`)
    expect(calls.some((c) => c.url.includes('select=renew_requested_at'))).toBe(false)
  })
})
