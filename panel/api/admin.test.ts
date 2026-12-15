import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './admin.js'
import { csvCell, toCsv } from './_lib/admin/csv.js'
import { mapPgError } from './_lib/admin/supabase.js'

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let me: Record<string, unknown> | null
let rows: unknown
let pgError: { status: number; body: Record<string, unknown> } | null
let tokenValid: boolean

const USER_TOKEN = 'user.jwt.token'
const SERVICE = 'service-key-secret'
const ANON = 'anon-public-key'

const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const advisorMe = { id: 'u2', role: 'advisor', full_name: 'Asesora', provider_id: null, provider_name: null }
const receptionMe = { id: 'u3', role: 'reception', full_name: 'Recepción', provider_id: null, provider_name: null }

const req = (path: string, init: { method?: string; body?: unknown; cookie?: string | null; csrf?: boolean; origin?: string } = {}) => {
  const [route, qs] = path.split('?')
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', route!)
  for (const [k, v] of new URLSearchParams(qs ?? '')) url.searchParams.set(k, v)
  const headers: Record<string, string> = {}
  if (init.cookie !== null) headers.cookie = init.cookie ?? `mc_at=${USER_TOKEN}`
  if (init.csrf !== false && init.method === 'POST') headers['x-requested-with'] = 'parasail-admin'
  if (init.method === 'POST') headers.origin = init.origin ?? 'https://parasailcartagena.com'
  return new Request(url, { method: init.method ?? 'GET', headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined })
}

beforeEach(() => {
  calls = []
  me = adminMe
  rows = []
  pgError = null
  tokenValid = true
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: SERVICE, SUPABASE_ANON_KEY: ANON }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const call: Call = { url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (url.includes('/auth/v1/token?grant_type=password')) {
      return (call.body as { password: string }).password === 'buena-clave'
        ? new Response(JSON.stringify({ access_token: USER_TOKEN, refresh_token: 'rt', expires_in: 3600, user: { id: 'u1' } }), { status: 200 })
        : new Response('{}', { status: 400 })
    }
    if (url.includes('/auth/v1/token?grant_type=refresh_token')) return new Response(JSON.stringify({ access_token: USER_TOKEN, refresh_token: 'rt2', expires_in: 3600, user: { id: 'u1' } }), { status: 200 })
    if (call.headers.authorization === `Bearer expired` || (!tokenValid && call.headers.authorization !== `Bearer ${USER_TOKEN}`))
      return new Response(JSON.stringify({ message: 'JWT expired', code: 'PGRST301' }), { status: 401 })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (pgError) return new Response(JSON.stringify(pgError.body), { status: pgError.status })
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-range': '0-0/137' } })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const dataCalls = () => calls.filter((c) => c.url.includes('/rest/v1/') && !c.url.endsWith('/rpc/app_me'))

describe('autenticación', () => {
  it('sin cookie → 401 y no toca la base', async () => {
    const res = await GET(req('bookings', { cookie: null }))
    expect(res.status).toBe(401)
    expect(calls).toHaveLength(0)
  })
  it('una cuenta sin rol activo → 403', async () => {
    me = null
    const res = await GET(req('bookings'))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'no_role' })
  })
  it('login correcto: cookies HttpOnly + Secure + SameSite=Strict y el token NO va en el cuerpo', async () => {
    const res = await POST(req('auth/login', { method: 'POST', body: { email: 'a@x.co', password: 'buena-clave' }, cookie: null }))
    expect(res.status).toBe(200)
    const cookies = res.headers.getSetCookie()
    expect(cookies).toHaveLength(2)
    for (const c of cookies) expect(c).toMatch(/HttpOnly; Secure; SameSite=Strict/)
    expect(JSON.stringify(await res.json())).not.toContain(USER_TOKEN)
  })
  it('login con clave mala → 401 sin cookies; sin rol → 403 sin cookies', async () => {
    const bad = await POST(req('auth/login', { method: 'POST', body: { email: 'a@x.co', password: 'mala' }, cookie: null }))
    expect(bad.status).toBe(401)
    expect(bad.headers.getSetCookie()).toHaveLength(0)
    me = null
    const noRole = await POST(req('auth/login', { method: 'POST', body: { email: 'a@x.co', password: 'buena-clave' }, cookie: null }))
    expect(noRole.status).toBe(403)
    expect(noRole.headers.getSetCookie()).toHaveLength(0)
  })
  it('tras 8 intentos fallidos el login se frena (429) sin consultar más a Supabase Auth', async () => {
    const body = { email: 'brute@x.co', password: 'mala' }
    for (let i = 0; i < 8; i++) expect((await POST(req('auth/login', { method: 'POST', body, cookie: null }))).status).toBe(401)
    const before = calls.length
    const res = await POST(req('auth/login', { method: 'POST', body, cookie: null }))
    expect(res.status).toBe(429)
    expect(calls.length).toBe(before)
  })
  it('token vencido + refresh válido → renueva la sesión y continúa', async () => {
    const res = await GET(req('auth/me', { cookie: 'mc_at=expired; mc_rt=rt' }))
    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie().some((c) => c.startsWith('mc_at='))).toBe(true)
  })
  it('POST sin cabecera anti-CSRF o desde otro origen → 403', async () => {
    expect((await POST(req('rpc/set_attendance', { method: 'POST', body: {}, csrf: false }))).status).toBe(403)
    expect((await POST(req('rpc/set_attendance', { method: 'POST', body: {}, origin: 'https://evil.example' }))).status).toBe(403)
    // Sin Origin ni Sec-Fetch-Site (cliente que no es un navegador) también se rechaza.
    const noOrigin = new Request('https://parasailcartagena.com/api/admin?route=rpc/set_attendance', {
      method: 'POST',
      headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin' },
      body: '{}',
    })
    expect((await POST(noOrigin)).status).toBe(403)
    expect(dataCalls()).toHaveLength(0)
  })
})

