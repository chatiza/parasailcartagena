import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './admin.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = { url: string; method: string; headers: Record<string, string>; body?: Record<string, any> }
let calls: Call[]
let rpcFail: string | null
let sheetRows: unknown[]
let bookingRows: Record<string, unknown>[]
let existingKeys: string[]
let paymentInsertStatus: number
let rules: { id: string; valid_from: string }[]

const ADMIN = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const P1 = '11111111-1111-1111-1111-111111111111'
const B1 = 'aaaaaaaa-0000-0000-0000-00000000000a'
const B2 = 'bbbbbbbb-0000-0000-0000-00000000000b'

const post = (route: string, body: unknown) =>
  POST(new Request(`https://parasailcartagena.com/api/admin?route=${route}`, {
    method: 'POST',
    headers: { cookie: 'mc_at=tok', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com' },
    body: JSON.stringify(body),
  }))

beforeEach(() => {
  calls = []
  rpcFail = null
  sheetRows = []
  bookingRows = []
  existingKeys = []
  paymentInsertStatus = 201
  rules = []
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon',
    SHEETS_WEBHOOK_URL: 'https://script.google.com/exec', SHEETS_SECRET: 'shh',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const call: Call = { url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (url.startsWith('https://script.google.com')) return new Response(JSON.stringify({ ok: true, rows: sheetRows }), { status: 200 })
    if (url.endsWith('/rpc/app_me')) return new Response(JSON.stringify(ADMIN), { status: 200 })
    if (url.endsWith('/rpc/create_manual_sale')) return new Response(JSON.stringify(B1), { status: 200 })
    if (url.endsWith('/rpc/admin_delete_staff') && rpcFail) return new Response(JSON.stringify({ code: 'P0001', message: rpcFail }), { status: 400 })
    if (url.endsWith('/rpc/admin_create_staff') && rpcFail) return new Response(JSON.stringify({ code: 'P0001', message: rpcFail }), { status: 400 })
    if (url.endsWith('/auth/v1/admin/users') && call.method === 'POST') return new Response(JSON.stringify({ id: 'new-user' }), { status: 200 })
    if (url.includes('/auth/v1/admin/users/') && call.method === 'DELETE') return new Response('{}', { status: 200 })
    if (url.includes('/rest/v1/commission_rules?select=id,valid_from')) return new Response(JSON.stringify(rules), { status: 200 })
    if (url.includes('/rest/v1/admin_bookings')) return new Response(JSON.stringify(bookingRows), { status: 200 })
    if (url.includes('/rest/v1/payments?select=source_key')) return new Response(JSON.stringify(existingKeys.map((source_key) => ({ source_key }))), { status: 200 })
    if (url.endsWith('/rest/v1/payments') && call.method === 'POST') return new Response('', { status: paymentInsertStatus })
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const booking = (id: string, over: Record<string, unknown> = {}) => ({ id, date: '2026-10-01', online_status: 'paid', booking_status: 'confirmed', payable_cop: 260000, net_paid_cop: 52000, unverified_cop: 0, notes: null, ...over })

describe('reglas de comisión', () => {
  it('guarda el porcentaje en puntos básicos enteros y cierra la regla vigente el día anterior', async () => {
    rules = [{ id: 'old', valid_from: '2026-01-01' }]
    const res = await post('rules', { provider_id: P1, kind: 'percent_of_sale', percent: 12.5, valid_from: '2026-10-01' })
    expect(res.status).toBe(200)
    const close = calls.find((c) => c.method === 'PATCH' && c.url.includes('commission_rules?id=eq.old'))!
    expect(close.body).toEqual({ valid_to: '2026-09-30' })
    const insert = calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/commission_rules'))!
    expect(insert.body).toMatchObject({ provider_id: P1, kind: 'percent_of_sale', percent_bp: 1250, amount_cop: null, valid_from: '2026-10-01' })
  })
  it('rechaza una vigencia que no es posterior a la regla vigente, y valores inválidos', async () => {
    rules = [{ id: 'old', valid_from: '2026-10-01' }]
    expect((await post('rules', { provider_id: P1, kind: 'percent_of_sale', percent: 10, valid_from: '2026-10-01' })).status).toBe(400)
    expect((await post('rules', { provider_id: P1, kind: 'percent_of_sale', percent: 101 })).status).toBe(400)
    expect((await post('rules', { provider_id: P1, kind: 'fixed_per_pax', amount_cop: 1.5 })).status).toBe(400)
    expect((await post('rules', { provider_id: P1, kind: 'otra' })).status).toBe(400)
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/commission_rules'))).toBe(false)
  })
})

describe('usuarios', () => {
  it('si no se puede asignar el rol, se borra la cuenta de acceso recién creada', async () => {
    rpcFail = 'provider_required'
    const res = await post('users', { email: 'p@x.co', password: 'una-clave-larga', full_name: 'Proveedor', role: 'provider', provider_id: P1 })
    expect(res.status).toBe(400)
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/auth/v1/admin/users/new-user'))).toBe(true)
  })
  it('contraseñas cortas o roles inventados se rechazan antes de crear nada', async () => {
    expect((await post('users', { email: 'a@x.co', password: 'corta', full_name: 'Ana', role: 'advisor' })).status).toBe(400)
    expect((await post('users', { email: 'a@x.co', password: 'una-clave-larga', full_name: 'Ana', role: 'root' })).status).toBe(400)
    expect(calls.some((c) => c.url.includes('/auth/v1/admin/users'))).toBe(false)
  })
  it('la llave de servicio solo se usa para crear la cuenta de acceso, nunca en consultas de datos', async () => {
    await post('users', { email: 'a@x.co', password: 'una-clave-larga', full_name: 'Ana', role: 'advisor' })
    const withService = calls.filter((c) => c.headers.authorization === 'Bearer svc')
    expect(withService.every((c) => c.url.includes('/auth/v1/admin/users'))).toBe(true)
  })
})

describe('conciliación con Google Sheets', () => {
  const rowsFor = () => [
    { id: B1, cobrado: true, metodo: 'Nequi', notas: 'pagó en recepción' },
    { id: B2, cobrado: false, metodo: '', notas: '' },
    { id: 'no-es-uuid', cobrado: true, metodo: 'Efectivo', notas: '' },
    { id: 'cccccccc-0000-0000-0000-00000000000c', cobrado: true, metodo: 'Efectivo', notas: '' }, // no existe en Supabase
  ]
  beforeEach(() => {
    sheetRows = rowsFor()
    bookingRows = [booking(B1), booking(B2)]
  })

  it('el informe (sin guardar) detecta huérfanas, casillas sin marcar y lo que se importaría; no escribe nada', async () => {
    const res = await post('sheets/import', { dryRun: true })
    const r = (await res.json()) as { dryRun: boolean; sheetRows: number; matched: number; orphans: string[]; notChecked: number; toCreate: { id: string; amountCop: number; method: string }[]; created: number }
    expect(r).toMatchObject({ dryRun: true, sheetRows: 4, matched: 2, notChecked: 1, created: 0 })
    expect(r.orphans.sort()).toEqual(['cccccccc-0000-0000-0000-00000000000c', 'no-es-uuid'])
    expect(r.toCreate).toEqual([{ id: B1, amountCop: 208000, method: 'nequi' }])
    expect(calls.filter((c) => c.method !== 'GET' && !c.url.startsWith('https://script.google.com') && !c.url.endsWith('/rpc/app_me'))).toHaveLength(0)
  })

  it('al importar crea el pago como POR VERIFICAR con clave idempotente, guarda copia en la bitácora y trae las notas', async () => {
    const res = await post('sheets/import', { dryRun: false })
    const r = (await res.json()) as { created: number; notesImported: number }
    expect(r).toMatchObject({ created: 1, notesImported: 1 })
    const pay = calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/payments'))!
    expect(pay.body).toMatchObject({ booking_id: B1, kind: 'manual', status: 'pending_verification', amount_cop: 208000, method: 'nequi', source: 'sheet_import', source_key: `sheet:${B1}:saldo`, reported_by: 'a1' })
    expect(pay.body?.status).not.toBe('approved')
    const log = calls.find((c) => c.url.endsWith('/rest/v1/integration_log'))!
    expect(log.body).toMatchObject({ source: 'import', level: 'info' })
    expect(JSON.stringify(log.body?.detail.backup)).toContain(B1) // copia de lo leído de la hoja
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes(`bookings?id=eq.${B1}`))).toBe(true)
  })

  it('repetir la importación no duplica: lo ya importado se omite y un 409 del ledger también', async () => {
    existingKeys = [`sheet:${B1}:saldo`]
    const again = (await (await post('sheets/import', { dryRun: true })).json()) as { toCreate: unknown[]; skipped: { reason: string }[] }
    expect(again.toCreate).toHaveLength(0)
    expect(again.skipped).toEqual([{ id: B1, reason: 'ya_importado' }])
    existingKeys = []
    paymentInsertStatus = 409
    const raced = (await (await post('sheets/import', { dryRun: false })).json()) as { created: number; skipped: { reason: string }[] }
    expect(raced.created).toBe(0)
    expect(raced.skipped).toContainEqual({ id: B1, reason: 'ya_importado' })
  })

  it('no importa saldos de reservas sin pago en línea ni que ya estén cubiertas', async () => {
    bookingRows = [booking(B1, { online_status: 'pending_payment' }), booking(B2, { net_paid_cop: 260000 })]
    sheetRows = [{ id: B1, cobrado: true, metodo: '', notas: '' }, { id: B2, cobrado: true, metodo: '', notas: '' }]
    const r = (await (await post('sheets/import', { dryRun: true })).json()) as { toCreate: unknown[]; skipped: { reason: string }[] }
    expect(r.toCreate).toHaveLength(0)
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(['saldo_ya_registrado', 'sin_pago_en_linea'])
  })

  it('sin SHEETS_WEBHOOK_URL responde un error claro', async () => {
    vi.stubEnv('SHEETS_WEBHOOK_URL', '')
    const res = await post('sheets/import', { dryRun: true })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'sheets_not_configured' })
  })
})

