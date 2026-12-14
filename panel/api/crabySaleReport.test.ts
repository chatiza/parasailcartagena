// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Copiloto te manda el reporte de cada venta: el mismo texto de «Copiar reporte para el grupo», armado con la sesión de cada quien, por
 * Telegram (recuadro que se copia con un toque) y por WhatsApp solo con la ventana abierta. Una sola vez por compra.
 */

const { sendSaleReport } = await import('./_lib/crabySaleReport.js')

const SB = 'https://x.supabase.co'
const TOKEN = '123456:TEST-bot-token'
const PHONE_ID = '1122334455'
const B1 = 'c0000000-0000-4000-8000-000000000001'
const B2 = 'c0000000-0000-4000-8000-000000000002'
const LAURA = { user_id: 'u2', email: 'laura@x.co', name: 'Laura Asesora', role: 'advisor' }
const JAIDER = { user_id: 'u1', email: 'jaider@x.co', name: 'Jaider Sánchez', role: 'admin' }
const PEOPLE: Record<string, { name: string; role: string }> = { u1: JAIDER, u2: LAURA }

let recipients: Record<string, unknown>[]
let claimed: Set<string>
let bookings: Record<string, Record<string, unknown>>
let visibleTo: Record<string, string[]>
let tg: Record<string, unknown>[]
let wa: Record<string, unknown>[]
let calls: { url: string; body?: Record<string, unknown>; auth?: string }[]
let tgFails: boolean

// Las columnas reales de bookings: como PostgREST, pedir una que no existe responde 400 (así se coló «created_by» y no salía ningún reporte).
const BOOKING_COLUMNS = new Set(['id', 'created_at', 'group_id', 'advisor_id', 'holder_document', 'holder_name', 'holder_phone', 'source', 'sale_channel', 'status', 'booking_status'])
const badColumn = (u: string): boolean => (/[?&]select=([^&]*)/.exec(u)?.[1] ?? '').split(',').some((c) => !BOOKING_COLUMNS.has(c))
let bookingsDown: boolean

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, date: '2026-11-28', slot_id: 'manual', experience_id: 'velero', adults: 2, children: 0, infants: 0, holder_name: 'Ana Ruiz', holder_phone: '+573001112233',
  lodging: 'Hotel Sol', hotel_name: null, payable_cop: 300000, advisor_name: 'Laura Asesora', sale_channel: 'whatsapp', notes: null, plan_name: 'Velero al atardecer', start_time: '16:30', ...extra,
})