describe('permisos por rol (primera capa; la base valida de nuevo)', () => {
  it('un asesor no consulta el dashboard financiero, pagos ni auditoría: 403 sin llegar a la base', async () => {
    me = advisorMe
    for (const r of ['dashboard', 'payments', 'audit', 'providers', 'users', 'bookings', 'closings/preview?period=2026-09', 'export?report=ventas_experiencia']) {
      expect((await GET(req(r))).status, r).toBe(403)
    }
    expect(dataCalls()).toHaveLength(0)
  })
  it('pagos: la reserva trae su proveedor por provider_id (bookings tiene otros enlaces a providers: cancel_provider_id, operator_id)', async () => {
    rows = []
    expect((await GET(req('payments?status=pending_verification'))).status).toBe(200)
    const url = decodeURIComponent(dataCalls().at(-1)!.url)
    expect(url).toContain('provider:providers!bookings_provider_id_fkey(name)')
  })
  it('un asesor no puede ejecutar funciones de administrador', async () => {
    me = advisorMe
    for (const fn of ['admin_update_booking', 'verify_payment', 'decide_change', 'approve_closing', 'register_refund']) {
      expect((await POST(req(`rpc/${fn}`, { method: 'POST', body: { p_id: '11111111-1111-1111-1111-111111111111' } }))).status, fn).toBe(403)
    }
    expect(dataCalls()).toHaveLength(0)
  })
  it('cambio de horario: report_change deja pasar el horario nuevo (web) o la hora nueva (venta manual) y rechaza argumentos que no existen', async () => {
    me = advisorMe
    rows = null
    const B = '11111111-1111-1111-1111-111111111111'
    const web = await POST(req('rpc/report_change', { method: 'POST', body: { p_booking: B, p_kind: 'client_reschedule', p_reason: 'Prefiere la tarde', p_new_slot: 'afternoon' } }))
    expect(web.status).toBe(200)
    expect(dataCalls().at(-1)!.body).toEqual({ p_booking: B, p_kind: 'client_reschedule', p_reason: 'Prefiere la tarde', p_new_slot: 'afternoon' })
    const manual = await POST(req('rpc/report_change', { method: 'POST', body: { p_booking: B, p_kind: 'client_reschedule', p_reason: 'Prefiere la tarde', p_new_date: '2026-12-01', p_new_start_time: '15:30' } }))
    expect(manual.status).toBe(200)
    expect(dataCalls().at(-1)!.body).toMatchObject({ p_new_date: '2026-12-01', p_new_start_time: '15:30' })
    const before = dataCalls().length
    const bad = await POST(req('rpc/report_change', { method: 'POST', body: { p_booking: B, p_kind: 'client_reschedule', p_reason: 'x quiero', p_new_hora: '15:30' } }))
    expect(bad.status).toBeGreaterThanOrEqual(400)
    expect(dataCalls()).toHaveLength(before)
  })
  it('un asesor sí puede marcar asistencia, y la consulta usa SU token con la llave pública (nunca la de servicio)', async () => {
    me = advisorMe
    rows = null
    const res = await POST(req('rpc/set_attendance', { method: 'POST', body: { p_id: '11111111-1111-1111-1111-111111111111', p_status: 'attended' } }))
    expect(res.status).toBe(200)
    const c = dataCalls()[0]!
    expect(c.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(c.headers.apikey).toBe(ANON)
    expect(JSON.stringify(calls)).not.toContain(SERVICE)
  })
  it('funciones desconocidas o argumentos no permitidos se rechazan', async () => {
    expect((await POST(req('rpc/drop_everything', { method: 'POST', body: {} }))).status).toBe(404)
    const extra = await POST(req('rpc/admin_cancel_booking', { method: 'POST', body: { p_id: '11111111-1111-1111-1111-111111111111', p_reason: 'xx', p_sql: '1' } }))
    expect(extra.status).toBe(400)
    const badType = await POST(req('rpc/register_refund', { method: 'POST', body: { p_booking: 'no-uuid', p_amount: 1, p_reason: 'xxxxx' } }))
    expect(badType.status).toBe(400)
    const floatAmount = await POST(req('rpc/register_refund', { method: 'POST', body: { p_booking: '11111111-1111-1111-1111-111111111111', p_amount: 10.5, p_reason: 'xxxxx' } }))
    expect(floatAmount.status).toBe(400)
    expect(dataCalls()).toHaveLength(0)
  })
  it('nombres heredados de Object (constructor, __proto__) no se resuelven como funciones ni listas', async () => {
    expect((await POST(req('rpc/constructor', { method: 'POST', body: {} }))).status).toBe(404)
    expect((await POST(req('rpc/__proto__', { method: 'POST', body: {} }))).status).toBe(404)
    expect((await GET(req('constructor'))).status).toBe(404)
    expect((await GET(req('toString'))).status).toBe(404)
    const arg = await POST(req('rpc/set_attendance', { method: 'POST', body: JSON.parse('{"p_id":"11111111-1111-1111-1111-111111111111","p_status":"attended","constructor":"x"}') }))
    expect(arg.status).toBe(400)
  })
  it('las reglas de negocio de la base llegan como códigos estables', async () => {
    pgError = { status: 400, body: { code: 'P0001', message: 'period_closed' } }
    const res = await POST(req('rpc/admin_cancel_booking', { method: 'POST', body: { p_id: '11111111-1111-1111-1111-111111111111', p_reason: 'motivo' } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'period_closed' })
  })
})

describe('proveedor por defecto de la experiencia', () => {
  it('el administrador puede elegir o quitar (null) el proveedor; un asesor no', async () => {
    rows = { assigned: 0 }
    const P = '11111111-1111-1111-1111-111111111111'
    expect((await POST(req('rpc/set_experience_provider', { method: 'POST', body: { p_experience: 'parasail', p_provider: P, p_apply_existing: true } }))).status).toBe(200)
    expect((await POST(req('rpc/set_experience_provider', { method: 'POST', body: { p_experience: 'parasail', p_provider: null } }))).status).toBe(200)
    expect((await POST(req('rpc/set_experience_provider', { method: 'POST', body: { p_experience: 'parasail', p_provider: 'no-uuid' } }))).status).toBe(400)
    me = advisorMe
    expect((await POST(req('rpc/set_experience_provider', { method: 'POST', body: { p_experience: 'parasail', p_provider: P } }))).status).toBe(403)
  })
})

describe('listados', () => {
  it('paginación real en el servidor (Range + count) y tope de 100 filas', async () => {
    rows = [{ id: 'a' }]
    const res = await GET(req('bookings?page=3&size=500'))
    const body = (await res.json()) as { total: number; page: number; size: number }
    expect(body).toMatchObject({ total: 137, page: 3, size: 100 })
    const c = dataCalls()[0]!
    expect(c.headers.range).toBe('200-299')
    expect(c.headers.prefer).toBe('count=exact')
  })
  it('la búsqueda se sanea (no se puede inyectar sintaxis de filtros) y el orden solo acepta columnas permitidas', async () => {
    await GET(req(`bookings?q=${encodeURIComponent('x),id.neq.0,(y')}&sort=${encodeURIComponent('holder_email;drop')}.asc`))
    const url = decodeURIComponent(dataCalls()[0]!.url)
    // Sin comas ni paréntesis el texto no puede abrir condiciones nuevas dentro de or=(...)
    expect(url).toContain('or=(holder_name.ilike.*xid.neq.0y*,holder_phone.ilike.*xid.neq.0y*,holder_email.ilike.*xid.neq.0y*)')
    expect(url).not.toContain(',id.neq.0')
    expect(url).toContain('order=date.desc')
  })
  it('los filtros de enumeración solo aceptan minúsculas/guion bajo', async () => {
    await GET(req(`bookings?bookingStatus=${encodeURIComponent('confirmed&select=*')}&experience=parasail&provider=none`))
    const url = decodeURIComponent(dataCalls()[0]!.url)
    expect(url).not.toContain('booking_status=eq.confirmed')
    expect(url).toContain('experience_id=eq.parasail')
    expect(url).toContain('provider_id=is.null')
  })
  it('reservas de una salida (Disponibilidad): solo el administrador, solo ese día y producto, solo las que ocupan cupo, con el operador', async () => {
    await GET(req('slot-bookings?date=2026-11-30&experience=parasail&size=100'))
    const url = decodeURIComponent(dataCalls().at(-1)!.url)
    expect(url).toContain('admin_bookings?')
    expect(url).toContain('date=eq.2026-11-30')
    expect(url).toContain('experience_id=eq.parasail')
    expect(url).toContain('booking_status=in.(confirmed,rescheduled,reschedule_requested,completed)')
    expect(url).toMatch(/select=[^&]*\bholder_phone\b[^&]*\bfulfillment,operator_name/)
    // Parasail no lleva hospedaje: la salida ya no pide el hotel del cliente.
    expect(url).not.toMatch(/select=[^&]*\b(lodging|hotel_name)\b/)
    expect(url).not.toMatch(/commission/)
    // Sin día o sin producto no es una lista general de reservas: no devuelve nada.
    await GET(req('slot-bookings?experience=parasail'))
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).toContain('id=is.null')
    me = advisorMe
    const before = dataCalls().length
    expect((await GET(req('slot-bookings?date=2026-11-30&experience=parasail'))).status).toBe(403)
    expect(dataCalls()).toHaveLength(before)
  })
  it('la vista operativa pide el valor, lo abonado y el saldo, pero nunca comisiones ni datos de pagos internos', async () => {
    me = advisorMe
    await GET(req('ops-bookings'))
    const url = decodeURIComponent(dataCalls()[0]!.url)
    expect(url).toContain('ops_bookings?')
    expect(url).toMatch(/payable_cop,paid_cop,balance_due_cop/)
    expect(url).not.toMatch(/commission|discount|total_cop/)
  })
})

describe('CSV', () => {
  it('neutraliza fórmulas de Excel en texto de clientes pero conserva números negativos', () => {
    expect(csvCell('=HYPERLINK("http://x","clic")')).toBe(`"'=HYPERLINK(""http://x"",""clic"")"`)
    expect(csvCell('+57 300')).toBe("'+57 300")
    expect(csvCell('@cmd')).toBe("'@cmd")
    expect(csvCell(-2000)).toBe('-2000')
    expect(csvCell('Ana, Pérez')).toBe('"Ana, Pérez"')
  })
  it('lleva BOM y CRLF, y el endpoint descarga como archivo', async () => {
    expect(toCsv([{ a: 1, b: 'x' }])).toBe('﻿a,b\r\n1,x\r\n')
    rows = [{ Fecha: '2026-10-01', 'Ventas (COP)': 1000 }]
    const res = await GET(req('export?report=ventas_experiencia&from=2026-10-01&to=2026-10-31'))
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toContain('ventas_experiencia_2026-10-01_2026-10-31.csv')
  })
})

describe('adultos y niños en las reservas', () => {
  it('la lista de reservas pide adultos y niños (para mostrar «2 adultos · 1 niño»)', async () => {
    rows = []
    await GET(req('bookings?from=2026-10-01&to=2026-10-31'))
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).toMatch(/select=[^&]*\badults,children,/)
  })

  it('el CSV de reservas trae las columnas Adultos y Niños junto a Pasajeros', async () => {
    rows = [{ id: 'r1', created_at: '2026-10-01T10:00:00Z', date: '2026-10-05', experience_id: 'cabalgata', slot_id: 'manual', pax: 3, adults: 2, children: 1, holder_name: 'Ana', holder_phone: '300', holder_email: '', payable_cop: 390000 }]
    const res = await GET(req('export?report=reservas&from=2026-10-01&to=2026-10-31'))
    expect(res.status).toBe(200)
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).toMatch(/select=[^&]*\bpax,adults,children,/)
    const [header, line] = (await res.text()).replace(/^\uFEFF/, '').split('\r\n')
    const cols = header!.split(',')
    expect(cols.slice(cols.indexOf('Pasajeros'), cols.indexOf('Pasajeros') + 3)).toEqual(['Pasajeros', 'Adultos', 'Niños'])
    expect(line!.split(',').slice(cols.indexOf('Pasajeros'), cols.indexOf('Pasajeros') + 3)).toEqual(['3', '2', '1'])
  })

  it('la venta manual acepta p_adults y p_children y los entrega tal cual a la base', async () => {
    const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: {
      p_channel: 'whatsapp', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_date: '2026-11-05', p_pax: 3, p_adults: 2, p_children: 1,
      p_total: 390000, p_discount: 0, p_deposit: 0 } }))
    expect(res.status).toBe(200)
    const sent = dataCalls().find((c) => c.url.endsWith('/rpc/create_manual_sale'))!
    expect(sent.body).toMatchObject({ p_pax: 3, p_adults: 2, p_children: 1 })
  })

  it('p_adults y p_children deben ser números enteros', async () => {
    for (const bad of [{ p_adults: '2' }, { p_children: 1.5 }, { p_children: null }]) {
      const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: {
        p_channel: 'whatsapp', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_date: '2026-11-05', p_pax: 3, p_total: 390000, p_discount: 0, p_deposit: 0, ...bad } }))
      expect(res.status, JSON.stringify(bad)).toBe(400)
    }
    expect(dataCalls().some((c) => c.url.endsWith('/rpc/create_manual_sale'))).toBe(false)
  })

  it('el administrador manda adults/children en el cambio de la reserva', async () => {
    const res = await POST(req('rpc/admin_update_booking', { method: 'POST', body: { p_id: '11111111-1111-1111-1111-111111111111', p_patch: { adults: 3, children: 1, total_cop: 520000 }, p_reason: 'Suman gente' } }))
    expect(res.status).toBe(200)
    expect(dataCalls().find((c) => c.url.endsWith('/rpc/admin_update_booking'))!.body).toMatchObject({ p_patch: { adults: 3, children: 1, total_cop: 520000 } })
  })
})

