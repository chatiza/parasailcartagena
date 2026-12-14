import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as availability } from './availability.js'
import { POST as checkout } from './checkout.js'
import { GET as adminGet, POST as adminPost } from './admin.js'
import { alertNumbers, productOfText } from './_lib/recipients.js'
import { notifyPaid, notifyPending } from './_lib/whatsapp-notify.js'
import { inventoryRule } from './_lib/store.js'
import type { BookingRow } from './_lib/store.js'

// La web aún no tiene tarifas ni horarios del parasail (datos pendientes): se prueba la lógica del servidor con un catálogo de prueba.
vi.mock('../src/config/experiences.js', () => {
  const experiences = [
    {
      id: 'parasail', photo: '/photos/parasail.jpg', artPosition: 'center', photoPosition: 'center 40%',
      durations: [{ id: 'vuelo', minutes: 60, rates: { adult: 130000, child: 130000, group: null } }],
      slots: [
        { id: 'morning_0530', startTime: '05:30', closesHoursBefore: 9.5 },
        { id: 'afternoon_1730', startTime: '17:30', closesHoursBefore: 3 },
      ],
      maxPassengers: null, childMaxAge: null, extras: [],
    },
  ]
  return { experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = { url: string; method: string; headers: Record<string, string>; body?: any }
let calls: Call[]
/** Cupos que devuelve la base (public_availability). null = la base falla. */
let seats: Record<string, Record<string, number>> | null
/** Si la base rechaza el alta de una reserva (la N-ésima, desde 1) con una regla del inventario. */
let rejectInsert: { at: number; code: string } | null
let bookings: BookingRow[]
let me: Record<string, unknown>
/** Lista de «Avisos WhatsApp» (administrada en el panel) y la matriz persona × producto (solo las filas apagadas). */
let recipients: { id: string; phone: string }[]
let disabled: { recipient_id: string; experience_id: string }[]
let matrixTable: 'ok' | 'missing'

const ADMIN = { id: 'a1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }
const AVAIL = { id: 'v1', role: 'availability', full_name: 'Oscar', provider_id: null, provider_name: null }
const DRIVER = { id: 'd1', role: 'driver', full_name: 'Juan', provider_id: null, provider_name: null }
const ADVISOR = { id: 'a2', role: 'advisor', full_name: 'Asesor', provider_id: null, provider_name: null }

const tarde = { experienceId: 'parasail', date: '2099-01-15', slotId: 'afternoon_1730', durationId: 'vuelo', adults: 2, children: 1 }
const manana = { experienceId: 'parasail', date: '2099-01-16', slotId: 'morning_0530', durationId: 'vuelo', adults: 1, children: 0 }
const holder = { fullName: 'Ana Pérez', email: 'ana@correo.com', phoneCountry: 'CO', phone: '3001234567', lodging: 'Hotel Sol' }
const checkoutRequest = (body: unknown) =>
  new Request('https://parasailcartagena.com/api/checkout', { method: 'POST', headers: { origin: 'https://parasailcartagena.com', 'x-real-ip': '203.0.113.10' }, body: JSON.stringify(body) })
const headers = { cookie: 'mc_at=tok', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com' }
const post = (route: string, body: unknown = {}) => adminPost(new Request(`https://parasailcartagena.com/api/admin?route=${route}`, { method: 'POST', headers, body: JSON.stringify(body) }))
const get = (route: string) => adminGet(new Request(`https://parasailcartagena.com/api/admin?route=${route.replace('?', '&')}`, { headers }))
const superchat = () => calls.filter((c) => c.url === 'https://api.superchat.com/v1.0/messages')

const booking = (over: Partial<BookingRow> = {}): BookingRow => ({
  id: randomUUID(), created_at: '2026-11-09T10:00:00Z', status: 'paid', experience_id: 'parasail', date: '2099-01-15', slot_id: 'afternoon_1730', duration_id: 'vuelo',
  adults: 2, children: 0, total_cop: 260000, amount_due_cop: 52000, lang: 'es', holder_name: 'Ana Pérez', holder_email: 'a@x.co', holder_phone: '+57 3001234567',
  lodging: 'Hotel Sol', bold_link_id: 'LNK_1', bold_payment_url: null, bold_payment_id: null, paid_at: null, ...over,
})

beforeEach(() => {
  calls = []
  seats = {}
  rejectInsert = null
  bookings = []
  me = ADMIN
  recipients = []
  disabled = []
  matrixTable = 'ok'
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'anon',
    BOLD_API_KEY: 'bold', BOLD_SECRET_KEY: 'secreto', WEB_CHECKOUT: 'on', RATE_LIMIT_SALT: 'sal', ADVISOR_WHATSAPP: '+573101112233',
    SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_1', SUPERCHAT_TPL_PAID_ADVISOR: 'tn_paid_adv', SUPERCHAT_TPL_PENDING_ADVISOR: 'tn_pend_adv',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const call: Call = { url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (url.endsWith('/rest/v1/rpc/public_availability')) return seats === null ? new Response('{"message":"boom"}', { status: 500 }) : new Response(JSON.stringify(seats), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (url.includes('/rest/v1/bookings') && call.method === 'POST') {
      if (rejectInsert && bookings.length + 1 === rejectInsert.at)
        return new Response(JSON.stringify({ code: 'P0001', message: rejectInsert.code, hint: 'Quedan 0 cupos.' }), { status: 400 })
      const row = { id: randomUUID(), created_at: new Date().toISOString(), paid_at: null, bold_link_id: null, ...call.body } as BookingRow
      bookings.push(row)
      return new Response(JSON.stringify([row]), { status: 201 })
    }
    if (url.includes('/rest/v1/bookings') && call.method === 'PATCH') {
      const id = /id=eq\.([0-9a-f-]+)/.exec(url)?.[1]
      const hit = bookings.filter((b) => b.id === id)
      for (const b of hit) Object.assign(b, call.body)
      return new Response(JSON.stringify(hit), { status: 200 })
    }
    if (url.includes('/rest/v1/bookings')) return new Response('[]', { status: 200 })
    if (url.includes('/rest/v1/whatsapp_report_settings')) return new Response(JSON.stringify([{ managed: true }]), { status: 200 })
    if (url.includes('/rest/v1/whatsapp_recipients')) return new Response(JSON.stringify(recipients), { status: 200 })
    if (url.includes('/rest/v1/whatsapp_recipient_products')) {
      if (matrixTable === 'missing') return new Response(JSON.stringify({ code: 'PGRST205' }), { status: 404 })
      const list = decodeURIComponent(url).match(/experience_id=in\.\(([^)]*)\)/)?.[1]?.split(',') ?? []
      return new Response(JSON.stringify(disabled.filter((d) => list.includes(d.experience_id))), { status: 200 })
    }
    if (url.includes('/auth/v1/admin/users') && call.method === 'POST') return new Response(JSON.stringify({ id: randomUUID() }), { status: 200 })
    if (url.includes('integrations.api.bold.co')) return new Response(JSON.stringify({ payload: { payment_link: 'LNK_X', url: 'https://checkout.bold.co/LNK_X' }, errors: [] }), { status: 200 })
    if (url === 'https://api.superchat.com/v1.0/messages') return new Response(JSON.stringify({ id: 'ms_1' }), { status: 200 })
    return new Response('[]', { status: 200, headers: { 'content-range': '0-0/1' } })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('GET /api/availability (la web)', () => {
  it('devuelve solo los cupos libres por fecha y horario que calcula la base', async () => {
    seats = { '2099-01-15': { '17:30': 5, '05:30': 0 } }
    const res = await availability(new Request('https://parasailcartagena.com/api/availability?experience=parasail&from=2099-01-10&to=2099-01-20'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ experience: 'parasail', from: '2099-01-10', to: '2099-01-20', slots: { '2099-01-15': { '17:30': 5, '05:30': 0 } }, known: true })
    const rpc = calls.find((c) => c.url.endsWith('/rpc/public_availability'))!
    expect(rpc.body).toEqual({ p_experience: 'parasail', p_from: '2099-01-10', p_to: '2099-01-20' })
    // Con la llave de servicio (la función no es invocable por usuarios) y sin caché: cada venta se ve en la siguiente consulta.
    expect(rpc.headers.authorization).toBe('Bearer k')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
  it('no consulta el pasado y acota el rango a 200 días', async () => {
    await availability(new Request('https://parasailcartagena.com/api/availability?experience=parasail&from=2020-01-01&to=2099-12-31'))
    const body = calls.find((c) => c.url.endsWith('/rpc/public_availability'))!.body
    expect(body.p_from > '2020-01-01').toBe(true)
    expect(Date.parse(body.p_to) - Date.parse(body.p_from)).toBe(200 * 86_400_000)
  })
  it('rechaza una experiencia o fecha inválida', async () => {
    expect((await availability(new Request('https://parasailcartagena.com/api/availability?experience=hotel'))).status).toBe(400)
    expect((await availability(new Request('https://parasailcartagena.com/api/availability?experience=parasail&from=mañana'))).status).toBe(400)
  })
  it('si la base no responde, la web no se bloquea (sin límites conocidos): la base igual protege al guardar', async () => {
    seats = null
    const res = await availability(new Request('https://parasailcartagena.com/api/availability?experience=parasail'))
    expect(await res.json()).toMatchObject({ slots: {}, known: false })
  })
})

describe('checkout con cupos', () => {
  it('si el horario no alcanza, responde sold_out ANTES de crear la reserva o el cobro', async () => {
    seats = { '2099-01-15': { '17:30': 2 } }
    const res = await checkout(checkoutRequest({ ...tarde, holder, consent: true }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'sold_out' })
    expect(bookings).toHaveLength(0)
    expect(calls.some((c) => c.url.includes('bold.co'))).toBe(false)
  })
  it('con cupo suficiente reserva normal (los infantes no cuentan)', async () => {
    seats = { '2099-01-15': { '17:30': 3 } }
    const res = await checkout(checkoutRequest({ ...tarde, infants: 2, holder, consent: true }))
    expect(res.status).toBe(200)
    expect(bookings).toHaveLength(1)
  })
  it('un horario sin capacidad configurada no tiene límite (como hasta hoy)', async () => {
    seats = {}
    expect((await checkout(checkoutRequest({ ...tarde, holder, consent: true }))).status).toBe(200)
  })
  it('si otro canal vendió el último cupo justo antes, la base rechaza y se liberan las actividades ya creadas de la compra', async () => {
    rejectInsert = { at: 2, code: 'sold_out' }
    const res = await checkout(checkoutRequest({ items: [manana, tarde], holder, consent: true }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'sold_out' })
    expect(bookings).toHaveLength(1)
    expect(bookings[0]!.status).toBe('expired') // no retiene el cupo de una compra que no se cobra
    expect(calls.some((c) => c.url.includes('bold.co'))).toBe(false)
  })
  it('las reglas del inventario se reconocen en la respuesta de la base', () => {
    expect(inventoryRule('{"message":"sold_out","hint":"Quedan 2 cupos."}')).toBe('sold_out')
    expect(inventoryRule('{"message":"turn_required"}')).toBe('turn_required')
    expect(inventoryRule('{"message":"duplicate key"}')).toBeNull()
    expect(inventoryRule('no es json')).toBeNull()
  })
})

describe('avisos de WhatsApp por persona y producto (P10)', () => {
  const OSCAR = '11111111-1111-1111-1111-111111111111'
  const GUIA = '22222222-2222-2222-2222-222222222222'
  const ASESOR = '33333333-3333-3333-3333-333333333333'
  beforeEach(() => {
    recipients = [{ id: OSCAR, phone: '+573000000001' }, { id: GUIA, phone: '+573000000002' }, { id: ASESOR, phone: '+573000000003' }]
    // Oscar: parasail ON, otros productos OFF · Guía de otro plan: solo «otro» (parasail OFF) · Asesor 1: todo ON (sin filas).
    disabled = [{ recipient_id: OSCAR, experience_id: 'otro' }, { recipient_id: GUIA, experience_id: 'parasail' }]
  })
  it('cada venta llega solo a quien tiene encendido ese producto', async () => {
    expect(await alertNumbers('paidAdvisor', ['parasail'])).toEqual(['+573000000001', '+573000000003'])
    // Un plan fuera de la matriz (p. ej. un tour vendido como «Otro producto o plan…») cae en la columna «otro».
    expect(await alertNumbers('paidAdvisor', ['tour-islas'])).toEqual(['+573000000002', '+573000000003'])
    expect(await alertNumbers('pendingAdvisor', ['parasail'])).toEqual(['+573000000001', '+573000000003'])
  })
  it('una compra de varias actividades llega a quien tenga encendida al menos una', async () => {
    expect(await alertNumbers('pendingAdvisor', ['tour-islas', 'parasail'])).toEqual(['+573000000001', '+573000000002', '+573000000003'])
  })
  it('un plan sin producto de la matriz (venta manual «Otro») llega a todos los activos, como antes', async () => {
    // Nadie apagó «Otros productos»: solo la Guía apagó el parasail.
    disabled = [{ recipient_id: GUIA, experience_id: 'parasail' }]
    expect(await alertNumbers('paidAdvisor', ['otro'])).toEqual(['+573000000001', '+573000000002', '+573000000003'])
    expect(await alertNumbers('paidAdvisor')).toEqual(['+573000000001', '+573000000002', '+573000000003'])
  })
  it('sin la tabla de la matriz (migración pendiente) nadie se excluye', async () => {
    matrixTable = 'missing'
    expect(await alertNumbers('paidAdvisor', ['parasail'])).toEqual(['+573000000001', '+573000000002', '+573000000003'])
  })
  it('una venta pagada de otro plan avisa a la Guía y al Asesor, no a Oscar (y el cliente recibe su confirmación como siempre)', async () => {
    vi.stubEnv('SUPERCHAT_TPL_PAID_CUSTOMER', 'tn_paid_cus')
    await notifyPaid(booking({ experience_id: 'tour-islas', slot_id: 'morning' }))
    expect(superchat().map((c) => c.body.to[0].identifier)).toEqual(['+573001234567', '+573000000002', '+573000000003'])
  })
  it('el aviso de pago pendiente del parasail no llega a la Guía del otro plan', async () => {
    await notifyPending(booking({ status: 'pending_payment' }))
    expect(superchat().map((c) => c.body.to[0].identifier)).toEqual(['+573000000001', '+573000000003'])
  })
  it('reconoce el producto del plan de un potencial de Superchat', () => {
    expect(productOfText('Parasail al atardecer')).toBe('parasail')
    expect(productOfText('PARASAILING doble')).toBe('parasail')
    expect(productOfText('Vuelo en paracaídas')).toBe('parasail')
    expect(productOfText('Tour Islas del Rosario')).toBeNull()
  })
})

describe('panel: rol «Conductor» (la API es la primera barrera; la base, la definitiva)', () => {
  it('ve su ruta, los cupos (con su propia función) y su perfil; marca recogidas, la hora y el aviso', async () => {
    me = DRIVER
    expect((await get('driver-bookings?from=2099-01-15&to=2099-01-15')).status).toBe(200)
    expect((await get('driver-profile')).status).toBe(200)
    expect((await get('availability-board?from=2099-01-15&to=2099-01-21')).status).toBe(200)
    expect(calls.some((c) => c.url.endsWith('/rpc/driver_board'))).toBe(true)
    expect(calls.some((c) => c.url.endsWith('/rpc/availability_board'))).toBe(false)
    expect((await post('rpc/driver_set_pickup', { p_id: randomUUID(), p_status: 'picked_up' })).status).toBe(200)
    expect((await post('rpc/driver_set_pickup_time', { p_id: randomUUID(), p_time: '05:00' })).status).toBe(200)
    expect((await post('rpc/driver_mark_messaged', { p_id: randomUUID(), p_kind: 'onway' })).status).toBe(200)
    expect((await post('rpc/driver_save_profile', { p_phone: '3001112233', p_vehicle: 'Van', p_plate: 'ABC123' })).status).toBe(200)
  })
  it('NO vende, no registra unidades, no ve dinero ni entra a otros paneles', async () => {
    me = DRIVER
    const forbidden = [
      post('rpc/create_manual_sale', { p_channel: 'whatsapp', p_first_name: 'A', p_last_name: 'B', p_phone: '300', p_date: '2099-01-15', p_pax: 1, p_total: 1, p_discount: 0, p_deposit: 0 }),
      post('rpc/record_inventory_units', { p_experience: 'parasail', p_date: '2099-01-15', p_units: 1 }),
      post('rpc/availability_set_attendance', { p_id: randomUUID(), p_status: 'attended' }),
      post('rpc/report_manual_payment', { p_booking: randomUUID(), p_amount: 1000, p_method: 'efectivo' }),
      post('rpc/admin_save_inventory_turn', { p_experience: 'parasail', p_turn: '17:30', p_capacity: 20, p_active: true }),
      get('availability-bookings'), get('availability-profile'), get('my-movements'), get('dashboard'), get('ops-summary'), get('bookings'), get('payments'), get('users'), get('driver-users'),
    ]
    for (const res of await Promise.all(forbidden)) expect(res.status).toBe(403)
  })
  it('solo el administrador lista conductores y les asigna productos; otros roles no ven la ruta', async () => {
    me = ADMIN
    expect((await get('driver-users')).status).toBe(200)
    expect((await post('rpc/admin_set_staff_products', { p_user: randomUUID(), p_products: ['parasail'] })).status).toBe(200)
    expect((await get('driver-bookings')).status).toBe(403)
    me = AVAIL
    expect((await get('driver-bookings')).status).toBe(403)
    expect((await post('rpc/driver_set_pickup', { p_id: randomUUID(), p_status: 'picked_up' })).status).toBe(403)
  })
})

describe('catálogo de alojamientos (API)', () => {
  it('todo el equipo busca y agrega; solo el administrador corrige', async () => {
    for (const who of [ADMIN, ADVISOR, AVAIL, DRIVER]) {
      me = who
      expect((await post('rpc/search_lodgings', { p_q: 'sol', p_limit: 20 })).status).toBe(200)
      expect((await post('rpc/add_lodging', { p_name: 'Posada Nueva', p_kind: 'posada', p_lat: 10.42, p_lng: -75.55 })).status).toBe(200)
      expect((await post('rpc/lodgings_by_names', { p_names: ['Hotel Sol'] })).status).toBe(200)
    }
    me = DRIVER
    const upd = { p_id: randomUUID(), p_name: 'X Y', p_kind: 'hotel', p_sector: null, p_address: null, p_lat: null, p_lng: null, p_phone: null, p_active: false }
    expect((await post('rpc/admin_update_lodging', upd)).status).toBe(403)
    me = ADMIN
    expect((await post('rpc/admin_update_lodging', upd)).status).toBe(200)
    // Validación de la API: coordenadas numéricas y lista de nombres acotada.
    expect((await post('rpc/add_lodging', { p_name: 'Hotel', p_lat: '10.4', p_lng: -75.5 })).status).toBe(400)
    expect((await post('rpc/lodgings_by_names', { p_names: Array.from({ length: 101 }, () => 'x') })).status).toBe(400)
  })
})

describe('panel: rol «Control de disponibilidad» (la API es la primera barrera; la base, la definitiva)', () => {
  it('puede reportar unidades, corregir y marcar asistencia de sus productos', async () => {
    me = AVAIL
    expect((await post('rpc/record_inventory_units', { p_experience: 'parasail', p_date: '2099-01-15', p_turn: '17:30', p_units: 5, p_note: 'grupo' })).status).toBe(200)
    expect((await post('rpc/correct_inventory_movement', { p_id: randomUUID(), p_new_units: 3, p_reason: 'eran 3' })).status).toBe(200)
    expect((await post('rpc/availability_set_attendance', { p_id: randomUUID(), p_status: 'attended' })).status).toBe(200)
    expect((await get('availability-bookings?today=1')).status).toBe(200)
    expect((await get('my-movements')).status).toBe(200)
    expect((await get('availability-board?from=2099-01-15&to=2099-01-21')).status).toBe(200)
    expect((await get('availability-profile')).status).toBe(200)
  })
  it('NO crea reservas, no registra pagos, no cambia precios ni entra a métricas o a otros paneles', async () => {
    me = AVAIL
    const forbidden = [
      post('rpc/create_manual_sale', { p_channel: 'whatsapp', p_first_name: 'A', p_last_name: 'B', p_phone: '300', p_date: '2099-01-15', p_pax: 1, p_total: 1, p_discount: 0, p_deposit: 0 }),
      post('rpc/report_manual_payment', { p_booking: randomUUID(), p_amount: 1000, p_method: 'efectivo' }),
      post('rpc/admin_update_booking', { p_id: randomUUID(), p_patch: { total_cop: 1 }, p_reason: 'precio' }),
      post('rpc/set_attendance', { p_id: randomUUID(), p_status: 'attended' }),
      get('dashboard'), get('report?report=pagos_recibidos'), get('provider-summary'), get('ops-summary'), get('ops-bookings'),
      get('bookings'), get('payments'), get('leads'), get('users'), get('availability-users'), get('recipient-products'),
    ]
    for (const res of await Promise.all(forbidden)) expect(res.status).toBe(403)
  })
  it('el administrador no registra unidades ni lee el historial de un proveedor', async () => {
    me = ADMIN
    expect((await post('rpc/record_inventory_units', { p_experience: 'parasail', p_date: '2099-01-15', p_units: 1 })).status).toBe(403)
    expect((await get('my-movements')).status).toBe(403)
    expect((await get('availability-bookings')).status).toBe(403)
  })
  it('administrador y asesores ven el tablero; solo el administrador configura la capacidad', async () => {
    me = ADVISOR
    expect((await get('availability-board')).status).toBe(200)
    expect((await post('rpc/admin_save_inventory_turn', { p_experience: 'parasail', p_turn: '17:30', p_capacity: 20, p_active: true })).status).toBe(403)
    me = ADMIN
    expect((await post('rpc/admin_save_inventory_turn', { p_experience: 'parasail', p_turn: '17:30', p_capacity: 20, p_active: true })).status).toBe(200)
    expect((await post('rpc/admin_set_inventory_override', { p_experience: 'parasail', p_from: '2099-01-15', p_to: '2099-01-15', p_turn: null, p_capacity: 0, p_reason: 'Mantenimiento' })).status).toBe(200)
  })
  it('el tablero valida el rango (máximo 62 días)', async () => {
    expect((await get('availability-board?from=2099-01-01&to=2099-06-01')).status).toBe(400)
  })
  it('crear un usuario de disponibilidad con sus productos (y validarlos antes de crear la cuenta)', async () => {
    me = ADMIN
    const ok = await post('users', { email: 'oscar@x.co', password: 'una-clave-larga', full_name: 'Oscar', role: 'availability', products: ['parasail'] })
    expect(ok.status).toBe(200)
    const set = calls.find((c) => c.url.endsWith('/rpc/admin_set_staff_products'))
    expect(set?.body).toMatchObject({ p_products: ['parasail'] })
    calls = []
    const bad = await post('users', { email: 'x@x.co', password: 'una-clave-larga', full_name: 'X', role: 'availability', products: ['hotel'] })
    expect(bad.status).toBe(400)
    expect(calls.some((c) => c.url.includes('/auth/v1/admin/users'))).toBe(false)
  })
  it('los productos solo admiten experiencias conocidas', async () => {
    me = ADMIN
    expect((await post('rpc/admin_set_staff_products', { p_user: randomUUID(), p_products: ['parasail'] })).status).toBe(200)
    expect((await post('rpc/admin_set_staff_products', { p_user: randomUUID(), p_products: ['parasail; drop'] })).status).toBe(400)
  })
  it('«no se presentaron» por salida: lo pide con el JWT de quien llama; el conductor recibe vacío y sin el SQL aplicado no rompe', async () => {
    me = AVAIL
    const res = await get('availability-no-shows?from=2099-01-15&to=2099-01-15')
    expect(res.status).toBe(200)
    const rpc = calls.find((c) => c.url.endsWith('/rpc/availability_no_shows'))!
    expect(rpc.body).toEqual({ p_from: '2099-01-15', p_to: '2099-01-15' })
    expect(rpc.headers.authorization).toBe('Bearer tok')
    expect((await get('availability-no-shows?from=2099-01-01&to=2099-06-01')).status).toBe(400)
    // El conductor ve los cupos pero no este dato: vacío, sin consultar la base.
    me = DRIVER
    calls = []
    expect(await (await get('availability-no-shows')).json()).toEqual({ rows: [] })
    expect(calls.some((c) => c.url.includes('availability_no_shows'))).toBe(false)
    // Sin la función en la base (falta aplicar el SQL): vacío, la casilla se ve igual.
    me = ADMIN
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(ADMIN), { status: 200 })
      return new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }), { status: 404 })
    })
    const sin = await get('availability-no-shows')
    expect(sin.status).toBe(200)
    expect(await sin.json()).toEqual({ rows: [] })
  })
  it('marcar si una venta de un aliado salió o no se presentó: solo usuarios de disponibilidad, con id y estado', async () => {
    me = AVAIL
    const id = randomUUID()
    expect((await post('rpc/availability_set_sale_attendance', { p_id: id, p_status: 'no_show' })).status).toBe(200)
    expect(calls.find((c) => c.url.endsWith('/rpc/availability_set_sale_attendance'))!.body).toEqual({ p_id: id, p_status: 'no_show' })
    expect((await post('rpc/availability_set_sale_attendance', { p_id: 'no-es-un-id', p_status: 'no_show' })).status).toBe(400)
    expect((await post('rpc/availability_set_sale_attendance', { p_id: id })).status).toBe(400)
    for (const who of [ADVISOR, DRIVER]) {
      me = who
      expect((await post('rpc/availability_set_sale_attendance', { p_id: id, p_status: 'no_show' })).status).toBe(403)
    }
  })
  it('las marcas se piden por los ids de las ventas que se ven (sin ids no devuelve ninguna)', async () => {
    me = AVAIL
    const id = randomUUID()
    await get(`sale-attendance?ids=${id},basura`)
    const q = decodeURIComponent(calls.find((c) => c.url.includes('/rest/v1/inventory_sale_attendance'))!.url)
    expect(q).toContain(`movement_id=in.(${id})`)
    expect(q).not.toContain('basura')
    calls = []
    await get('sale-attendance')
    expect(decodeURIComponent(calls.find((c) => c.url.includes('/rest/v1/inventory_sale_attendance'))!.url)).toContain('movement_id=is.null')
    me = ADVISOR
    expect((await get('sale-attendance')).status).toBe(403)
  })
  it('la regla sold_out de la base llega al panel como un código claro', async () => {
    me = AVAIL
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(AVAIL), { status: 200 })
      return new Response(JSON.stringify({ code: 'P0001', message: 'sold_out', hint: 'Quedan 2 cupos.' }), { status: 400 })
    })
    const res = await post('rpc/record_inventory_units', { p_experience: 'parasail', p_date: '2099-01-15', p_turn: '17:30', p_units: 9 })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'sold_out' })
  })
})