beforeEach(() => {
  recipients = [{ ...LAURA, tg_chat: 9002, wa_id: '573001000002', wa_window: true }, { ...JAIDER, tg_chat: 9001, wa_id: '573001000001', wa_window: false }]
  claimed = new Set()
  bookings = {
    [B1]: { id: B1, group_id: null, advisor_id: 'u2', holder_document: '1234567', holder_name: 'Ana Ruiz' },
  }
  visibleTo = { u1: [B1, B2], u2: [B1, B2] }
  tg = []
  wa = []
  calls = []
  tgFails = false
  bookingsDown = false
  for (const [k, v] of Object.entries({
    SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', TELEGRAM_BOT_TOKEN: TOKEN,
    WHATSAPP_CRABY_TOKEN: 'wa-token', WHATSAPP_CRABY_PHONE_ID: PHONE_ID, WHATSAPP_CRABY_APP_SECRET: 'secret',
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = decodeURIComponent(String(url))
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    const auth = new Headers(init.headers).get('authorization') ?? undefined
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    calls.push({ url: u, body, auth })
    if (u.startsWith('https://api.telegram.org/')) {
      if (tgFails && body?.chat_id === 9001) return ok({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 403)
      tg.push(body!)
      return ok({ ok: true, result: { message_id: tg.length } })
    }
    if (u.startsWith('https://graph.facebook.com/')) {
      wa.push(body!)
      return ok({ messages: [{ id: `wamid.${wa.length}` }] })
    }
    if (u.endsWith('/auth/v1/admin/generate_link')) {
      const p = [LAURA, JAIDER].find((x) => x.email === body?.email)
      return ok({ hashed_token: `hash-${p!.user_id}` })
    }
    if (u.endsWith('/auth/v1/verify')) return ok({ access_token: `jwt-${String(body?.token_hash).replace('hash-', '')}` })
    if (u.includes('/auth/v1/logout')) return new Response(null, { status: 204 })
    if (u.endsWith('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    const me = auth?.startsWith('Bearer jwt-') ? auth.slice('Bearer jwt-'.length) : null
    const rpc = /\/rpc\/([a-z_]+)$/.exec(u)?.[1]
    if (rpc === 'app_me') return ok(me ? { id: me, role: PEOPLE[me]!.role, full_name: PEOPLE[me]!.name } : null)
    if (rpc === 'craby_sale_report_recipients') {
      expect(auth).toBe('Bearer service')
      return ok(recipients)
    }
    if (rpc === 'craby_sale_report_claim') {
      const k = String(body!.p_key)
      const fresh = !claimed.has(k)
      claimed.add(k)
      return ok(fresh)
    }
    if (u.includes('/rest/v1/bookings?') && (bookingsDown || badColumn(u))) return ok({ code: '42703', message: 'column does not exist' }, 400)
    if (u.includes('/rest/v1/bookings?id=eq.')) {
      expect(auth).toBe('Bearer service')
      const id = /id=eq\.([0-9a-f-]+)/.exec(u)![1]!
      return ok(bookings[id] ? [bookings[id]] : [])
    }
    if (u.includes('/rest/v1/bookings?group_id=eq.')) {
      const g = /group_id=eq\.([0-9a-f-]+)/.exec(u)![1]!
      return ok(Object.values(bookings).filter((b) => b.group_id === g))
    }
    if (u.includes('/rest/v1/ops_bookings?')) {
      // Cada quien ve lo suyo (el reporte se arma con SU sesión).
      const ids = /id=in\.\(([^)]*)\)/.exec(u)![1]!.split(',').filter((id) => visibleTo[me!]?.includes(id))
      return ok(ids.map((id) => row(id, id === B2 ? { experience_id: 'cabalgata', plan_name: 'Cabalgata', date: '2026-11-29', start_time: '08:00', payable_cop: 200000 } : {})))
    }
    if (u.includes('/rest/v1/ops_payments?')) return ok([{ kind: 'manual', status: 'approved', amount_cop: 100000, method: 'nequi' }])
    return ok({}, 404)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const tgTo = (chat: number) => tg.filter((m) => m.chat_id === chat).map((m) => String(m.text))

describe('el reporte de cada venta', () => {
  it('le llega por Telegram a quien vendió y al administrador: el reporte del panel en un recuadro para copiar', async () => {
    expect(await sendSaleReport(B1)).toEqual({ sent: 2 })
    const laura = tgTo(9002)
    expect(laura).toHaveLength(1)
    expect(laura[0]).toContain('🧾 <b>Venta nueva · Ana</b>')
    expect(laura[0]).toContain('<pre>🪂 *NUEVA RESERVA*')
    expect(laura[0]).toContain('👤 *Ana Ruiz*')
    expect(laura[0]).toContain('🪪 1.234.567')
    expect(laura[0]).toMatch(/\*Saldo: \$\s?200\.000\*/)
    expect(tg[0]!.parse_mode).toBe('HTML')
    expect(tgTo(9001)).toHaveLength(1)
    // Cada reporte con la sesión de esa persona (sus permisos), no con la llave del servidor.
    const reads = calls.filter((c) => c.url.includes('/rest/v1/ops_bookings?')).map((c) => c.auth)
    expect(reads.sort()).toEqual(['Bearer jwt-u1', 'Bearer jwt-u2'])
  })

  it('por WhatsApp solo a quien tiene la ventana de 24 horas abierta: el aviso y el reporte como mensaje aparte para reenviar', async () => {
    await sendSaleReport(B1)
    expect(wa.map((m) => m.to)).toEqual(['573001000002', '573001000002'])
    expect(String((wa[1]!.text as { body: string }).body)).toMatch(/^🪂 \*NUEVA RESERVA\*/)
  })

  it('una sola vez por venta, aunque lleguen varios avisos (por ejemplo, una reserva por cada actividad)', async () => {
    bookings[B1]!.group_id = B1
    bookings[B2] = { id: B2, group_id: B1, advisor_id: 'u2', holder_document: null, holder_name: 'Ana Ruiz' }
    await Promise.all([sendSaleReport(B1), sendSaleReport(B2)])
    expect(tgTo(9002)).toHaveLength(1)
    // Un solo reporte con las dos actividades.
    expect(tgTo(9002)[0]).toContain('1. Velero al atardecer')
    expect(tgTo(9002)[0]).toContain('2. Cabalgata')
    expect([...claimed]).toEqual([B1])
  })

  it('si a alguien no le llega (bloqueó el bot), queda en Integraciones y a los demás sí', async () => {
    tgFails = true
    expect(await sendSaleReport(B1)).toEqual({ sent: 1 })
    expect(tgTo(9002)).toHaveLength(1)
    const log = calls.find((c) => c.url.endsWith('/rest/v1/integration_log'))!
    expect(String(log.body!.message)).toContain('no pudo mandarle a Jaider Sánchez el reporte')
  })

  it('quien no ve esa venta con sus permisos no recibe nada', async () => {
    visibleTo.u1 = []
    await sendSaleReport(B1)
    expect(tgTo(9001)).toHaveLength(0)
    expect(tgTo(9002)).toHaveLength(1)
  })

  it('sin nadie a quién mandarle, no se aparta (la venta no queda «reportada»); sin Copiloto conectado, nada', async () => {
    recipients = []
    await sendSaleReport(B1)
    expect(claimed.size).toBe(0)
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '')
    vi.stubEnv('WHATSAPP_CRABY_TOKEN', '')
    calls = []
    expect(await sendSaleReport(B1)).toEqual({ sent: 0 })
    expect(calls).toHaveLength(0)
  })

  it('si la base no deja leer la venta, no se aparta y queda en Integraciones (no se pierde en silencio)', async () => {
    bookingsDown = true
    expect(await sendSaleReport(B1)).toEqual({ sent: 0 })
    expect(tg).toHaveLength(0)
    expect(claimed.size).toBe(0)
    const log = calls.find((c) => c.url.endsWith('/rest/v1/integration_log'))!
    expect(String(log.body!.message)).toContain('no pudo preparar el reporte')
    expect(log.body!.booking_id).toBe(B1)
  })

  it('una venta web (sin asesor): le llega a los administradores', async () => {
    bookings[B1]!.advisor_id = null
    await sendSaleReport(B1)
    const ask = calls.find((c) => c.url.endsWith('/rpc/craby_sale_report_recipients'))!
    expect(ask.body).toEqual({ p_seller: null })
    expect(tgTo(9001)).toHaveLength(1)
  })

  it('un id que no es de una reserva: nada', async () => {
    expect(await sendSaleReport('no-es-un-id')).toEqual({ sent: 0 })
    expect(tg).toHaveLength(0)
  })
})