describe('documento del cliente (opcional)', () => {
  const sale = { p_channel: 'whatsapp', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_date: '2026-11-05', p_pax: 1, p_total: 130000, p_discount: 0, p_deposit: 0 }

  it('la venta manual acepta p_document (texto) y lo entrega a la base', async () => {
    const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: { ...sale, p_document: '1234567890' } }))
    expect(res.status).toBe(200)
    expect(dataCalls().find((c) => c.url.endsWith('/rpc/create_manual_sale'))!.body).toMatchObject({ p_document: '1234567890' })
  })

  it('sin p_document la llamada es la de siempre', async () => {
    const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: sale }))
    expect(res.status).toBe(200)
    expect(dataCalls().find((c) => c.url.endsWith('/rpc/create_manual_sale'))!.body).not.toHaveProperty('p_document')
  })

  it('p_document tiene que ser texto: un número o un objeto se rechazan sin tocar la base', async () => {
    for (const bad of [1234567890, { n: 1 }, ['1']]) {
      const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: { ...sale, p_document: bad } }))
      expect(res.status, JSON.stringify(bad)).toBe(400)
    }
    expect(dataCalls().some((c) => c.url.endsWith('/rpc/create_manual_sale'))).toBe(false)
  })

  it('el administrador cambia el documento con admin_update_booking; un asesor no', async () => {
    const body = { p_id: '11111111-1111-1111-1111-111111111111', p_patch: { holder_document: '98765432' }, p_reason: 'Cédula del cliente' }
    expect((await POST(req('rpc/admin_update_booking', { method: 'POST', body }))).status).toBe(200)
    expect(dataCalls().find((c) => c.url.endsWith('/rpc/admin_update_booking'))!.body).toMatchObject({ p_patch: { holder_document: '98765432' } })
    calls = []
    me = advisorMe
    expect((await POST(req('rpc/admin_update_booking', { method: 'POST', body }))).status).toBe(403)
    expect(dataCalls().some((c) => c.url.endsWith('/rpc/admin_update_booking'))).toBe(false)
  })

  it('es un dato personal: no sale en la lista de reservas ni en el CSV', async () => {
    rows = [{ id: 'r1', created_at: '2026-10-01T10:00:00Z', date: '2026-10-05', pax: 1, adults: 1, children: 0, holder_name: 'Ana', holder_document: '1234567890' }]
    await GET(req('bookings?from=2026-10-01&to=2026-10-31'))
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).not.toContain('holder_document')
    const res = await GET(req('export?report=reservas&from=2026-10-01&to=2026-10-31'))
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).not.toContain('holder_document')
    expect(await res.text()).not.toContain('1234567890')
  })
})

