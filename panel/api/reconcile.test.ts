import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as expireHandler } from './expire-bookings.js'
import { getPaymentLink } from './_lib/bold.js'
import { reconcileBoldPayments } from './_lib/reconcile.js'
import type { BookingRow } from './_lib/store.js'

/**
 * Conciliación con Bold: si el aviso (webhook) de un pago aprobado no llega, el sistema le pregunta a Bold por el estado de NUESTROS links
 * pendientes y confirma solo si Bold dice PAGADO y todo cuadra. Los pagos de otros comercios de la misma cuenta ni se consultan.
 */

type Call = { url: string; method: string; headers: Record<string, string>; body?: Record<string, unknown> }
let calls: Call[]
let rows: Record<string, BookingRow>
let candidates: string[]
/** Respuesta de Bold por código de link: un objeto (200) o un número (código HTTP de error). */
let bold: Record<string, Record<string, unknown> | number | 'network'>

const mk = (over: Partial<BookingRow> = {}): BookingRow => {
  const id = randomUUID()
  return {
    id, created_at: '2026-11-06T22:32:00Z', status: 'pending_payment', experience_id: 'cabalgata', date: '2026-11-07', slot_id: 'afternoon', duration_id: 'h1',
    adults: 2, children: 0, total_cop: 260000, amount_due_cop: 52000, lang: 'es', holder_name: 'Alvaro Rodriguez', holder_email: 'a@x.co', holder_phone: '+573001234567',
    lodging: 'Hotel Sol', bold_link_id: `LNK_${id.slice(0, 8)}`, bold_payment_url: null, bold_payment_id: null, paid_at: null, ...over,
  } as BookingRow
}
/** Respuesta de Bold para un link pagado y consistente con la reserva. */
const paidFor = (b: BookingRow, over: Record<string, unknown> = {}) => ({
  api_version: 1, id: b.bold_link_id, total: b.amount_due_cop, status: 'PAID', reference: b.id, transaction_id: 'TX-1', is_sandbox: false, ...over,
})
const add = (b: BookingRow, link: Record<string, unknown> | number | 'network' = paidFor(b)) => {
  rows[b.id] = b
  candidates.push(b.id)
  if (b.bold_link_id) bold[b.bold_link_id] = link
  return b
}

const boldCalls = () => calls.filter((c) => c.url.startsWith('https://integrations.api.bold.co'))
const confirmPatches = () => calls.filter((c) => c.method === 'PATCH' && /rest\/v1\/bookings\?id=eq\./.test(c.url))
const messages = () => calls.filter((c) => c.url.startsWith('https://api.superchat.com') && c.url.endsWith('/messages'))
const templates = () => messages().map((c) => (c.body?.content as { template_id?: string })?.template_id).sort()
const logs = () => calls.filter((c) => c.url.endsWith('/rest/v1/integration_log')).map((c) => c.body)
const settle = () => new Promise((r) => setTimeout(r, 25))