describe('eliminar reservas', () => {
  const RESULT = { deleted: [B1], skipped: [{ id: B2, reason: 'commission_locked' }] }
  beforeEach(() => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      if (url.endsWith('/rpc/admin_delete_bookings')) {
        calls.push({ url, method: 'POST', headers: init.headers ?? {}, body: JSON.parse(init.body ?? '{}') })
        return new Response(JSON.stringify(RESULT), { status: 200 })
      }
      if (url.includes('admin_bookings?select=id&booking_status=eq.cancelled')) {
        calls.push({ url, method: 'GET', headers: init.headers ?? {} })
        return new Response(JSON.stringify([{ id: B1 }, { id: B2 }]), { status: 200 })
      }
      if (url.startsWith('https://script.google.com')) {
        calls.push({ url, method: 'POST', headers: {}, body: JSON.parse(init.body ?? '{}') })
        return new Response(JSON.stringify({ ok: true, removed: 1 }), { status: 200 })
      }
      return base(url, init as never)
    })
  })

  it('exige escribir ELIMINAR y un motivo antes de tocar nada', async () => {
    expect((await post('bookings/delete', { mode: 'ids', ids: [B1], reason: 'prueba', confirm: 'eliminar' })).status).toBe(400)
    expect((await post('bookings/delete', { mode: 'ids', ids: [B1], reason: '', confirm: 'ELIMINAR' })).status).toBe(400)
    expect(calls.some((c) => c.url.endsWith('/rpc/admin_delete_bookings'))).toBe(false)
  })

  it('borra en la base y luego quita de la hoja SOLO las que sí se borraron; informa las omitidas', async () => {
    const res = await post('bookings/delete', { mode: 'ids', ids: [B1, B2], reason: 'Reservas de prueba', confirm: 'ELIMINAR' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ deleted: [B1], skipped: RESULT.skipped, sheets: { status: 'removed', removed: 1 } })
    expect(calls.find((c) => c.url.endsWith('/rpc/admin_delete_bookings'))!.body).toEqual({ p_ids: [B1, B2], p_reason: 'Reservas de prueba', p_confirm: 'ELIMINAR' })
    expect(calls.find((c) => c.url.startsWith('https://script.google.com'))!.body).toEqual({ secret: 'shh', action: 'delete', ids: [B1] })
  })

  it('modo "canceladas" busca las canceladas en el servidor (no confía en una lista del navegador)', async () => {
    await post('bookings/delete', { mode: 'cancelled', ids: ['11111111-1111-1111-1111-111111111111'], reason: 'Limpieza', confirm: 'ELIMINAR' })
    expect(calls.find((c) => c.url.endsWith('/rpc/admin_delete_bookings'))!.body?.p_ids).toEqual([B1, B2])
  })

  it('un asesor no puede eliminar (403 sin llegar a la base)', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push({ url, method: 'GET', headers: {} })
      return new Response(JSON.stringify(url.endsWith('/rpc/app_me') ? { ...ADMIN, role: 'advisor' } : []), { status: 200 })
    })
    const res = await post('bookings/delete', { mode: 'ids', ids: [B1], reason: 'x quiero', confirm: 'ELIMINAR' })
    expect(res.status).toBe(403)
    expect(calls.some((c) => c.url.includes('admin_delete'))).toBe(false)
  })
})