describe('infantes (0 a 4 años) en las reservas', () => {
  const sale = { p_channel: 'whatsapp', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_date: '2026-11-05', p_pax: 2, p_total: 260000, p_discount: 0, p_deposit: 0 }

  it('la venta manual acepta p_infants (entero) y lo entrega a la base', async () => {
    const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: { ...sale, p_adults: 2, p_children: 0, p_infants: 2 } }))
    expect(res.status).toBe(200)
    expect(dataCalls().find((c) => c.url.endsWith('/rpc/create_manual_sale'))!.body).toMatchObject({ p_pax: 2, p_infants: 2 })
  })

  it('sin p_infants la llamada es la de siempre', async () => {
    const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: sale }))
    expect(res.status).toBe(200)
    expect(dataCalls().find((c) => c.url.endsWith('/rpc/create_manual_sale'))!.body).not.toHaveProperty('p_infants')
  })

  it('p_infants tiene que ser un número entero: texto, decimal o nulo se rechazan sin tocar la base', async () => {
    for (const bad of ['2', 1.5, null]) {
      const res = await POST(req('rpc/create_manual_sale', { method: 'POST', body: { ...sale, p_infants: bad } }))
      expect(res.status, JSON.stringify(bad)).toBe(400)
    }
    expect(dataCalls().some((c) => c.url.endsWith('/rpc/create_manual_sale'))).toBe(false)
  })

  it('el administrador cambia los infantes con admin_update_booking; un asesor no', async () => {
    const body = { p_id: '11111111-1111-1111-1111-111111111111', p_patch: { infants: 2 }, p_reason: 'Llegan con dos bebés' }
    expect((await POST(req('rpc/admin_update_booking', { method: 'POST', body }))).status).toBe(200)
    expect(dataCalls().find((c) => c.url.endsWith('/rpc/admin_update_booking'))!.body).toMatchObject({ p_patch: { infants: 2 } })
    calls = []
    me = advisorMe
    expect((await POST(req('rpc/admin_update_booking', { method: 'POST', body }))).status).toBe(403)
    expect(dataCalls().some((c) => c.url.endsWith('/rpc/admin_update_booking'))).toBe(false)
  })

  it('las listas de reservas y de operación piden los infantes, y el CSV trae la columna «Infantes» junto a Adultos y Niños', async () => {
    rows = [{ id: 'r1', created_at: '2026-10-01T10:00:00Z', date: '2026-10-05', pax: 3, adults: 2, children: 1, infants: 2, holder_name: 'Ana', holder_phone: '300', holder_email: '', payable_cop: 390000 }]
    await GET(req('bookings?from=2026-10-01&to=2026-10-31'))
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).toMatch(/select=[^&]*\badults,children,infants,/)
    await GET(req('ops-bookings?upcoming=1'))
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).toMatch(/select=[^&]*\badults,children,infants,/)
    const res = await GET(req('export?report=reservas&from=2026-10-01&to=2026-10-31'))
    expect(decodeURIComponent(dataCalls().at(-1)!.url)).toMatch(/select=[^&]*\bpax,adults,children,infants,/)
    const [header, line] = (await res.text()).replace(/^\uFEFF/, '').split('\r\n')
    const i = header!.split(',').indexOf('Pasajeros')
    expect(header!.split(',').slice(i, i + 4)).toEqual(['Pasajeros', 'Adultos', 'Niños', 'Infantes'])
    expect(line!.split(',').slice(i, i + 4)).toEqual(['3', '2', '1', '2'])
  })
})

