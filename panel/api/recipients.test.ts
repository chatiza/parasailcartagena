import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './admin.js'
import { recipientPhone } from './_lib/admin/recipients.js'
import { alertNumbers, alertRecipients, bookingAlertNumbers, involvesRecipient, rowsForRecipient } from './_lib/recipients.js'
import { buildManualSaleMessages, notifyPaid, notifyPending } from './_lib/whatsapp-notify.js'
import type { BookingRow } from './_lib/store.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = { url: string; method: string; headers: Record<string, string>; body?: any }
let calls: Call[]
let me: Record<string, unknown>
let managed: boolean
let rows: Record<string, unknown>[]
/** Matriz persona × producto: filas apagadas (Configuración → Notificaciones). */
let matrix: { recipient_id: string; experience_id: string }[]
/** Estado forzado de la base: 'missing' = migración sin aplicar, 'down' = error 500, 'duplicate' = número repetido al insertar. */
let db: 'ok' | 'missing' | 'down' | 'duplicate'
/** Qué responde PostgREST a un DELETE / PATCH de un id que no existe. */
let affected: unknown[]

const ADMIN = { id: 'a1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }
const ADVISOR = { id: 'a2', role: 'advisor', full_name: 'Asesor', provider_id: null, provider_name: null }
const R1 = '11111111-1111-1111-1111-111111111111'

const headers = { cookie: 'mc_at=tok', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com' }
const post = (route: string, body: unknown = {}) => POST(new Request(`https://parasailcartagena.com/api/admin?route=${route}`, { method: 'POST', headers, body: JSON.stringify(body) }))
const get = (route: string) => GET(new Request(`https://parasailcartagena.com/api/admin?route=${route}`, { headers }))
const tables = /\/rest\/v1\/whatsapp_/
const writes = () => calls.filter((c) => tables.test(c.url) && c.method !== 'GET')
const superchat = () => calls.filter((c) => c.url === 'https://api.superchat.com/v1.0/messages')

const booking = (over: Partial<BookingRow> = {}): BookingRow =>
  ({
    id: '53c198b6-2d03-4295-8fbe-5aedd31cd361', created_at: '2026-10-28T18:30:00Z', status: 'paid', experience_id: 'parasail', date: '2026-10-30', slot_id: 'morning',
    duration_id: 'h1', adults: 2, children: 0, total_cop: 260000, amount_due_cop: 52000, lang: 'es', holder_name: 'Ana Pérez', holder_email: 'ana@correo.com',
    holder_phone: '+57 3001234567', lodging: 'Hotel Sol', bold_link_id: 'LNK_1', bold_payment_url: null, bold_payment_id: null, paid_at: null, ...over,
  }) as BookingRow

beforeEach(() => {
  calls = []
  me = ADMIN
  managed = false
  rows = []
  matrix = []
  db = 'ok'
  affected = [{ id: R1 }]
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon',
    SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'ch', SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pa', SUPERCHAT_TPL_PENDING_ADVISOR: 'tpl_xa',
    SUPERCHAT_TPL_PAID_CUSTOMER: 'tpl_pc', SUPERCHAT_TPL_PENDING_CUSTOMER: 'tpl_xc', ADVISOR_WHATSAPP: '+57 310 111 2233, 573209998877',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const call: Call = { url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (url.startsWith('https://api.superchat.com')) return new Response(JSON.stringify({ id: 'mr_1', conversation_id: 'cv_1', labels: [] }), { status: 200 })
    if (url.endsWith('/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (tables.test(url)) {
      if (db === 'missing') return new Response(JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.whatsapp_recipients' in the schema cache" }), { status: 404 })
      if (db === 'down') return new Response(JSON.stringify({ code: 'XX000', message: 'boom' }), { status: 500 })
      if (url.includes('/rest/v1/whatsapp_report_settings')) {
        if (call.method === 'GET') return new Response(JSON.stringify([{ managed }]), { status: 200 })
        return new Response(JSON.stringify([{ managed: true }]), { status: 200 })
      }
      if (url.includes('/rest/v1/whatsapp_recipient_products')) return new Response(JSON.stringify(matrix), { status: 200 })
      if (call.method === 'POST' && db === 'duplicate' && !url.includes('on_conflict')) return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value' }), { status: 409 })
      if (call.method === 'POST') return url.includes('on_conflict') ? new Response('', { status: 201 }) : new Response(JSON.stringify([{ id: R1 }]), { status: 201 })
      if (call.method === 'PATCH' || call.method === 'DELETE') return new Response(JSON.stringify(affected), { status: 200 })
      // GET de la lista, de un número (prueba) o la que lee quien envía (con filtros en la URL)
      return new Response(JSON.stringify(rows), { status: 200 })
    }
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('quién recibe el aviso al enviar', () => {
  it('mientras nadie toque el panel, los avisos siguen yendo a ADVISOR_WHATSAPP (nada cambia al desplegar)', async () => {
    managed = false
    rows = [{ phone: '+573000000000' }] // aunque hubiera filas, sin «managed» no cuentan
    expect(await alertNumbers('paidAdvisor')).toEqual(['+573101112233', '+573209998877'])
  })
  it('con la lista en el panel, solo reciben los activos que eligieron ese aviso, y la variable se ignora', async () => {
    managed = true
    rows = [{ phone: '+573001112233' }, { phone: '+573001112233' }, { phone: 'no-es-numero' }, { phone: '+14155550123' }]
    expect(await alertNumbers('paidAdvisor')).toEqual(['+573001112233', '+14155550123'])
    const q = () => decodeURIComponent(calls.filter((c) => c.url.includes('whatsapp_recipients')).at(-1)!.url)
    expect(q()).toContain('active=eq.true&notify_paid=eq.true')
    await alertNumbers('pendingAdvisor')
    expect(q()).toContain('active=eq.true&notify_pending=eq.true')
  })
  it('si el administrador quitó o pausó a todos, nadie recibe el aviso (no vuelve a la variable)', async () => {
    managed = true
    rows = []
    expect(await alertNumbers('paidAdvisor')).toEqual([])
  })
  it('con la migración sin aplicar usa la variable en silencio', async () => {
    db = 'missing'
    expect(await alertNumbers('paidAdvisor')).toEqual(['+573101112233', '+573209998877'])
    expect(calls.some((c) => c.url.endsWith('/rest/v1/integration_log'))).toBe(false)
  })
  it('si la base falla, la venta se avisa igual a ADVISOR_WHATSAPP y el fallo queda en la bitácora', async () => {
    db = 'down'
    expect(await alertNumbers('pendingAdvisor')).toEqual(['+573101112233', '+573209998877'])
    const log = calls.find((c) => c.url.endsWith('/rest/v1/integration_log'))
    expect(log?.body).toMatchObject({ source: 'whatsapp', level: 'warning' })
  })
  it('sin Supabase configurado usa la variable', async () => {
    vi.stubEnv('SUPABASE_URL', '')
    expect(await alertNumbers('paidAdvisor')).toEqual(['+573101112233', '+573209998877'])
    expect(calls).toHaveLength(0)
  })
  it('una venta pagada avisa a los números del panel (y no a la variable); el cliente recibe su confirmación como siempre', async () => {
    managed = true
    rows = [{ phone: '+573001112233' }]
    await notifyPaid(booking())
    expect(superchat().map((c) => c.body.to[0].identifier)).toEqual(['+573001234567', '+573001112233'])
    expect(superchat().map((c) => c.body.content.template_id)).toEqual(['tpl_pc', 'tpl_pa'])
  })
  it('un pago pendiente avisa a los del panel que eligieron «pago pendiente»', async () => {
    managed = true
    rows = [{ phone: '+573105556677' }]
    await notifyPending(booking({ status: 'pending_payment' }))
    const advisors = superchat().filter((c) => c.body.content.template_id === 'tpl_xa')
    expect(advisors.map((c) => c.body.to[0].identifier)).toEqual(['+573105556677'])
  })
  it('matriz por producto: quien tiene apagados algunos productos de la venta recibe el aviso solo con los suyos', async () => {
    managed = true
    const SARA = '22222222-2222-2222-2222-222222222222'
    const LUIS = '33333333-3333-3333-3333-333333333333'
    rows = [{ id: R1, phone: '+573001112233' }, { id: SARA, phone: '+573104445566' }, { id: LUIS, phone: '+573207778899' }]
    // Sara solo tiene «Otros productos» (apagó parasail); Luis apagó los dos.
    matrix = [
      { recipient_id: SARA, experience_id: 'parasail' },
      { recipient_id: LUIS, experience_id: 'parasail' }, { recipient_id: LUIS, experience_id: 'otro' },
    ]
    // Venta de parasail + un plan «Otro» (p. ej. un tour a las islas: fuera de la matriz cuenta como «otro»).
    expect(await alertRecipients('paidAdvisor', ['parasail', 'tour_islas'])).toEqual([
      { phone: '+573001112233', products: null },
      { phone: '+573104445566', products: ['otro'] },
    ])
    expect(decodeURIComponent(calls.filter((c) => c.url.includes('whatsapp_recipient_products')).at(-1)!.url)).toContain('experience_id=in.(parasail,otro)')
    expect(await alertNumbers('paidAdvisor', ['parasail', 'tour_islas'])).toEqual(['+573001112233', '+573104445566'])
  })
  it('«Otros productos»: una venta de un plan «Otro» no le llega a quien lo apagó, y a los demás sí', async () => {
    managed = true
    const SARA = '22222222-2222-2222-2222-222222222222'
    rows = [{ id: R1, phone: '+573001112233' }, { id: SARA, phone: '+573104445566' }]
    // Sara solo tiene parasail: apagó «Otros productos».
    matrix = [{ recipient_id: SARA, experience_id: 'otro' }]
    expect(await alertNumbers('paidAdvisor', ['otro'])).toEqual(['+573001112233'])
    expect(decodeURIComponent(calls.filter((c) => c.url.includes('whatsapp_recipient_products')).at(-1)!.url)).toContain('experience_id=in.(otro)')
    // Parasail + otro plan: Sara recibe solo el parasail.
    expect(await alertRecipients('paidAdvisor', ['parasail', 'otro'])).toEqual([
      { phone: '+573001112233', products: null },
      { phone: '+573104445566', products: ['parasail'] },
    ])
    expect(rowsForRecipient([{ experience_id: 'parasail' }, { experience_id: 'otro' }], ['parasail'])).toEqual([{ experience_id: 'parasail' }])
    expect(rowsForRecipient([{ experience_id: 'parasail' }, { experience_id: 'tour_islas' }], ['parasail', 'otro'])).toHaveLength(2)
  })
  describe('operador alternativo (venta por fuera de la capacidad habitual)', () => {
    const SARA = '22222222-2222-2222-2222-222222222222'
    const OPERADOR = '44444444-4444-4444-4444-444444444444'
    const MARINE = '55555555-5555-5555-5555-555555555555'
    const OTRO = '66666666-6666-6666-6666-666666666666'
    const habitual = { experience_id: 'parasail', fulfillment: 'regular', provider_id: MARINE, operator_id: OPERADOR }
    const alterna = { experience_id: 'parasail', fulfillment: 'alternative', provider_id: OTRO, operator_id: OTRO }

    it('el número del operador habitual (Sara) recibe las reservas habituales y no las que opera otro', () => {
      expect(involvesRecipient(habitual, OPERADOR)).toBe(true)
      expect(involvesRecipient(alterna, OPERADOR)).toBe(false)
      // Administración y finanzas (sin ligar) reciben todo; el operador alterno ligado recibe la suya.
      expect(involvesRecipient(alterna, null)).toBe(true)
      expect(involvesRecipient(alterna, OTRO)).toBe(true)
      // Marine Parasail intermedia y vuela otro bote: Marine Parasail sí la recibe, el operador habitual no.
      const viaMarine = { ...alterna, provider_id: MARINE }
      expect(involvesRecipient(viaMarine, MARINE)).toBe(true)
      expect(involvesRecipient(viaMarine, OPERADOR)).toBe(false)
      // Sin datos de asignación (migración sin aplicar): como siempre.
      expect(involvesRecipient({ experience_id: 'parasail' }, OPERADOR)).toBe(true)
    })
    it('lee a quién está ligado cada número y, sin la columna (migración pendiente), sigue con la lista de siempre', async () => {
      managed = true
      rows = [{ id: R1, phone: '+573001112233' }, { id: SARA, phone: '+573104445566', provider_id: OPERADOR }]
      expect(await alertRecipients('paidAdvisor', ['parasail'])).toEqual([
        { phone: '+573001112233', products: null },
        { phone: '+573104445566', products: null, providerId: OPERADOR },
      ])
      expect(decodeURIComponent(calls.filter((c) => c.url.includes('whatsapp_recipients?')).at(-1)!.url)).toContain('select=id,phone,provider_id')
    })
    it('la columna aún no existe: reintenta sin ella y nadie se queda sin aviso', async () => {
      managed = true
      rows = [{ id: R1, phone: '+573001112233' }]
      const base = globalThis.fetch
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
        url.includes('whatsapp_recipients?select=id,phone,provider_id') ? new Response(JSON.stringify({ code: '42703' }), { status: 400 }) : base(url, init as never))
      expect(await alertNumbers('paidAdvisor', ['parasail'])).toEqual(['+573001112233'])
    })
    it('aviso de pago o cierre: Sara no lo recibe si la reserva la opera otro', async () => {
      managed = true
      rows = [{ id: R1, phone: '+573001112233' }, { id: SARA, phone: '+573104445566', provider_id: OPERADOR }]
      expect(await bookingAlertNumbers('paidAdvisor', [habitual])).toEqual(['+573001112233', '+573104445566'])
      expect(await bookingAlertNumbers('paidAdvisor', [alterna])).toEqual(['+573001112233'])
    })
    it('venta manual con operador alterno: el equipo ve quién la opera y Sara no recibe nada', () => {
      const sale = booking({
        source: 'manual', experience_id: 'parasail', plan_name: 'Parasail al atardecer', sale_channel: 'whatsapp', fulfillment: 'alternative', provider_id: OTRO, operator_id: OTRO,
      })
      const list = buildManualSaleMessages(sale, [{ phone: '+573001112233', products: null }, { phone: '+573104445566', products: null, providerId: OPERADOR }], [sale], {
        operators: { [OTRO]: 'Cielo Azul Parasail' },
      })
      const team = list.filter((m) => m.kind === 'paidAdvisor')
      expect(team.map((m) => m.to)).toEqual(['+573001112233'])
      expect(team[0]!.variables[1]).toContain('🔁 Operador alterno: Cielo Azul Parasail')
      // El cliente recibe su confirmación como siempre.
      expect(list.some((m) => m.kind === 'paidCustomer')).toBe(true)
    })
    it('venta de varias reservas: Sara no ve el parasail alterno pero sí el suyo habitual', () => {
      const vel = booking({ id: 'a1', source: 'manual', experience_id: 'parasail', fulfillment: 'alternative', provider_id: OTRO, operator_id: OTRO })
      const vel2 = booking({ id: 'a2', source: 'manual', experience_id: 'parasail', fulfillment: 'regular', provider_id: MARINE, operator_id: OPERADOR, date: '2026-11-02' })
      const sara = buildManualSaleMessages(vel, [{ phone: '+573104445566', products: null, providerId: OPERADOR }], [vel, vel2]).filter((m) => m.kind === 'paidAdvisor')
      expect(sara).toHaveLength(1)
      expect(sara[0]!.variables[1]).not.toContain('Operador alterno')
      expect(sara[0]!.variables[1]).toContain('2 nov')
    })
  })
  it('con la lista vacía solo se escribe al cliente', async () => {
    managed = true
    rows = []
    await notifyPaid(booking())
    expect(superchat().map((c) => c.body.content.template_id)).toEqual(['tpl_pc'])
  })
})

describe('normalizar el número que escribe el administrador', () => {
  it.each([
    ['3001112233', '+573001112233'],
    ['300 111 2233', '+573001112233'],
    ['+57 300 111-2233', '+573001112233'],
    ['57 3001112233', '+573001112233'],
    ['0057 3001112233', '+573001112233'],
    ['+1 (415) 555-0123', '+14155550123'],
    ['  (300) 111 22 33 ', '+573001112233'],
  ])('%s → %s', (raw, expected) => expect(recipientPhone(raw)).toBe(expected))
  it.each(['', '123', 'abc', '+0573001112233', '1234567', '+57300111223344556', null, 3001112233])('rechaza %j', (raw) => expect(recipientPhone(raw)).toBeNull())
})

describe('panel «Avisos WhatsApp» (API)', () => {
  it('solo el administrador entra: un asesor recibe 403 y no se toca la base', async () => {
    me = ADVISOR
    expect((await get('sales-recipients')).status).toBe(403)
    expect((await post('sales-recipients', { name: 'Intruso', phone: '3001112233' })).status).toBe(403)
    expect((await post(`sales-recipients/${R1}`, { active: false })).status).toBe(403)
    expect((await post(`sales-recipients/${R1}/delete`)).status).toBe(403)
    expect((await post(`sales-recipients/${R1}/test`)).status).toBe(403)
    expect(calls.some((c) => c.url.includes('/rest/v1/whatsapp_'))).toBe(false)
  })

  it('antes de usar el panel muestra los números de la variable como «pendientes de pasar», y si Superchat está listo', async () => {
    const res = await get('sales-recipients')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      managed: false,
      rows: [],
      legacy: [{ phone: '+573101112233' }, { phone: '+573209998877' }],
      ready: { superchat: true, paidTemplate: true, pendingTemplate: true },
    })
  })
  it('avisa si faltan la llave de Superchat o las plantillas (los avisos no podrían salir)', async () => {
    vi.stubEnv('SUPERCHAT_API_KEY', '')
    vi.stubEnv('SUPERCHAT_TPL_PENDING_ADVISOR', '')
    expect(((await (await get('sales-recipients')).json()) as { ready: unknown }).ready).toEqual({ superchat: false, paidTemplate: true, pendingTemplate: false })
  })
  it('ya administrada: devuelve la lista del panel y no repite los números de la variable', async () => {
    managed = true
    rows = [{ id: R1, name: 'Jaider', phone: '+573001112233', notify_paid: true, notify_pending: false, active: true, created_at: '2026-11-07T10:00:00Z' }]
    const body = (await (await get('sales-recipients')).json()) as { managed: boolean; rows: unknown[]; legacy: unknown[] }
    expect(body.managed).toBe(true)
    expect(body.rows).toHaveLength(1)
    expect(body.legacy).toEqual([])
  })
  it('migración sin aplicar → 503 «migration_pending» (mensaje claro en vez de «la base no respondió»)', async () => {
    db = 'missing'
    const res = await get('sales-recipients')
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ error: 'migration_pending' })
  })

  it('agregar normaliza el número y guarda quién lo agregó; el primer cambio pasa antes los números de la variable al panel', async () => {
    const res = await post('sales-recipients', { name: '  María   Gómez ', phone: '300 111 2233', notify_paid: true, notify_pending: false })
    expect(res.status).toBe(200)
    const w = writes()
    // 1) los números de ADVISOR_WHATSAPP pasan a la lista (sin duplicar), 2) se marca «administrada», 3) se inserta el nuevo
    expect(w.map((c) => `${c.method} ${c.url.split('/rest/v1/')[1]}`)).toEqual([
      'POST whatsapp_recipients?on_conflict=phone',
      'PATCH whatsapp_report_settings?singleton=eq.true',
      'POST whatsapp_recipients',
    ])
    expect(w[0]!.body).toEqual([
      { name: 'Asesor …2233', phone: '+573101112233', created_by: 'a1' },
      { name: 'Asesor …8877', phone: '+573209998877', created_by: 'a1' },
    ])
    expect(w[0]!.headers.prefer).toContain('ignore-duplicates')
    expect(w[1]!.body).toEqual({ managed: true, updated_by: 'a1' })
    expect(w[2]!.body).toEqual({ name: 'María Gómez', phone: '+573001112233', notify_paid: true, notify_pending: false, active: true, created_by: 'a1' })
  })
  it('ya administrada: agregar solo inserta (no vuelve a importar la variable)', async () => {
    managed = true
    expect((await post('sales-recipients', { name: 'Luis', phone: '3104445566' })).status).toBe(200)
    expect(writes().map((c) => c.method)).toEqual(['POST'])
    expect(writes()[0]!.body).toMatchObject({ phone: '+573104445566', notify_paid: true, notify_pending: true, active: true })
  })
  it('todo lo que escribe el panel va con el JWT del administrador, nunca con la llave de servicio', async () => {
    await post('sales-recipients', { name: 'Luis', phone: '3104445566' })
    await get('sales-recipients')
    const panel = calls.filter((c) => c.url.includes('/rest/v1/whatsapp_'))
    expect(panel.length).toBeGreaterThan(0)
    expect(panel.every((c) => c.headers.authorization === 'Bearer tok' && c.headers.apikey === 'anon')).toBe(true)
  })
  it('rechaza datos inválidos sin escribir nada (ni siquiera pasar la variable al panel)', async () => {
    for (const body of [
      { name: 'Luis', phone: '123' },
      { name: 'L', phone: '3104445566' },
      { phone: '3104445566' },
      { name: 'Luis', phone: '3104445566', notify_paid: false, notify_pending: false },
      { name: 'Luis', phone: '3104445566', active: 'sí' },
    ])
      expect((await post('sales-recipients', body)).status).toBe(400)
    expect(writes()).toHaveLength(0)
  })
  it('un número repetido responde 409 «recipient_exists»', async () => {
    managed = true
    db = 'duplicate'
    const res = await post('sales-recipients', { name: 'Luis', phone: '3104445566' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'recipient_exists' })
  })

  it('pausar solo cambia «active» (cambio parcial)', async () => {
    managed = true
    expect((await post(`sales-recipients/${R1}`, { active: false })).status).toBe(200)
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toMatchObject({ method: 'PATCH', body: { active: false } })
    expect(writes()[0]!.url).toContain(`whatsapp_recipients?id=eq.${R1}`)
  })
  it('editar permite cambiar nombre, número y avisos; valida igual que al agregar', async () => {
    managed = true
    expect((await post(`sales-recipients/${R1}`, { name: 'Jaider S.', phone: '+57 300 999 8877', notify_paid: true, notify_pending: false })).status).toBe(200)
    expect(writes()[0]!.body).toEqual({ name: 'Jaider S.', phone: '+573009998877', notify_paid: true, notify_pending: false })
    expect((await post(`sales-recipients/${R1}`, { phone: 'xx' })).status).toBe(400)
    expect((await post(`sales-recipients/${R1}`, {})).status).toBe(400)
    expect((await post('sales-recipients/no-es-uuid', { active: false })).status).toBe(400)
  })
  it('editar o quitar un id que no existe responde 404', async () => {
    managed = true
    affected = []
    expect((await post(`sales-recipients/${R1}`, { active: false })).status).toBe(404)
    expect((await post(`sales-recipients/${R1}/delete`)).status).toBe(404)
  })
  it('«Administrarlos aquí» pasa los números de la variable al panel sin cambiar nada más; si ya estaba administrada no hace nada', async () => {
    expect((await post('sales-recipients/import')).status).toBe(200)
    expect(writes().map((c) => `${c.method} ${c.url.split('/rest/v1/')[1]}`)).toEqual(['POST whatsapp_recipients?on_conflict=phone', 'PATCH whatsapp_report_settings?singleton=eq.true'])
    calls = []
    managed = true
    expect((await post('sales-recipients/import')).status).toBe(200)
    expect(writes()).toHaveLength(0)
  })
  it('importar también es solo del administrador', async () => {
    me = ADVISOR
    expect((await post('sales-recipients/import')).status).toBe(403)
    expect(calls.some((c) => c.url.includes('/rest/v1/whatsapp_'))).toBe(false)
  })
  it('quitar borra el número; si aún se administraba con la variable, antes la pasa al panel para no dejar sin aviso a los demás', async () => {
    expect((await post(`sales-recipients/${R1}/delete`)).status).toBe(200)
    expect(writes().map((c) => `${c.method} ${c.url.split('/rest/v1/')[1]}`)).toEqual([
      'POST whatsapp_recipients?on_conflict=phone',
      'PATCH whatsapp_report_settings?singleton=eq.true',
      `DELETE whatsapp_recipients?id=eq.${R1}`,
    ])
  })

  it('la prueba sale solo al número elegido, con la plantilla de venta pagada, aunque esté pausado', async () => {
    rows = [{ phone: '+573001112233' }]
    const res = await post(`sales-recipients/${R1}/test`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ sent: [{ kind: 'paidAdvisor', to: '…2233', ok: true }] })
    expect(superchat()).toHaveLength(1)
    expect(superchat()[0]!.body).toMatchObject({ to: [{ identifier: '+573001112233' }], content: { template_id: 'tpl_pa' } })
    expect(writes()).toHaveLength(0)
  })
  it('probar un número que no existe responde 404 y no envía nada', async () => {
    rows = []
    expect((await post(`sales-recipients/${R1}/test`)).status).toBe(404)
    expect(superchat()).toHaveLength(0)
  })
})