describe('editar y eliminar usuarios', () => {
  const U = '33333333-3333-3333-3333-333333333333'
  const base = { role: 'advisor', full_name: 'Ana', active: true }

  it('cambia correo y contraseña en la cuenta de acceso (sin pedir confirmación) después de guardar el rol', async () => {
    const res = await post(`users/${U}`, { ...base, email: 'Nuevo@Correo.com', password: 'una-clave-larga-1' })
    expect(res.status).toBe(200)
    const order = calls.filter((c) => c.url.includes('admin_update_staff') || (c.method === 'PUT' && c.url.endsWith(`/auth/v1/admin/users/${U}`)))
    expect(order.map((c) => c.method + ' ' + c.url.split('/').pop())).toEqual(['POST admin_update_staff', `PUT ${U}`])
    expect(order[1]!.body).toEqual({ email: 'nuevo@correo.com', email_confirm: true, password: 'una-clave-larga-1' })
  })

  it('sin correo ni contraseña no toca la cuenta de acceso', async () => {
    await post(`users/${U}`, base)
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('correo inválido o contraseña corta se rechazan antes de cambiar nada', async () => {
    expect((await post(`users/${U}`, { ...base, email: 'no-es-correo' })).status).toBe(400)
    expect((await post(`users/${U}`, { ...base, password: 'corta' })).status).toBe(400)
    expect(calls.some((c) => c.url.includes('admin_update_staff') || c.method === 'PUT')).toBe(false)
  })

  it('elimina primero el rol en la base y luego la cuenta de acceso', async () => {
    const res = await post(`users/${U}/delete`, {})
    expect(await res.json()).toEqual({ ok: true, authAccountRemoved: true })
    const order = calls.filter((c) => c.url.includes('admin_delete_staff') || (c.method === 'DELETE' && c.url.endsWith(`/auth/v1/admin/users/${U}`)))
    expect(order.map((c) => c.method)).toEqual(['POST', 'DELETE'])
  })

  it('si la base lo rechaza (p. ej. eres tú mismo) NO se borra la cuenta de acceso', async () => {
    rpcFail = 'cannot_delete_self'
    const res = await post(`users/${U}/delete`, {})
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'cannot_delete_self' })
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })
})