describe('errores de base de datos', () => {
  it('mapPgError no filtra mensajes internos', () => {
    expect(mapPgError(500, { code: 'XX000', message: 'relation "x" does not exist at /var/lib' }).code).toBe('storage_error')
    expect(mapPgError(403, { code: '42501', message: 'permission denied for table x' }).status).toBe(403)
    expect(mapPgError(400, { code: 'P0001', message: 'field_not_allowed: total' }).code).toBe('field_not_allowed')
    expect(mapPgError(409, { code: '23505', message: 'duplicate key value' }).code).toBe('duplicate')
  })
})

describe('cuentas del equipo (Recepción ya no existe)', () => {
  const ID = '11111111-1111-1111-1111-111111111111'

  it('una cuenta que aún tenga el rol de Recepción NO entra a nada financiero ni de administración', async () => {
    me = receptionMe
    for (const r of ['bookings', 'payments', 'audit', 'providers', 'users', 'dashboard', 'ops-bookings', 'ops-payments', 'settlements', 'export?report=reservas', 'export?report=ventas_experiencia', 'export?report=ops_bookings', 'integrations']) {
      const status = (await GET(req(r))).status
      expect(status, r).toBe(403)
    }
    for (const fn of ['set_attendance', 'create_manual_sale', 'verify_payment', 'admin_update_booking', 'report_change']) {
      expect((await POST(req(`rpc/${fn}`, { method: 'POST', body: { p_id: ID } }))).status, fn).toBe(403)
    }
    expect(dataCalls()).toHaveLength(0)
  })
  it('el administrador crea cuentas del equipo; el rol de Recepción (quitado) y un rol inventado se rechazan', async () => {
    me = adminMe
    rows = { id: 'nuevo-usuario' }
    const ok = await POST(req('users', { method: 'POST', body: { email: 'disponibilidad@parasail.co', password: 'una-clave-larga-1', full_name: 'Marcela Cupos', role: 'availability' } }))
    expect(ok.status).toBe(200)
    const rpc = dataCalls().find((c) => c.url.endsWith('/rpc/admin_create_staff'))!
    expect(rpc.body).toMatchObject({ p_role: 'availability', p_full_name: 'Marcela Cupos', p_provider: null })
    const before = dataCalls().length
    for (const role of ['reception', 'superuser']) {
      const bad = await POST(req('users', { method: 'POST', body: { email: 'x@parasail.co', password: 'una-clave-larga-1', full_name: 'X Y', role } }))
      expect(bad.status, role).toBe(400)
    }
    expect(dataCalls()).toHaveLength(before)
  })
})