beforeEach(() => {
  calls = []
  rows = {}
  candidates = []
  bold = {}
  for (const [k, v] of Object.entries({
    SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', BOLD_API_KEY: 'bold_key', CRON_SECRET: 'abc',
    SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'mc1', ADVISOR_WHATSAPP: '+573153249802',
    SUPERCHAT_TPL_PAID_CUSTOMER: 'tpl_pc', SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pa', SUPERCHAT_TPL_PENDING_CUSTOMER: 'tpl_xc', SUPERCHAT_TPL_PENDING_ADVISOR: 'tpl_xa',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
    if (url.startsWith('https://integrations.api.bold.co/online/link/v1/')) {
      const r = bold[url.split('/').pop()!]
      if (r === 'network') throw new TypeError('fetch failed')
      if (typeof r === 'number') return json({ errors: ['x'] }, r)
      return r ? json(r) : json({}, 404)
    }
    if (url.includes('/rest/v1/bookings?select=*&status=in.(')) return json(candidates.map((id) => rows[id]))
    const one = /\/rest\/v1\/bookings\?id=eq\.([0-9a-f-]{36})&status=in\.\(pending_payment,expired,payment_failed\)/.exec(url)
    if (one && method === 'PATCH') {
      const b = rows[one[1]!]
      if (!b || !['pending_payment', 'expired', 'payment_failed'].includes(b.status)) return json([]) // ya estaba pagada: la escritura condicional no hace nada
      rows[b.id] = { ...b, ...(JSON.parse(init.body!) as object) } as BookingRow
      return json([rows[b.id]])
    }
    if (url.includes('/rest/v1/bookings?status=eq.pending_payment&abandoned_notified_at=is.null') && method === 'PATCH') {
      // Reclamo de «abandonadas»: devuelve las que de verdad siguen sin pagar.
      return json(Object.values(rows).filter((b) => b.status === 'pending_payment'))
    }
    if (url.includes('/rest/v1/bookings?status=eq.pending_payment&created_at=lt') && method === 'PATCH') return json([])
    if (url.startsWith('https://api.superchat.com')) return json({ conversation_id: 'cv1', id: 'm1' })
    return json({})
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('consulta a Bold de un link de pago', () => {
  it('manda la llave en el encabezado y pregunta solo por ese link', async () => {
    bold['LNK_ABCD1234'] = { api_version: 1, id: 'LNK_ABCD1234', status: 'paid', total: 52000, reference: 'r1', transaction_id: 'TX9', is_sandbox: false }
    const r = await getPaymentLink('LNK_ABCD1234')
    expect(r).toEqual({ ok: true, link: { id: 'LNK_ABCD1234', status: 'PAID', total: 52000, reference: 'r1', transactionId: 'TX9', sandbox: false } })
    expect(boldCalls()).toHaveLength(1)
    expect(boldCalls()[0]).toMatchObject({ url: 'https://integrations.api.bold.co/online/link/v1/LNK_ABCD1234', method: 'GET', headers: { authorization: 'x-api-key bold_key' } })
  })
  it('acepta la respuesta envuelta en «payload» y no inventa valores que Bold no dio', async () => {
    bold['LNK_ABCD1234'] = { payload: { id: 'LNK_ABCD1234', status: 'ACTIVE', total: '52000' } }
    expect(await getPaymentLink('LNK_ABCD1234')).toEqual({ ok: true, link: { id: 'LNK_ABCD1234', status: 'ACTIVE', total: null, reference: null, transactionId: null, sandbox: null } })
  })
  it('rechaza códigos que no parezcan un link de Bold (no arma direcciones raras) y respeta la falta de llave', async () => {
    for (const bad of ['../admin', 'LNK_', 'lnk_abcd1234', 'LNK_ab/cd12', '']) expect(await getPaymentLink(bad)).toEqual({ ok: false, reason: 'invalid_link_id' })
    expect(boldCalls()).toHaveLength(0)
    vi.stubEnv('BOLD_API_KEY', '')
    expect(await getPaymentLink('LNK_ABCD1234')).toEqual({ ok: false, reason: 'not_configured' })
  })
  it('errores de Bold o de red: lo informa sin lanzar', async () => {
    bold['LNK_ABCD1234'] = 500
    expect(await getPaymentLink('LNK_ABCD1234')).toEqual({ ok: false, reason: 'http_500' })
    bold['LNK_ABCD1234'] = 'network'
    expect(await getPaymentLink('LNK_ABCD1234')).toEqual({ ok: false, reason: 'network' })
  })
})

describe('conciliación: confirma lo que Bold ya cobró', () => {
  it('Bold dice PAGADO y todo cuadra: reserva pagada, anotada, WhatsApp al cliente y al asesor, y solo se consultó SU link', async () => {
    const b = add(mk())
    const other = mk() // otra reserva nuestra, sin pagar en Bold
    add(other, { id: other.bold_link_id, status: 'ACTIVE', total: other.amount_due_cop, reference: other.id })
    const res = await reconcileBoldPayments()
    expect(res).toMatchObject({ checked: 2, confirmed: 1, refused: 0, failed: 0 })
    // Solo nuestros links: una consulta por reserva nuestra, jamás un listado de la cuenta (que incluye pagos de otros comercios).
    expect(boldCalls().map((c) => c.url).sort()).toEqual([`https://integrations.api.bold.co/online/link/v1/${b.bold_link_id}`, `https://integrations.api.bold.co/online/link/v1/${other.bold_link_id}`].sort())
    expect(boldCalls().every((c) => c.method === 'GET' && /\/online\/link\/v1\/LNK_[A-Za-z0-9]+$/.test(c.url))).toBe(true)
    expect(confirmPatches()).toHaveLength(1)
    expect(confirmPatches()[0]!.body).toMatchObject({ status: 'paid', bold_payment_id: 'TX-1' })
    expect(rows[b.id]!.status).toBe('paid')
    expect(rows[other.id]!.status).toBe('pending_payment')
    const note = calls.find((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/payments?booking_id='))!
    expect(note.body).toMatchObject({ verification_result: 'confirmado_consultando_bold' })
    expect(logs()).toContainEqual(expect.objectContaining({ source: 'bold', level: 'warning', booking_id: b.id }))
    expect(templates()).toEqual(['tpl_pa', 'tpl_pc'])
    expect(messages().map((m) => (m.body?.to as { identifier: string }[])[0]!.identifier).sort()).toEqual(['+573001234567', '+573153249802'])
  })

  it('la lista que revisa solo trae reservas nuestras (con link de Bold), recientes y con un tope', async () => {
    await reconcileBoldPayments(Date.parse('2026-11-06T23:00:00Z'))
    const list = decodeURIComponent(calls.find((c) => c.url.includes('/rest/v1/bookings?select=*&status=in.('))!.url)
    expect(list).toContain('status=in.(pending_payment,expired,payment_failed)')
    expect(list).toContain('bold_link_id=not.is.null')
    expect(list).toContain('created_at=lte.2026-11-06T22:58:00.000Z') // da 2 minutos al aviso normal de Bold
    expect(list).toContain('created_at=gt.2026-11-06T21:00:00.000Z') // y deja de mirar a las 2 horas
    expect(list).toContain('limit=30')
  })

  it('un link con código raro no se consulta', async () => {
    add(mk({ bold_link_id: '../../secret' }), { status: 'PAID' })
    const res = await reconcileBoldPayments()
    expect(boldCalls()).toHaveLength(0)
    expect(res).toMatchObject({ confirmed: 0, failed: 1 })
  })

  it.each(['ACTIVE', 'PROCESSING', 'REJECTED', 'CANCELLED', 'EXPIRED'])('si Bold dice %s no confirma ni envía nada', async (status) => {
    const b = mk()
    add(b, paidFor(b, { status }))
    const res = await reconcileBoldPayments()
    expect(res.confirmed).toBe(0)
    expect(confirmPatches()).toHaveLength(0)
    expect(messages()).toHaveLength(0)
  })

  it('también cubre el primer intento rechazado y la reserva ya vencida (el link se puede reintentar)', async () => {
    const failed = add(mk({ status: 'payment_failed' }))
    const expired = add(mk({ status: 'expired' }))
    const res = await reconcileBoldPayments()
    expect(res.confirmed).toBe(2)
    expect(rows[failed.id]!.status).toBe('paid')
    expect(rows[expired.id]!.status).toBe('paid')
  })

  it('sin llave de Bold no consulta nada', async () => {
    vi.stubEnv('BOLD_API_KEY', '')
    add(mk())
    expect(await reconcileBoldPayments()).toEqual({ checked: 0, confirmed: 0, refused: 0, failed: 0 })
    expect(calls).toHaveLength(0)
  })
})

describe('conciliación: no confirma si algo no cuadra', () => {
  it('monto distinto: no confirma, deja el pago por verificar y avisa en la bitácora', async () => {
    const b = mk()
    add(b, paidFor(b, { total: 10000 }))
    const res = await reconcileBoldPayments()
    expect(res).toMatchObject({ confirmed: 0, refused: 1 })
    expect(confirmPatches()).toHaveLength(0)
    expect(messages()).toHaveLength(0)
    const unverified = calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/payments'))!
    expect(unverified.body).toMatchObject({ booking_id: b.id, status: 'pending_verification', amount_cop: 10000, verification_result: 'monto_distinto' })
    expect(logs()).toContainEqual(expect.objectContaining({ source: 'bold', level: 'error', booking_id: b.id }))
  })

  it('la referencia es de otra reserva, el link no es el nuestro o no informó el monto: no confirma', async () => {
    const a = mk()
    const b = mk()
    const c = mk()
    add(a, paidFor(a, { reference: randomUUID() }))
    add(b, paidFor(b, { id: 'LNK_OTROLINK1' }))
    add(c, paidFor(c, { total: undefined }))
    const res = await reconcileBoldPayments()
    expect(res).toMatchObject({ confirmed: 0, refused: 3 })
    expect(confirmPatches()).toHaveLength(0)
  })

  it('un pago de PRUEBAS no confirma una reserva real en producción (sí en modo pruebas)', async () => {
    const b = mk()
    add(b, paidFor(b, { is_sandbox: true }))
    expect((await reconcileBoldPayments()).confirmed).toBe(0)
    vi.stubEnv('BOLD_MODE', 'test')
    rows[b.id] = { ...rows[b.id]!, status: 'pending_payment' }
    expect((await reconcileBoldPayments()).confirmed).toBe(1)
  })

  it('el mismo rechazo no llena la bitácora en cada ejecución', async () => {
    const b = mk()
    add(b, paidFor(b, { total: 1 }))
    await reconcileBoldPayments()
    await reconcileBoldPayments()
    expect(logs().filter((l) => l?.booking_id === b.id)).toHaveLength(1)
  })
})

describe('conciliación: robustez', () => {
  it('si Bold falla (5xx o sin red) no confirma, no se cae y sigue con las demás', async () => {
    const down = add(mk(), 503)
    const offline = add(mk(), 'network')
    const ok = add(mk())
    const res = await reconcileBoldPayments()
    expect(res).toMatchObject({ checked: 3, confirmed: 1, failed: 2 })
    expect(rows[down.id]!.status).toBe('pending_payment')
    expect(rows[offline.id]!.status).toBe('pending_payment')
    expect(rows[ok.id]!.status).toBe('paid')
  })

  it('si Bold rechaza la llave (401) lo deja en la bitácora una sola vez', async () => {
    add(mk(), 401)
    await reconcileBoldPayments()
    add(mk(), 401)
    await reconcileBoldPayments()
    expect(logs().filter((l) => String(l?.message).includes('revisa BOLD_API_KEY'))).toHaveLength(1)
  })

  it('no pisa al aviso de Bold: si la reserva ya está pagada justo antes, no hace nada más ni manda mensajes', async () => {
    const b = add(mk())
    // El aviso de Bold llega entre la lectura de la lista y la escritura: la reserva ya figura pagada.
    const listed = { ...b }
    rows[b.id] = { ...b, status: 'paid' } as BookingRow
    candidates = [b.id]
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      url.includes('/rest/v1/bookings?select=*&status=in.(') ? new Response(JSON.stringify([listed]), { status: 200 }) : base(url, init),
    )
    const res = await reconcileBoldPayments()
    expect(res.confirmed).toBe(0)
    expect(messages()).toHaveLength(0)
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/payments?booking_id='))).toBe(false)
  })
})

describe('tarea de cada 5 minutos', () => {
  const run = () => expireHandler(new Request('https://x/api/expire-bookings', { headers: { authorization: 'Bearer abc' } }))

  it('concilia ANTES de avisar «completa tu pago»: quien ya pagó recibe su confirmación y no el recordatorio', async () => {
    const paid = add(mk())
    const res = await run()
    expect(await res.json()).toMatchObject({ expired: 0, abandonedNotified: 0 })
    await settle()
    expect(rows[paid.id]!.status).toBe('paid')
    expect(templates()).toEqual(['tpl_pa', 'tpl_pc']) // confirmación al cliente y al asesor; ningún tpl_xc / tpl_xa (pago pendiente)
    const order = calls.map((c) => (c.method === 'PATCH' && /bookings\?id=eq\./.test(c.url) ? 'confirmar' : c.method === 'PATCH' && c.url.includes('abandoned_notified_at=is.null') ? 'avisar' : ''))
    expect(order.indexOf('confirmar')).toBeGreaterThan(-1)
    expect(order.indexOf('confirmar')).toBeLessThan(order.indexOf('avisar'))
  })

  it('si Bold dice que sigue sin pagar, el recordatorio de siempre se envía (no se rompió)', async () => {
    const b = mk()
    add(b, paidFor(b, { status: 'ACTIVE' }))
    const res = await run()
    expect(await res.json()).toMatchObject({ expired: 0, abandonedNotified: 1 })
    await settle()
    expect(templates()).toEqual(['tpl_xa', 'tpl_xc'])
  })

  it('si la conciliación se cae, la tarea sigue con lo demás', async () => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('/rest/v1/bookings?select=*&status=in.(')) throw new TypeError('db down')
      return base(url, init)
    })
    const b = add(mk())
    rows[b.id]!.status = 'pending_payment'
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ expired: 0, abandonedNotified: 1 })
  })
})