describe('WhatsApp desde el panel', () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries({ SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'mc1', ADVISOR_WHATSAPP: '+573153249802', SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pa', SUPERCHAT_TPL_PENDING_ADVISOR: 'tpl_pp' })) vi.stubEnv(k, v)
  })

  it('la prueba va solo al asesor, con datos de ejemplo, y deja el resultado en la bitácora con el número enmascarado', async () => {
    const res = await post('whatsapp/test', { kind: 'paidAdvisor' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { sent: { kind: string; to: string; ok: boolean }[] }
    expect(body.sent).toEqual([expect.objectContaining({ kind: 'paidAdvisor', to: '…9802', ok: true })])
    const sc = calls.filter((c) => c.url.startsWith('https://api.superchat.com') && c.url.endsWith('/messages'))
    expect(sc).toHaveLength(1)
    expect(sc[0]!.body?.to).toEqual([{ identifier: '+573153249802' }])
    const log = calls.find((c) => c.url.endsWith('/rest/v1/integration_log'))!
    expect(log.body).toMatchObject({ source: 'whatsapp', level: 'info' })
    expect(JSON.stringify(log.body)).not.toContain('573153249802')
  })

  it('solo acepta los dos tipos de prueba del asesor (nunca mensajes a clientes)', async () => {
    expect((await post('whatsapp/test', { kind: 'paidCustomer' })).status).toBe(400)
    expect(calls.some((c) => c.url.startsWith('https://api.superchat.com'))).toBe(false)
  })

  it('un asesor no puede usar el diagnóstico', async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.endsWith('/rpc/app_me') ? { ...ADMIN, role: 'advisor' } : []), { status: 200 }))
    expect((await post('whatsapp/test', { kind: 'paidAdvisor' })).status).toBe(403)
  })
})