describe('Anuncios · indicadores y meta del mes', () => {
  const rpcCalls = (fn: string) => dataCalls().filter((c) => c.url.endsWith(`/rest/v1/rpc/${fn}`))

  it('el administrador lee los indicadores con SU token y la llave pública; nunca la de servicio', async () => {
    me = adminMe
    rows = []
    expect((await GET(req('kpis'))).status).toBe(200)
    const [kpi] = dataCalls()
    expect(kpi!.url).toMatch(/\/rpc\/team_kpis$/)
    expect(kpi!.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(kpi!.headers.apikey).toBe(ANON)
    expect(JSON.stringify(calls)).not.toContain(SERVICE)
  })

  it('es solo del administrador: asesor, recepción y proveedor reciben 403 sin llegar a la base', async () => {
    for (const who of [advisorMe, receptionMe, { ...advisorMe, role: 'provider' }]) {
      me = who
      for (const r of ['kpis', 'kpis?month=2026-11', 'meta-ads']) expect((await GET(req(r))).status, `${who.role} ${r}`).toBe(403)
    }
    expect(dataCalls()).toHaveLength(0)
  })

  it('los anuncios internos del equipo se quitaron: ya no hay ruta ni funciones para publicarlos', async () => {
    me = adminMe
    expect((await GET(req('announcements'))).status).toBe(404)
    for (const fn of ['admin_save_announcement', 'admin_archive_announcement']) {
      expect((await POST(req(`rpc/${fn}`, { method: 'POST', body: { p_id: null } }))).status, fn).toBe(404)
    }
    expect(dataCalls()).toHaveLength(0)
  })

  it('el mes se valida (AAAA-MM) y se manda como primer día; sin mes, la base usa el mes en curso', async () => {
    me = adminMe
    await GET(req('kpis'))
    await GET(req('kpis?month=2026-11'))
    expect(rpcCalls('team_kpis').map((c) => c.body)).toEqual([{ p_month: null }, { p_month: '2026-11-01' }])
    const before = dataCalls().length
    for (const bad of ['2026-13', '2026-00', '2026-1', '2026-11-01', "2026-11';drop", 'noviembre']) expect((await GET(req(`kpis?month=${encodeURIComponent(bad)}`))).status, bad).toBe(400)
    expect(dataCalls()).toHaveLength(before)
  })

  it('fijar la meta es del administrador: un asesor (o recepción) recibe 403 sin llegar a la base', async () => {
    for (const who of [advisorMe, receptionMe]) {
      me = who
      expect((await POST(req('rpc/admin_save_goal', { method: 'POST', body: { p_month: '2026-11-01', p_sales: 1000, p_bookings: null } }))).status, who.role).toBe(403)
    }
    expect(dataCalls()).toHaveLength(0)
  })

  it('el administrador fija y quita la meta con los argumentos exactos', async () => {
    me = adminMe
    rows = null
    for (const body of [{ p_month: '2026-11-01', p_sales: 80_000_000, p_bookings: 200 }, { p_month: '2026-11-01', p_sales: null, p_bookings: null }]) {
      expect((await POST(req('rpc/admin_save_goal', { method: 'POST', body }))).status).toBe(200)
      expect(rpcCalls('admin_save_goal').at(-1)!.body).toEqual(body)
    }
  })

  it('los argumentos mal formados de la meta se rechazan sin tocar la base', async () => {
    me = adminMe
    const bad: Record<string, unknown>[] = [
      { p_month: '2026-11-01', p_sales: 10.5, p_bookings: null }, // pesos enteros
      { p_month: '2026-11-01', p_sales: '80000000', p_bookings: null },
      { p_month: '2026-11-01', p_sales: 3_000_000_000, p_bookings: null },
      { p_month: 'noviembre', p_sales: 1, p_bookings: null },
      { p_month: '2026-11-01', p_sales: 1 }, // falta p_bookings
      { p_month: '2026-11-01', p_sales: 1, p_bookings: null, p_sql: '1' }, // argumento que no existe
    ]
    for (const body of bad) expect((await POST(req('rpc/admin_save_goal', { method: 'POST', body }))).status, JSON.stringify(body)).toBe(400)
    expect(dataCalls()).toHaveLength(0)
  })

  it('las reglas de la base llegan como códigos estables', async () => {
    me = adminMe
    pgError = { status: 400, body: { code: 'P0001', message: 'invalid_amount' } }
    const res = await POST(req('rpc/admin_save_goal', { method: 'POST', body: { p_month: '2026-11-01', p_sales: -5, p_bookings: null } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_amount' })
    pgError = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.team_kpis' } }
    const missing = await GET(req('kpis'))
    expect(missing.status).toBeGreaterThanOrEqual(400)
  })
})

describe('cotizaciones: la red del asesor no cuenta como visita del cliente', () => {
  const post = (route: string, body: unknown, ip = '181.49.12.7') =>
    POST(new Request(`https://parasailcartagena.com/api/admin?route=${route}`, {
      method: 'POST',
      headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'x-real-ip': ip },
      body: JSON.stringify(body),
    }))
  const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
  const team = () => calls.filter((c) => c.url.endsWith('/rest/v1/quote_team_ips'))
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it('al crear o editar la cotización (save_quote) se anota la huella de la red, nunca la IP', async () => {
    me = advisorMe
    rows = QID
    expect((await post('rpc/save_quote', { p_id: null, p_data: { first_name: 'Ana' } })).status).toBe(200)
    await settle()
    expect(team()).toHaveLength(1)
    expect(team()[0]!.method).toBe('POST')
    expect(team()[0]!.body).toEqual({ quote_id: QID, ip_hash: expect.stringMatching(/^[0-9a-f]{32}$/) })
    expect(JSON.stringify(team()[0]!.body)).not.toContain('181.49')
  })

  it('al enviarla desde el panel también; otras funciones no anotan nada', async () => {
    me = advisorMe
    rows = []
    await post(`quotes/${QID}/send-pdf`, {})
    await settle()
    expect(team().map((c) => (c.body as { quote_id: string }).quote_id)).toEqual([QID])
    calls = []
    await post('rpc/set_attendance', { p_booking_id: QID, p_attended: true })
    await settle()
    expect(team()).toHaveLength(0)
  })
})
