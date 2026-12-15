// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CrabyCtx, briefingData } from './_lib/craby.js'
import { buildActionTools, confirmAction } from './_lib/crabyActions.js'
import { OPS, opsFor } from './_lib/crabyOps.js'
import { RPC } from './_lib/admin/handlers.js'
import { todayInColombia } from './_lib/validate.js'
import { addDaysISO } from '../src/lib/dates.js'
import type { Session } from './_lib/admin/session.js'

/**
 * Cometa · Etapa 3: cambios en TODO el panel. Cometa prepara una operación de una lista cerrada (cada una es una función que el panel ya usa),
 * se revisan sus datos y que el registro esté a la vista de quien pregunta, la tarjeta la arma el servidor y, al confirmar, se ejecuta por
 * la MISMA puerta del panel (callRpc) con la sesión de quien confirma. Más las tareas.
 */

const SB = 'https://x.supabase.co'
const BK = 'b0000000-0000-4000-8000-000000000001'
const QID = 'b0000000-0000-4000-8000-0000000000q1'.replace('q1', 'a1')
const TK = 'b0000000-0000-4000-8000-0000000000c1'
const AID = 'b0000000-0000-4000-8000-0000000000d1'
const NEW = 'b0000000-0000-4000-8000-0000000000e1'
const PAR = 'b0000000-0000-4000-8000-0000000000f1'
const PEDRO = 'b0000000-0000-4000-8000-0000000000b3'
const advisor = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const admin = { token: 'jwt-admin', me: { id: 'u1', role: 'admin', full_name: 'Jaider Sánchez', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const today = todayInColombia()

let sb: { url: string; method: string; body?: Record<string, unknown>; auth?: string }[]
let booking: Record<string, unknown> | null
let claimed: Record<string, unknown>
let rpcFails: Record<string, string>
let rpcResult: Record<string, unknown>

beforeEach(() => {
  sb = []
  rpcFails = {}
  rpcResult = {}
  booking = { holder_name: 'Ana Pérez', plan_name: 'Parasail', experience_id: 'parasail', date: addDaysISO(today, 1), start_time: '07:00:00' }
  claimed = {}
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = decodeURIComponent(String(url))
    sb.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined, auth: new Headers(init.headers).get('authorization') ?? undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    const rpc = /\/rpc\/([a-z_]+)$/.exec(u)?.[1]
    if (rpc && rpcFails[rpc]) return ok({ message: rpcFails[rpc] }, 400)
    if (rpc === 'craby_action_propose') return ok({ id: AID, expires_at: '2026-11-19T16:15:00Z', reused: false })
    if (rpc === 'craby_action_claim') return ok(claimed)
    if (rpc === 'craby_action_finish') return new Response(null, { status: 204 })
    if (rpc === 'crm_team') return ok([{ id: PEDRO, name: 'Pedro Asesor' }, { id: 'b0000000-0000-4000-8000-0000000000u2'.replace('u2', 'b2'), name: 'Laura Asesora' }])
    if (rpc === 'ai_status') return ok({ enabled: true, daily_limit: 40, used_today: 3 })
    if (rpc === 'craby_tasks_list') return ok(rpcResult.craby_tasks_list ?? { open: 0, due: 0, late: 0, today, rows: [] })
    if (rpc) return ok(rpcResult[rpc] ?? null)
    if (u.includes('/rest/v1/ops_bookings?id=eq.')) return ok(u.includes(BK) && booking ? [booking] : [])
    if (u.includes('/rest/v1/bookings?id=eq.')) return ok([])
    if (u.includes('/rest/v1/sale_products?')) return ok([{ id: PAR, name: 'Parasail al atardecer', price_cop: 130000, experience_id: 'parasail' }, { id: 'b0000000-0000-4000-8000-0000000000f2', name: 'Tour Islas del Rosario', price_cop: 160000, experience_id: null }])
    if (u.includes('/rest/v1/quotes?id=eq.')) return ok(u.includes(QID) ? [{ number: 12, first_name: 'Luis', last_name: 'Paz', status: 'open', total_cop: 300000, channel: 'whatsapp', phone: '3005000002', valid_until: addDaysISO(today, 3), deposit_cop: null, notes: null, message: null, document: null, email: null, wa_username: null, wa_handle_id: null }] : [])
    if (u.includes('/rest/v1/quote_items?')) return ok([{ product_id: PAR, name: 'Parasail al atardecer', date: addDaysISO(today, 2), adults: 2, children: 0, infants: 0, per_person: true, unit_price_cop: 130000, discount_cop: 0, start_time: null, description: null, photo_url: null }])
    if (u.includes('/rest/v1/craby_tasks?id=eq.')) return ok(u.includes(TK) ? [{ text: 'Llamar a Ana', due_date: today }] : [])
    if (u.includes('/rest/v1/ops_bookings?date=eq.')) return ok([])
    return ok([], 200)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

type Tool = { name: string; run: (input: Record<string, unknown>) => Promise<string>; input_schema: { properties: { operation: { enum: string[] } } }; description: string }
const change = async (s: Session, operation: string, args: Record<string, unknown>) => {
  const ctx = new CrabyCtx(s, Date.now() + 30_000)
  const tool = (buildActionTools(ctx) as unknown as Tool[]).find((t) => t.name === 'prepare_change')!
  const out = await tool.run({ operation, args })
  return { out, ctx }
}
const proposed = () => sb.filter((c) => c.url.endsWith('/rpc/craby_action_propose')).map((c) => c.body!)
const rpcCalls = (name: string) => sb.filter((c) => c.url.endsWith(`/rpc/${name}`))

describe('el catálogo: solo funciones del panel, y según el rol', () => {
  it('cada operación es una función que el panel ya permite, con sus mismos datos y todos sus obligatorios', () => {
    for (const [name, def] of Object.entries(OPS)) {
      const rpc = RPC[def.rpc]
      expect(rpc, `${name} → ${def.rpc}`).toBeDefined()
      for (const k of Object.keys(def.args)) expect(Object.keys(rpc!.args), `${name}.${k}`).toContain(k)
      for (const r of rpc!.required) expect(Object.keys(def.args), `${name} necesita ${r}`).toContain(r)
      if (def.target) expect(Object.keys(def.args)).toContain(def.target.arg)
    }
  })

  it('fuera de la lista, a propósito: usuarios y roles, borrar en bloque, cierres contables', () => {
    const rpcs = Object.values(OPS).map((d) => d.rpc)
    for (const x of ['admin_delete_booking_leads', 'admin_delete_customer', 'approve_closing', 'authorize_period_correction', 'close_commissions', 'admin_set_staff_level', 'admin_set_staff_products'])
      expect(rpcs).not.toContain(x)
  })

  it('el asesor: vender, novedades, asistencia, abonos, cotizaciones, potenciales y tareas; NO cambiar o cancelar directo, cupos ni ajustes', () => {
    const names = opsFor(advisor).map(([n]) => n)
    expect(names).toEqual(expect.arrayContaining(['new_sale', 'request_booking_change', 'set_attendance', 'report_payment', 'save_quote', 'sell_quote', 'update_prospect', 'add_task', 'complete_task']))
    for (const x of ['update_booking', 'cancel_booking', 'decide_change', 'verify_payment', 'register_refund', 'set_capacity', 'save_sales_guide', 'save_product', 'pay_settlement'])
      expect(names).not.toContain(x)
  })

  it('el administrador: todo el catálogo', () => {
    expect(opsFor(admin).map(([n]) => n).sort()).toEqual(Object.keys(OPS).sort())
  })

  it('la herramienta lleva el catálogo de esa persona (con los obligatorios marcados)', () => {
    const ctx = new CrabyCtx(advisor, Date.now() + 30_000)
    const tool = (buildActionTools(ctx) as unknown as Tool[]).find((t) => t.name === 'prepare_change')!
    expect(tool.input_schema.properties.operation.enum).not.toContain('cancel_booking')
    expect(tool.description).toContain('- set_attendance [Reservas] Marcar asistencia.')
    expect(tool.description).toContain('p_first_name* (nombre del cliente)')
    expect(tool.description).toContain('p_channel (whatsapp (por defecto) | call)')
    expect(tool.description).not.toContain('save_sales_guide')
  })
})

describe('prepare_change: queda PREPARADA, con la tarjeta que arma el servidor', () => {
  it('«Ana llegó»: el registro se busca con la sesión de quien pregunta y nada se hace en el panel', async () => {
    const { out, ctx } = await change(advisor, 'set_attendance', { p_id: BK, p_status: 'attended' })
    expect(proposed()).toEqual([{ p_kind: 'platform_op', p_target: BK, p_params: { op: 'set_attendance', args: { p_id: BK, p_status: 'attended' } }, p_summary: expect.stringMatching(/^Marcar asistencia: Ana Pérez · Parasail · \S+ \d+ \S+ 07:00$/), p_channel: 'panel' }])
    expect(sb.find((c) => c.url.includes('/ops_bookings?id=eq.'))!.auth).toBe('Bearer jwt-asesor')
    expect(rpcCalls('set_attendance')).toHaveLength(0)
    expect(ctx.actions).toEqual([expect.objectContaining({ id: AID, kind: 'platform_op', details: ['Asistencia: Llegó'], confirm: 'Confirmar', tone: 'normal' })])
    expect(out).toContain('Acción PREPARADA, todavía NO hecha')
    expect(out).toContain('Asistencia: Llegó')
  })

  it('una reserva que no está a su vista no se prepara', async () => {
    booking = null
    const { out } = await change(advisor, 'report_payment', { p_booking: BK, p_amount: 50000, p_method: 'nequi' })
    expect(out).toContain('no existe o no está a la vista')
    expect(proposed()).toHaveLength(0)
  })

  it('no le cree al modelo: operación que no puede hacer, dato que no existe, tipo equivocado y obligatorios', async () => {
    expect((await change(advisor, 'cancel_booking', { p_id: BK, p_reason: 'El cliente no viene' })).out).toContain('esta persona no la puede hacer')
    expect((await change(advisor, 'set_attendance', { p_id: BK, p_status: 'attended', p_hack: 1 })).out).toContain('p_hack no es un dato de set_attendance')
    expect((await change(advisor, 'report_payment', { p_booking: BK, p_amount: 'mucho', p_method: 'nequi' })).out).toContain('p_amount debe ser un número entero')
    expect((await change(advisor, 'report_payment', { p_booking: BK, p_amount: 50000 })).out).toContain('Faltan datos: p_method')
    expect((await change(advisor, 'set_attendance', { p_id: 'no-es-id', p_status: 'attended' })).out).toContain('p_id debe ser un id')
    expect(proposed()).toHaveLength(0)
  })

  it('venta nueva: el producto por su nombre, total = precio × personas y la tarjeta con todo', async () => {
    const date = addDaysISO(today, 3)
    const { ctx } = await change(advisor, 'new_sale', { p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_product: 'parasail', p_date: date, p_start_time: '17:00', p_adults: 2, p_children: 1, p_deposit: 100000, p_method: 'nequi' })
    const p = proposed()[0]!
    expect(p.p_target).toBeNull()
    expect(p.p_params).toEqual({ op: 'new_sale', args: {
      p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_product: PAR, p_plan: 'Parasail al atardecer', p_date: date, p_start_time: '17:00', p_adults: 2, p_children: 1, p_infants: 0,
      p_pax: 3, p_total: 390000, p_discount: 0, p_deposit: 100000, p_method: 'nequi', p_hotel: null, p_channel: 'whatsapp',
    } })
    expect(p.p_summary).toBe('Registrar una venta nueva')
    const d = ctx.actions[0]!.details
    expect(d[0]).toBe('Cliente: Ana Pérez · 3001234567')
    expect(d[1]).toMatch(/^Parasail al atardecer · \S+ \d+ \S+ 17:00$/)
    expect(d[2]).toBe('Personas: 2 adultos, 1 niño')
    expect(d[3]).toMatch(/^Total: \$\s?390\.000$/)
    expect(d[4]).toMatch(/^Abono: \$\s?100\.000 · nequi · saldo \$\s?290\.000$/)
    // Parasail no lleva hospedaje ni recogida: la tarjeta no habla de hotel.
    expect(d.some((line) => /hotel/i.test(line))).toBe(false)
    expect(d[d.length - 1]).toBe('Por WhatsApp · al confirmar le sale al cliente la confirmación por WhatsApp')
    expect(ctx.actions[0]!.confirm).toBe('Registrar venta')
    // Si aún llega un hotel, no es un dato de la venta.
    const { out } = await change(advisor, 'new_sale', { p_first_name: 'Ana', p_phone: '3001234567', p_product: 'parasail', p_date: date, p_adults: 2, p_hotel: 'Decameron' })
    expect(out).toContain('p_hotel no es un dato de new_sale')
    expect(proposed()).toHaveLength(1)
  })

  it('un producto que no existe: dice cuáles hay', async () => {
    const { out } = await change(advisor, 'new_sale', { p_first_name: 'Ana', p_phone: '3001234567', p_product: 'buceo', p_date: addDaysISO(today, 3), p_adults: 2 })
    expect(out).toContain('No hay un producto activo con ese nombre. El catálogo: Parasail al atardecer, Tour Islas del Rosario')
  })

  it('cambiar una cotización: parte de lo que tiene y cambia solo lo que se manda', async () => {
    const until = addDaysISO(today, 10)
    await change(advisor, 'save_quote', { p_id: QID, p_data: { valid_until: until } })
    const args = (proposed()[0]!.p_params as { args: Record<string, unknown> }).args
    expect(args.p_id).toBe(QID)
    expect(args.p_data).toEqual(expect.objectContaining({ first_name: 'Luis', last_name: 'Paz', phone: '3005000002', valid_until: until, items: [expect.objectContaining({ product_id: PAR, adults: 2, unit_price_cop: 130000 })] }))
    expect(args.p_data).not.toHaveProperty('status')
    expect(args.p_data).not.toHaveProperty('hotel')
    expect(proposed()[0]!.p_summary).toMatch(/^Crear o cambiar una cotización: COT-0012 · Luis Paz/)
  })

  it('cotización nueva con productos por su nombre (precio del catálogo)', async () => {
    await change(advisor, 'save_quote', { p_data: { first_name: 'Eva', phone: '3009998888', valid_until: addDaysISO(today, 5), items: [{ product: 'islas', adults: 2, date: addDaysISO(today, 4) }] } })
    const args = (proposed()[0]!.p_params as { args: Record<string, unknown> }).args
    expect(args.p_id).toBeNull()
    expect((args.p_data as { items: unknown[] }).items).toEqual([{ product_id: 'b0000000-0000-4000-8000-0000000000f2', name: 'Tour Islas del Rosario', unit_price_cop: 160000, adults: 2, date: addDaysISO(today, 4) }])
  })

  it('el administrador le asigna una tarea a Pedro por su nombre', async () => {
    const { ctx } = await change(admin, 'add_task', { p_text: 'Confirmar la hora de Ana', p_due: today, p_user: 'pedro', p_booking: BK })
    expect(proposed()[0]!.p_params).toEqual({ op: 'add_task', args: { p_text: 'Confirmar la hora de Ana', p_due: today, p_user: PEDRO, p_booking: BK, p_prospect: null } })
    expect(ctx.actions[0]!.details[0]).toBe('Tarea: Confirmar la hora de Ana')
  })

  it('la guía de ventas conserva el encendido y el tope del día', async () => {
    await change(admin, 'save_sales_guide', { p_guide: 'Cierra con urgencia amable.' })
    expect((proposed()[0]!.p_params as { args: unknown }).args).toEqual({ p_guide: 'Cierra con urgencia amable.', p_enabled: true, p_daily_limit: 40 })
  })

  it('cancelar una reserva sale en rojo, con su botón', async () => {
    const { ctx } = await change(admin, 'cancel_booking', { p_id: BK, p_reason: 'El cliente canceló el viaje' })
    expect(ctx.actions[0]).toEqual(expect.objectContaining({ tone: 'danger', confirm: 'Cancelar la reserva', details: ['Motivo: El cliente canceló el viaje'] }))
  })
})

describe('confirmar: la MISMA puerta del panel y la sesión de quien confirma', () => {
  it('venta nueva: llama create_manual_sale con la sesión, responde con la reserva y queda anotado', async () => {
    const args = { p_channel: 'whatsapp', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_product: PAR, p_plan: 'Parasail al atardecer', p_date: addDaysISO(today, 3), p_pax: 2, p_adults: 2, p_children: 0, p_total: 260000, p_discount: 0, p_deposit: 0 }
    claimed = { id: AID, kind: 'platform_op', target_id: null, params: { op: 'new_sale', args }, summary: 'Registrar una venta nueva' }
    rpcResult.create_manual_sale = NEW
    const { outcome } = await confirmAction(advisor, AID)
    const call = rpcCalls('create_manual_sale')
    expect(call).toHaveLength(1)
    expect(call[0]!.auth).toBe('Bearer jwt-asesor')
    expect(call[0]!.body).toEqual(args)
    expect(outcome).toEqual({ message: 'Venta registrada: reserva B0000000. Al cliente le sale la confirmación por WhatsApp.', open: { label: 'Abrir la reserva', href: `#/admin/consulta/${NEW}` } })
    expect(rpcCalls('craby_action_finish')[0]!.body).toEqual({ p_id: AID, p_ok: true, p_result: outcome, p_error: null })
  })

  it('si la base dice que no (p. ej. sin cupo), falla y queda anotada como fallida', async () => {
    claimed = { id: AID, kind: 'platform_op', target_id: BK, params: { op: 'set_attendance', args: { p_id: BK, p_status: 'attended' } }, summary: 'x' }
    rpcFails.set_attendance = 'activity_not_started'
    await expect(confirmAction(advisor, AID)).rejects.toMatchObject({ code: 'activity_not_started' })
    expect(rpcCalls('craby_action_finish')[0]!.body).toEqual({ p_id: AID, p_ok: false, p_result: null, p_error: 'activity_not_started' })
  })

  it('una acción armada a mano con una operación que no existe no hace nada', async () => {
    claimed = { id: AID, kind: 'platform_op', target_id: null, params: { op: 'admin_delete_booking_leads', args: { p_ids: [BK], p_reason: 'x', p_confirm: 'BORRAR' } }, summary: 'x' }
    await expect(confirmAction(admin, AID)).rejects.toMatchObject({ code: 'unknown_operation' })
    expect(rpcCalls('admin_delete_booking_leads')).toHaveLength(0)
  })

  it('una del administrador que un asesor arme a mano: el panel la frena por el rol', async () => {
    claimed = { id: AID, kind: 'platform_op', target_id: BK, params: { op: 'cancel_booking', args: { p_id: BK, p_reason: 'No viene' } }, summary: 'x' }
    await expect(confirmAction(advisor, AID)).rejects.toMatchObject({ code: 'forbidden' })
    expect(rpcCalls('admin_cancel_booking')).toHaveLength(0)
  })

  it('con datos que el panel no acepta, tampoco', async () => {
    claimed = { id: AID, kind: 'platform_op', target_id: BK, params: { op: 'set_attendance', args: { p_id: BK, p_status: 'attended', p_extra: 1 } }, summary: 'x' }
    await expect(confirmAction(advisor, AID)).rejects.toMatchObject({ code: 'invalid_data' })
    expect(rpcCalls('set_attendance')).toHaveLength(0)
  })
})

describe('tareas', () => {
  it('get_tasks: las pendientes con su id, fecha y lo ligado', async () => {
    rpcResult.craby_tasks_list = { open: 2, due: 1, late: 1, today, rows: [
      { id: TK, text: 'Llamar a Ana para cobrar', due_date: addDaysISO(today, -1), user_id: 'u2', created_by: 'u1', created_by_name: 'Jaider Sánchez', booking_id: BK, booking_label: `Ana Pérez · ${today}`, prospect_id: null, prospect_label: null, done_at: null },
    ] }
    const ctx = new CrabyCtx(advisor, Date.now() + 30_000)
    const tool = (buildActionTools(ctx) as unknown as Tool[]).find((t) => t.name === 'get_tasks')!
    const out = await tool.run({})
    expect(out).toContain('2 pendientes (1 para hoy o antes, 1 atrasadas)')
    expect(out).toContain(`id ${TK} · 🔴 atrasada`)
    expect(out).toContain('la creó Jaider Sánchez')
    expect(out).toContain(`reserva Ana Pérez · ${today} (id ${BK})`)
    expect(rpcCalls('craby_tasks_list')[0]!.body).toEqual({ p_scope: 'mine', p_include_done: false })
    expect(await tool.run({ team: true })).toContain('Las tareas del equipo son del administrador')
  })

  it('marcar hecha: busca la tarea y por defecto la marca hecha', async () => {
    const { ctx } = await change(advisor, 'complete_task', { p_id: TK })
    expect(proposed()[0]!.p_params).toEqual({ op: 'complete_task', args: { p_id: TK, p_done: true } })
    expect(ctx.actions[0]!.summary).toMatch(/^Marcar una tarea hecha \(o pendiente otra vez\): «Llamar a Ana»/)
  })

  it('el resumen del día cuenta las tareas (y las atrasadas van primero, en rojo)', async () => {
    rpcResult.craby_tasks_list = { open: 4, due: 3, late: 1, today, rows: [] }
    const b = await briefingData(advisor)
    expect(b.alerts.slice(0, 1)).toEqual([expect.objectContaining({ id: 'tasks_late', tone: 'danger', text: '1 tarea atrasada' })])
    expect(b.alerts).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'tasks', text: '2 tareas para hoy' })]))
    expect(b.pending).toBe(3)
  })
})