describe('ventas manuales en la hoja de Google', () => {
  const manual = (over: Record<string, unknown> = {}) => ({
    id: B1, created_at: '2026-11-03T20:00:00Z', date: '2026-11-05', source: 'manual', sale_channel: 'whatsapp', plan_name: 'Cabalgata', experience_id: 'cabalgata',
    start_time: '17:30', adults: 2, children: 0, payable_cop: 240000, net_paid_cop: 100000, holder_name: 'Ana Pérez', holder_email: '', holder_phone: '+573001234567',
    lodging: 'Hotel Decameron', booking_status: 'confirmed', ...over,
  })
  const sheetPosts = () => calls.filter((c) => c.url.startsWith('https://script.google.com') && c.method === 'POST')
  const settle = () => new Promise((r) => setTimeout(r, 20))

  it('al registrar una venta por WhatsApp se escribe su fila con producto, hora, valor con descuento, lo cobrado y el saldo', async () => {
    bookingRows = [manual()]
    const res = await post('rpc/create_manual_sale', {
      p_channel: 'whatsapp', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_product: null, p_plan: 'Cabalgata', p_date: '2026-11-05',
      p_start_time: '17:30', p_sale_date: null, p_hotel: 'Hotel Decameron', p_pax: 2, p_total: 260000, p_discount: 20000, p_deposit: 100000, p_method: 'nequi', p_notes: null, p_received_by: 'us',
    })
    expect(res.status).toBe(200)
    await settle()
    const sent = sheetPosts()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.body).toMatchObject({
      secret: 'shh', event: 'Venta por WhatsApp',
      booking: { id: B1, status: 'paid', experience_id: 'Cabalgata', slot_id: '5:30 p. m.', total_cop: 240000, amount_due_cop: 100000, balance_cop: 140000, lodging: 'Hotel Decameron', bold_payment_id: null },
    })
  })

  it('al registrar la venta, el cliente recibe la confirmación por WhatsApp (plantilla de pago confirmado) y su chat pasa al buzón web', async () => {
    vi.stubEnv('SUPERCHAT_API_KEY', 'sk_test')
    vi.stubEnv('SUPERCHAT_CHANNEL_ID', 'mc_wa_1')
    vi.stubEnv('SUPERCHAT_TPL_PAID_CUSTOMER', 'tpl_pc')
    vi.stubEnv('SUPERCHAT_WEB_INBOX_ID', 'inbox_web')
    bookingRows = [manual()]
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      if (url.includes('/rest/v1/bookings?id=eq.')) {
        const row = { id: B1, source: 'manual', experience_id: 'cabalgata', plan_name: 'Cabalgata', start_time: '17:30', date: '2026-11-05', adults: 2, children: 0, total_cop: 260000, discount_cop: 20000, amount_due_cop: 100000, holder_name: 'Ana Pérez', holder_phone: '3001234567' }
        return new Response(JSON.stringify([row]), { status: 200 })
      }
      if (url.includes('superchat')) {
        calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
        return new Response(JSON.stringify({ id: 'msg_1', conversation_id: 'cv_1' }), { status: 200 })
      }
      return base(url, init)
    })
    const res = await post('rpc/create_manual_sale', {
      p_channel: 'call', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_product: null, p_plan: 'Cabalgata', p_date: '2026-11-05',
      p_start_time: '17:30', p_sale_date: null, p_hotel: 'Hotel Decameron', p_pax: 2, p_total: 260000, p_discount: 20000, p_deposit: 100000, p_method: 'nequi', p_notes: null, p_received_by: 'us',
    })
    expect(res.status).toBe(200)
    await settle()
    const wa = calls.filter((c) => c.url.includes('superchat') && c.method === 'POST')
    expect(wa).toHaveLength(1)
    expect(JSON.stringify(wa[0]!.body)).toContain('+573001234567')
    expect(JSON.stringify(wa[0]!.body)).toContain('tpl_pc')
    const patch = calls.find((c) => c.url.includes('/conversations/cv_1') && c.method === 'PATCH')
    expect(patch?.body).toMatchObject({ inbox_id: 'inbox_web' })
  })

  it('una venta manual SIN ABONO (paga al guía) usa su propia plantilla: el valor a pagar, sin «Pagaste hoy $0»', async () => {
    vi.stubEnv('SUPERCHAT_API_KEY', 'sk_test')
    vi.stubEnv('SUPERCHAT_CHANNEL_ID', 'mc_wa_1')
    vi.stubEnv('SUPERCHAT_TPL_PAID_CUSTOMER', 'tpl_pc')
    vi.stubEnv('SUPERCHAT_TPL_ONSITE_CUSTOMER', 'tpl_sitio')
    bookingRows = [manual()]
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      if (url.includes('/rest/v1/bookings?id=eq.')) return new Response(JSON.stringify([{ id: B1, source: 'manual', total_cop: 260000, discount_cop: 0, amount_due_cop: 0, holder_name: 'Ana Pérez', holder_phone: '3001234567', adults: 2, children: 0, date: '2026-11-05', experience_id: 'cabalgata' }]), { status: 200 })
      // La plantilla de venta sin abono se lee para saber cuántas variables lleva (5).
      if (url.includes('superchat') && url.includes('/templates/tpl_sitio')) return new Response(JSON.stringify({ id: 'tpl_sitio', status: 'approved', content: { variables: [1, 2, 3, 4, 5].map((position) => ({ position })) } }), { status: 200 })
      if (url.includes('superchat')) {
        calls.push({ url, method: init.method ?? 'GET', headers: {}, body: init.body ? JSON.parse(init.body) : undefined })
        return new Response(JSON.stringify({ id: 'msg_1', conversation_id: 'cv_1', labels: [] }), { status: 200 })
      }
      return base(url, init)
    })
    await post('rpc/create_manual_sale', {
      p_channel: 'call', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_product: null, p_plan: 'Cabalgata', p_date: '2026-11-05',
      p_start_time: '17:30', p_sale_date: null, p_hotel: null, p_pax: 2, p_total: 260000, p_discount: 0, p_deposit: 0, p_method: null, p_notes: null, p_received_by: 'us',
    })
    await settle()
    const wa = calls.filter((c) => c.url.endsWith('/messages') && c.method === 'POST')
    expect(wa).toHaveLength(1)
    const content = (wa[0]!.body as { content: { template_id: string; variables: { value: string }[] } }).content
    expect(content.template_id).toBe('tpl_sitio')
    expect(content.variables.map((v) => v.value).slice(3)).toEqual(['2 adultos', '$260.000'])
  })

  it('al aprobar un pago de una venta manual se actualiza la fila; una venta cancelada sale sin saldo por cobrar', async () => {
    bookingRows = [manual({ booking_status: 'cancelled', sale_channel: 'call' })]
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      if (url.includes('/rest/v1/payments?id=eq.')) return new Response(JSON.stringify([{ booking_id: B1 }]), { status: 200 })
      return base(url, init)
    })
    const res = await post('rpc/verify_payment', { p_id: B2, p_approve: true })
    expect(res.status).toBe(200)
    await settle()
    const sent = sheetPosts()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.body).toMatchObject({ event: 'Venta por llamada · cancelada', booking: { status: 'refunded', balance_cop: 0 } })
  })

  it('aprobar un pago revisa si la venta quedó cerrada (pago recibido); rechazarlo, no', async () => {
    const claims: unknown[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      if (url.endsWith('/rpc/claim_payment_received')) {
        claims.push(JSON.parse(init.body ?? '{}'))
        return new Response('null', { status: 200 })
      }
      if (url.includes('/rest/v1/payments?id=eq.')) return new Response(JSON.stringify([{ booking_id: B1 }]), { status: 200 })
      return base(url, init)
    })
    await post('rpc/verify_payment', { p_id: B2, p_approve: false, p_comment: 'No llegó' })
    await settle()
    expect(claims).toHaveLength(0)
    await post('rpc/verify_payment', { p_id: B2, p_approve: true })
    await settle()
    expect(claims).toEqual([{ p_payment: B2 }])
  })

  it('la respuesta a «¿le enviamos el mensaje al cliente?» no llega a la base; «Sí» cierra aunque la reserva sea vieja', async () => {
    const claims: unknown[] = []
    const verifies: unknown[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      if (url.endsWith('/rpc/claim_payment_received')) { claims.push(JSON.parse(init.body ?? '{}')); return new Response('null', { status: 200 }) }
      if (url.endsWith('/rest/v1/rpc/verify_payment')) verifies.push(JSON.parse(init.body ?? '{}'))
      if (url.includes('/rest/v1/payments?id=eq.')) return new Response(JSON.stringify([{ booking_id: B1 }]), { status: 200 })
      return base(url, init)
    })
    expect((await post('rpc/verify_payment', { p_id: B2, p_approve: true, p_notify: true })).status).toBe(200)
    await settle()
    expect(verifies).toEqual([{ p_id: B2, p_approve: true }])
    expect(claims).toEqual([{ p_payment: B2, p_any_date: true }])
    await post('rpc/verify_payment', { p_id: B2, p_approve: true, p_notify: false })
    await settle()
    expect(verifies).toEqual([{ p_id: B2, p_approve: true }, { p_id: B2, p_approve: true }])
    expect(claims).toEqual([{ p_payment: B2, p_any_date: true }, { p_payment: B2 }])
  })

  it('una reserva de la web no se toca por esta vía (ya tiene su propio respaldo)', async () => {
    bookingRows = [manual({ source: 'web' })]
    await post('rpc/admin_update_booking', { p_id: B1, p_patch: { notes: 'x' }, p_reason: 'nota' })
    await settle()
    expect(sheetPosts()).toHaveLength(0)
  })
})

describe('Confirmar a mano un pago de Bold que no avisó', () => {
  const PENDING = {
    id: B1, created_at: '2026-11-06T22:32:00Z', status: 'pending_payment', experience_id: 'cabalgata', date: '2026-11-07', slot_id: 'afternoon', duration_id: 'h1',
    adults: 2, children: 0, total_cop: 260000, amount_due_cop: 52000, lang: 'es', holder_name: 'Alvaro Rodriguez', holder_email: 'a@x.co', holder_phone: '+573001234567',
    lodging: 'Hotel Sol', bold_link_id: 'LNK_TEST', bold_payment_url: 'https://checkout.bold.co/payment/LNK_TEST', bold_payment_id: null, paid_at: null,
  }
  let current: Record<string, unknown> | null
  let patchResult: 'applied' | 'lost-race'

  beforeEach(() => {
    current = { ...PENDING }
    patchResult = 'applied'
    for (const [k, v] of Object.entries({
      SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'mc1', ADVISOR_WHATSAPP: '+573153249802', SUPERCHAT_TPL_PAID_CUSTOMER: 'tpl_pc', SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pa',
    })) vi.stubEnv(k, v)
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
      const method = init.method ?? 'GET'
      const record = () => calls.push({ url, method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
      if (url.includes(`/rest/v1/bookings?id=eq.${B1}&select=*`)) { record(); return new Response(JSON.stringify(current ? [current] : []), { status: 200 }) }
      if (url.includes(`/rest/v1/bookings?id=eq.${B1}&status=in.(pending_payment,expired,payment_failed)`) && method === 'PATCH') {
        record()
        const ok = patchResult === 'applied' && current && ['pending_payment', 'expired', 'payment_failed'].includes(String(current.status))
        return new Response(JSON.stringify(ok ? [{ ...current, ...JSON.parse(init.body!) }] : []), { status: 200 })
      }
      if (url.includes('/rest/v1/payments?booking_id=') && method === 'PATCH') { record(); return new Response('', { status: 204 }) }
      if (url.startsWith('https://api.superchat.com')) { record(); return new Response(JSON.stringify({ conversation_id: 'cv1', id: 'm1' }), { status: 200 }) }
      return base(url, init as RequestInit)
    })
  })

  const bookingPatches = () => calls.filter((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/bookings?'))
  const superchat = () => calls.filter((c) => c.url.startsWith('https://api.superchat.com') && c.url.endsWith('/messages'))

  it('la deja pagada, anota quién y por qué, y envía el WhatsApp al cliente y el aviso al asesor', async () => {
    const res = await post('bookings/confirm-online', { booking_id: B1, reason: 'Bold aprobó y el aviso no llegó', bold_payment_id: 'PAY123' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, status: 'paid', whatsapp: [{ kind: 'paidCustomer', ok: true }, { kind: 'paidAdvisor', ok: true }] })
    const patch = bookingPatches()
    expect(patch).toHaveLength(1)
    expect(patch[0]!.body).toMatchObject({ status: 'paid', bold_payment_id: 'PAY123' })
    expect(typeof patch[0]!.body?.paid_at).toBe('string')
    expect(superchat().map((c) => c.body?.to)).toEqual([[{ identifier: '+573001234567' }], [{ identifier: '+573153249802' }]])
    const payment = calls.find((c) => c.url.includes('/rest/v1/payments?booking_id=') && c.method === 'PATCH')!
    expect(payment.body).toMatchObject({ verification_result: 'confirmado_a_mano' })
    expect(String(payment.body?.note)).toContain('Confirmado a mano por Admin')
    await new Promise((r) => setTimeout(r, 20))
    const log = calls.filter((c) => c.url.endsWith('/rest/v1/integration_log')).map((c) => c.body)
    expect(log).toContainEqual(expect.objectContaining({ source: 'bold', level: 'warning', booking_id: B1 }))
  })

  it('también se puede confirmar una reserva cuyo primer intento de pago fue rechazado (el link de Bold se reintenta)', async () => {
    current = { ...PENDING, status: 'payment_failed' }
    const res = await post('bookings/confirm-online', { booking_id: B1, reason: 'Bold aprobó el segundo intento' })
    expect(res.status).toBe(200)
    expect(bookingPatches()).toHaveLength(1)
  })

  it('si ya está pagada (p. ej. el aviso de Bold llegó antes) no hace nada ni envía mensajes de nuevo', async () => {
    current = { ...PENDING, status: 'paid', paid_at: '2026-11-06T22:40:00Z' }
    const res = await post('bookings/confirm-online', { booking_id: B1, reason: 'Bold aprobó' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'already_paid' })
    expect(bookingPatches()).toHaveLength(0)
    expect(superchat()).toHaveLength(0)
  })

  it('si el aviso de Bold la pagó justo entre la lectura y la escritura, tampoco envía nada (la escritura es condicional)', async () => {
    patchResult = 'lost-race'
    const res = await post('bookings/confirm-online', { booking_id: B1, reason: 'Bold aprobó' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'already_paid' })
    expect(bookingPatches()[0]!.url).toContain('status=in.(pending_payment,expired,payment_failed)')
    expect(superchat()).toHaveLength(0)
  })

  it('exige motivo, un id válido y una reserva que exista; rechazada o reembolsada no se confirman', async () => {
    expect((await post('bookings/confirm-online', { booking_id: B1, reason: ' ' })).status).toBe(400)
    expect((await post('bookings/confirm-online', { booking_id: 'no-es-un-id', reason: 'Bold aprobó' })).status).toBe(400)
    current = null
    expect((await post('bookings/confirm-online', { booking_id: B1, reason: 'Bold aprobó' })).status).toBe(404)
    current = { ...PENDING, status: 'refunded' }
    const res = await post('bookings/confirm-online', { booking_id: B1, reason: 'Bold aprobó' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'not_confirmable' })
    expect(bookingPatches()).toHaveLength(0)
  })

  it('solo el administrador: un asesor recibe 403 y no se toca nada', async () => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (url.endsWith('/rpc/app_me') ? new Response(JSON.stringify({ ...ADMIN, role: 'advisor' }), { status: 200 }) : base(url, init)))
    expect((await post('bookings/confirm-online', { booking_id: B1, reason: 'Bold aprobó' })).status).toBe(403)
    expect(bookingPatches()).toHaveLength(0)
    expect(superchat()).toHaveLength(0)
  })
})
