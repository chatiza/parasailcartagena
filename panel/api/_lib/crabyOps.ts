import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema'
import { ApiError } from './http.js'
import { isUuid } from './admin/lists.js'
import { RPC, callRpc, coerce, type ArgType } from './admin/handlers.js'
import type { Session } from './admin/session.js'
import { userRest, userRpc } from './admin/supabase.js'
import { money } from './aiAssist.js'
import { ToolInputError, day, need, type CrabyCtx } from './craby.js'

/**
 * Copiloto · Etapa 3: CAMBIOS EN TODO EL PANEL, con confirmación.
 *
 * Una lista CERRADA de operaciones del panel (reservas, abonos, novedades, cotizaciones, potenciales, tareas, cupos, anuncios,
 * metas, comisiones, proveedores, productos, referidos y ajustes). Cada una es una función que el panel YA usa (`RPC` en handlers.ts):
 *  · Copiloto la prepara con `prepare_change`: se revisan sus datos (los mismos tipos del panel), el registro tiene que estar a la vista de
 *    quien pregunta y el resumen de la tarjeta lo arma ESTE servidor con los datos reales (no el texto de la IA).
 *  · Nada se hace hasta «Confirmar». Al confirmar se ejecuta con `callRpc`, la misma puerta del panel: la misma lista permitida, el mismo
 *    rol, la misma sesión, los mismos efectos (hoja de Google, WhatsApp al cliente, Auditoría) y la base vuelve a revisar todo.
 *  · Fuera de la lista (a propósito): usuarios, roles y contraseñas; borrar en bloque; cierres contables; llaves e integraciones.
 */

type Args = Record<string, unknown>
type Tone = 'normal' | 'send' | 'danger'
type Show = 'text' | 'money' | 'date' | 'bool' | 'pct' | 'hide'
type Entity = 'booking' | 'quote' | 'prospect' | 'payment' | 'change' | 'lead' | 'product' | 'task' | 'review'

interface ArgDoc { label: string; help: string; show?: Show; values?: Record<string, string>; zero?: boolean }
export interface OpDef {
  /** La función del panel (`RPC` en handlers.ts). */
  rpc: string
  area: string
  title: string
  help?: string
  args: Record<string, ArgDoc>
  /** El registro que cambia (se busca con la sesión de quien pregunta: si no lo ve, no se prepara). */
  target?: { arg: string; entity: Entity }
  tone?: Tone
  confirm?: string
  /** Completa o traduce datos antes de revisarlos (un producto por su nombre, la persona por su nombre, valores de siempre). */
  fill?: (c: CrabyCtx, a: Args) => Promise<void>
  /** Los obligatorios que `fill` completa solo (en el catálogo no salen como obligatorios). */
  auto?: string[]
  /** Los renglones de la tarjeta, si esta operación los arma a su manera (si no, uno por dato). */
  card?: (a: Args) => string[]
  /** Lo que se le dice a la persona cuando el panel responde que salió. */
  done: string | ((a: Args, result: unknown) => string)
}

const A = (label: string, help: string, show: Show = 'text', values?: Record<string, string>): ArgDoc => ({ label, help, show, ...(values ? { values } : {}) })
/** Los valores internos, en palabras (para la tarjeta). */
const RECEIVED = { us: 'Parasail Cartagena', provider: 'El proveedor (Marine Parasail)', owner: 'Dueño de la embarcación' }
const CHANNEL = { whatsapp: 'WhatsApp', call: 'Llamada' }
const ATTENDANCE = { attended: 'Llegó', no_show: 'No llegó', incident: 'Incidente', pending: 'Por llegar' }
const REASON = A('Motivo', 'por qué (mínimo 3 letras; queda en la Auditoría)')
const short = (iso: unknown): string => day(iso).split(' (')[0]!
const code8 = (v: unknown): string => (typeof v === 'string' && isUuid(v) ? v.slice(0, 8).toUpperCase() : '')
const plain = (x: string): string => x.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
const clip = (v: unknown, n = 80): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')
const METHODS = 'efectivo | transferencia | nequi | datafono | otro'

/* ============================== Ayudas para completar datos ============================== */

interface ProductRow { id: string; name: string; price_cop: number; experience_id: string | null }
async function products(c: CrabyCtx): Promise<ProductRow[]> {
  return (await userRest<ProductRow[]>(c.session.token, 'sale_products?active=eq.true&select=id,name,price_cop,experience_id&order=sort.asc,name.asc&limit=80')).data
}
/** Un producto del catálogo por su id o por su nombre (o parte de él). */
async function productOf(c: CrabyCtx, v: unknown): Promise<ProductRow> {
  const list = await products(c)
  if (typeof v === 'string' && isUuid(v)) {
    const p = list.find((x) => x.id === v)
    need(p, 'Ese producto no existe o no está activo.')
    return p!
  }
  const q = plain(clip(v, 80))
  need(q.length >= 2, 'Escribe el nombre del producto.')
  const hits = list.filter((x) => plain(x.name) === q).length ? list.filter((x) => plain(x.name) === q) : list.filter((x) => plain(x.name).includes(q) || (x.experience_id ?? '') === q)
  need(hits.length === 1, hits.length ? `Hay varios productos con ese nombre: ${hits.map((h) => h.name).join(', ')}. ¿Cuál?` : `No hay un producto activo con ese nombre. El catálogo: ${list.map((h) => h.name).join(', ')}.`)
  return hits[0]!
}
/** Una persona del equipo comercial por su id o su nombre. */
async function memberOf(c: CrabyCtx, v: unknown): Promise<{ id: string; name: string }> {
  const team = await userRpc<{ id: string; name: string }[]>(c.session.token, 'crm_team')
  if (typeof v === 'string' && isUuid(v)) {
    const m = team.find((x) => x.id === v)
    need(m, 'Esa persona no está en el equipo comercial.')
    return m!
  }
  const q = plain(clip(v, 60))
  need(q.length >= 2, 'Escribe el nombre de la persona.')
  const hits = team.filter((m) => plain(m.name).includes(q))
  need(hits.length === 1, hits.length ? `Hay varias personas con ese nombre: ${hits.map((h) => h.name).join(', ')}. ¿Cuál?` : `No hay nadie del equipo con ese nombre. El equipo: ${team.map((m) => m.name).join(', ')}.`)
  return hits[0]!
}
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) ? v : typeof v === 'string' && /^\d{1,9}$/.test(v.trim()) ? Number(v) : undefined)

/** Venta nueva: el producto por su nombre, personas, total por defecto (precio × personas) y los valores de siempre. */
async function fillSale(c: CrabyCtx, a: Args): Promise<void> {
  a.p_channel ??= 'whatsapp'
  if (a.p_product !== undefined && a.p_product !== null && a.p_product !== '') {
    const p = await productOf(c, a.p_product)
    a.p_product = p.id
    a.p_plan ??= p.name
    const adults = int(a.p_adults) ?? int(a.p_pax) ?? 1
    const kids = int(a.p_children) ?? 0
    a.p_total ??= p.price_cop * (adults + kids)
  } else {
    a.p_product = null
  }
  if (a.p_adults === undefined && int(a.p_pax) !== undefined) a.p_adults = int(a.p_pax)
  a.p_children ??= 0
  a.p_infants ??= 0
  if (a.p_pax === undefined && int(a.p_adults) !== undefined) a.p_pax = (int(a.p_adults) ?? 0) + (int(a.p_children) ?? 0)
  a.p_discount ??= 0
  a.p_deposit ??= 0
  a.p_last_name ??= ''
}

/** La tarjeta de una venta nueva, compacta: cliente, actividad, personas, plata y lo demás. */
function saleCard(a: Args): string[] {
  const n = (k: string): number => (typeof a[k] === 'number' ? (a[k] as number) : 0)
  const people = [`${n('p_adults')} ${n('p_adults') === 1 ? 'adulto' : 'adultos'}`, n('p_children') ? `${n('p_children')} ${n('p_children') === 1 ? 'niño' : 'niños'}` : '', n('p_infants') ? `${n('p_infants')} ${n('p_infants') === 1 ? 'infante' : 'infantes'}` : ''].filter(Boolean).join(', ')
  const payable = n('p_total') - n('p_discount')
  return [
    `Cliente: ${`${clip(a.p_first_name, 60)} ${clip(a.p_last_name, 60)}`.trim()} · ${clip(a.p_phone, 20)}`,
    `${clip(a.p_plan, 80) || 'Plan'} · ${short(a.p_date)}${a.p_start_time ? ` ${clip(a.p_start_time, 5)}` : ''}`,
    `Personas: ${people}`,
    `Total: ${money(payable)}${n('p_discount') ? ` (con ${money(n('p_discount'))} de descuento)` : ''}`,
    n('p_deposit') ? `Abono: ${money(n('p_deposit'))}${a.p_method ? ` · ${clip(a.p_method, 20)}` : ''}${a.p_received_by === 'provider' ? ' · lo recibió el proveedor' : a.p_received_by === 'owner' ? ' · lo recibió el dueño' : ''} · saldo ${money(Math.max(payable - n('p_deposit'), 0))}` : 'Sin abono',
    a.p_hotel ? `Hotel: ${clip(a.p_hotel, 80)}` : '',
    a.p_document ? `Documento: ${clip(a.p_document, 20)}` : '',
    a.p_notes ? `Notas: ${clip(a.p_notes, 160)}` : '',
    `${a.p_channel === 'call' ? 'Por llamada' : 'Por WhatsApp'}${a.p_sale_date ? ` · vendida el ${short(a.p_sale_date)}` : ''} · al confirmar le sale al cliente la confirmación por WhatsApp`,
  ].filter(Boolean)
}

/** Cotización: nueva o una existente (se parte de lo que tiene y se cambia solo lo que se manda). Productos por su nombre en cada ítem. */
async function fillQuote(c: CrabyCtx, a: Args): Promise<void> {
  a.p_id ??= null
  const given = (a.p_data && typeof a.p_data === 'object' && !Array.isArray(a.p_data) ? a.p_data : {}) as Args
  let base: Args = {}
  if (a.p_id) {
    need(isUuid(a.p_id as string), 'p_id no es un id de cotización válido.')
    const t = c.session.token
    const [q, items] = await Promise.all([
      userRest<Args[]>(t, `quotes?id=eq.${a.p_id as string}&select=channel,first_name,last_name,phone,document,email,hotel,message,notes,valid_until,deposit_cop,wa_username,wa_handle_id,status`),
      userRest<Args[]>(t, `quote_items?quote_id=eq.${a.p_id as string}&select=product_id,name,description,date,start_time,adults,children,infants,per_person,unit_price_cop,discount_cop,photo_url&order=position.asc`),
    ])
    const row = q.data[0]
    need(row, 'Esa cotización no existe o no está a la vista de esta persona.')
    need(row!.status === 'open', 'Esa cotización ya no está abierta (vendida o anulada).')
    const rest: Args = { ...row! }
    delete rest.status
    base = { ...rest, items: items.data.map((it) => Object.fromEntries(Object.entries(it).filter(([, v]) => v !== null))) }
    for (const k of Object.keys(base)) if (base[k] === null) delete base[k]
  }
  const data: Args = { ...base, ...given }
  if (Array.isArray(data.items)) {
    data.items = await Promise.all((data.items as unknown[]).slice(0, 20).map(async (raw) => {
      const it = { ...((raw && typeof raw === 'object' ? raw : {}) as Args) }
      if (it.product !== undefined) {
        const p = await productOf(c, it.product)
        delete it.product
        it.product_id = p.id
        it.name ??= p.name
        it.unit_price_cop ??= p.price_cop
      }
      return it
    }))
  }
  a.p_data = data
}

async function fillGuide(c: CrabyCtx, a: Args): Promise<void> {
  const s = await userRpc<{ enabled: boolean; daily_limit: number }>(c.session.token, 'ai_status')
  a.p_enabled ??= s.enabled
  a.p_daily_limit ??= s.daily_limit
}

async function fillTask(c: CrabyCtx, a: Args): Promise<void> {
  if (a.p_user !== undefined && a.p_user !== null && a.p_user !== '') a.p_user = (await memberOf(c, a.p_user)).id
  else a.p_user = null
  a.p_booking ??= null
  a.p_prospect ??= null
}

async function fillAdvisor(c: CrabyCtx, a: Args, key: string): Promise<void> {
  if (a[key] !== undefined && a[key] !== null && !isUuid(a[key] as string)) a[key] = (await memberOf(c, a[key])).id
}

/* ============================== El catálogo ============================== */

const KIND_CHANGE: Record<string, string> = {
  weather_reschedule: 'Cambio por clima', client_reschedule: 'Cambio pedido por el cliente', provider_reschedule: 'Cambio por el proveedor', client_cancel: 'Cancelación del cliente',
  provider_cancel: 'Cancelación del proveedor', no_show: 'No llegó', experience_change: 'Cambio de producto', data_correction: 'Corrección de datos', other: 'Otra novedad', admin_reschedule: 'Cambio del administrador',
}

const PATCH_FIELDS = 'date (AAAA-MM-DD), start_time (HH:MM), slot_id, experience_id (parasail), adults, children, infants, holder_name, holder_phone, holder_email, holder_document, lodging, notes, total_cop, discount_cop, advisor_id, provider_id'
const CHANGE_KINDS = 'client_reschedule | weather_reschedule | provider_reschedule (cambio de fecha y/o hora: p_new_date, p_new_start_time) · experience_change (p_new_experience) · data_correction (p_correction {holder_name, holder_phone, holder_email, lodging, notes}) · client_cancel | provider_cancel (cancelación, la aprueba el administrador) · no_show · other'

export const OPS: Record<string, OpDef> = {
  /* ---------- Reservas ---------- */
  new_sale: {
    rpc: 'create_manual_sale', area: 'Reservas', title: 'Registrar una venta nueva',
    help: 'Venta por WhatsApp o llamada (queda confirmada, sale el WhatsApp de confirmación al cliente y su fila en la hoja). Consulta ANTES check_availability. El total por defecto es precio × personas.',
    args: {
      p_first_name: A('Nombre', 'nombre del cliente'), p_last_name: A('Apellido', 'apellido (puede ir vacío)'), p_phone: A('Celular', 'celular del cliente'),
      p_product: A('Producto', 'nombre del producto del catálogo (o vacío si es un plan a la medida con p_plan)', 'hide'), p_plan: A('Plan', 'nombre del plan (si no es del catálogo)'),
      p_date: A('Fecha de la actividad', 'AAAA-MM-DD', 'date'), p_start_time: A('Hora', 'HH:MM (opcional)'),
      p_adults: A('Adultos', 'número de adultos'), p_children: A('Niños', 'número de niños (0 por defecto)'), p_infants: A('Infantes', '0 a 4 años, gratis (0 por defecto)'), p_pax: A('Personas', 'adultos + niños (se calcula solo)', 'hide'),
      p_total: A('Total', 'valor total en pesos (por defecto precio × personas)', 'money'), p_discount: A('Descuento', 'descuento en pesos (0 por defecto)', 'money'),
      p_deposit: A('Abono', 'lo que ya pagó en pesos (0 si nada)', 'money'), p_method: A('Medio del abono', `obligatorio si hay abono: ${METHODS}`), p_received_by: A('Lo recibió', 'us (Parasail Cartagena, por defecto) | provider (Marine Parasail)', 'text', RECEIVED),
      p_hotel: A('Hotel', 'hotel o lugar de recogida'), p_document: A('Documento', 'documento del cliente (opcional)'), p_notes: A('Notas', 'notas (opcional)'),
      p_channel: A('Canal', 'whatsapp (por defecto) | call', 'text', CHANNEL), p_sale_date: A('Fecha de venta', 'AAAA-MM-DD si se vendió otro día (por defecto hoy)', 'date'),
    },
    card: saleCard, tone: 'normal', confirm: 'Registrar venta', fill: fillSale, auto: ['p_channel', 'p_last_name', 'p_pax', 'p_total', 'p_discount', 'p_deposit'],
    done: (_a, r) => `Venta registrada${code8(r) ? `: reserva ${code8(r)}` : ''}. Al cliente le sale la confirmación por WhatsApp.`,
  },
  update_booking: {
    rpc: 'admin_update_booking', area: 'Reservas', title: 'Cambiar datos de una reserva',
    help: `Cambio directo (solo el administrador). p_patch lleva SOLO lo que cambia: ${PATCH_FIELDS}. La base valida cupos, horarios, precios de la web y comisiones.`,
    args: { p_id: A('Reserva', 'id de la reserva'), p_patch: A('Cambios', 'objeto con lo que cambia'), p_reason: REASON },
    target: { arg: 'p_id', entity: 'booking' }, done: 'Reserva actualizada.',
  },
  request_booking_change: {
    rpc: 'report_change', area: 'Reservas', title: 'Reportar una novedad de una reserva',
    help: `Para el asesor (y el administrador): cambio de fecha u hora, de producto, corrección de datos, cancelación pedida, no llegó u otra. Las que cambian algo quedan por aprobar del administrador. p_kind: ${CHANGE_KINDS}.`,
    args: {
      p_booking: A('Reserva', 'id de la reserva'), p_kind: A('Tipo', 'tipo de novedad', 'text', KIND_CHANGE), p_reason: REASON,
      p_new_date: A('Fecha nueva', 'AAAA-MM-DD', 'date'), p_new_start_time: A('Hora nueva', 'HH:MM'), p_new_slot: A('Horario nuevo', 'id del horario (opcional)'),
      p_new_experience: A('Producto nuevo', 'parasail'), p_correction: A('Corrección', 'objeto con los datos corregidos'), p_evidence: A('Evidencia', 'enlace o nota (opcional)'),
    },
    target: { arg: 'p_booking', entity: 'booking' }, done: 'Novedad reportada. Si cambia algo, queda por aprobar del administrador.',
  },
  decide_change: {
    rpc: 'decide_change', area: 'Reservas', title: 'Aprobar o rechazar una novedad',
    help: 'Novedades por aprobar: get_pending_changes. Rechazar exige comentario.',
    args: { p_id: A('Novedad', 'id de la novedad'), p_approve: A('Aprobar', 'true aprobar, false rechazar', 'bool'), p_comment: A('Comentario', 'obligatorio si se rechaza') },
    target: { arg: 'p_id', entity: 'change' }, done: (a) => (a.p_approve ? 'Novedad aprobada y aplicada.' : 'Novedad rechazada.'),
  },
  cancel_booking: {
    rpc: 'admin_cancel_booking', area: 'Reservas', title: 'Cancelar una reserva',
    help: 'Solo el administrador. Los pagos NO se devuelven solos: el reembolso es aparte (register_refund).',
    args: { p_id: A('Reserva', 'id de la reserva'), p_reason: REASON },
    target: { arg: 'p_id', entity: 'booking' }, tone: 'danger', confirm: 'Cancelar la reserva', done: 'Reserva cancelada.',
  },
  set_attendance: {
    rpc: 'set_attendance', area: 'Reservas', title: 'Marcar asistencia',
    help: 'Llegó (attended), no llegó (no_show) o incidente (incident). Desde el día de la actividad (el administrador, cuando sea; solo él la devuelve a pending).',
    args: { p_id: A('Reserva', 'id de la reserva'), p_status: A('Asistencia', 'attended | no_show | incident | pending', 'text', ATTENDANCE), p_note: A('Nota', 'nota (opcional)') },
    target: { arg: 'p_id', entity: 'booking' }, done: (a) => `Asistencia registrada: ${(ATTENDANCE as Record<string, string>)[String(a.p_status)]?.toLowerCase() ?? String(a.p_status)}.`,
  },
  set_booking_commission: {
    rpc: 'set_booking_commission', area: 'Reservas', title: 'Cambiar la comisión de una reserva',
    args: { p_id: A('Reserva', 'id de la reserva'), p_amount: A('Comisión', 'en pesos', 'money'), p_reason: REASON },
    target: { arg: 'p_id', entity: 'booking' }, done: 'Comisión actualizada.',
  },
  apply_booking_referral: {
    rpc: 'apply_booking_referral', area: 'Reservas', title: 'Poner un código de referido a una venta',
    args: { p_booking: A('Reserva', 'id de la reserva'), p_code: A('Código', 'código de referido') },
    target: { arg: 'p_booking', entity: 'booking' }, done: 'Código de referido aplicado.',
  },

  /* ---------- Pagos ---------- */
  report_payment: {
    rpc: 'report_manual_payment', area: 'Pagos', title: 'Registrar un abono',
    help: 'Queda POR VERIFICAR hasta que el administrador lo apruebe. No puede pasar del saldo.',
    args: {
      p_booking: A('Reserva', 'id de la reserva'), p_amount: A('Monto', 'en pesos', 'money'), p_method: A('Medio', METHODS),
      p_received_by: A('Lo recibió', 'us (Parasail Cartagena, por defecto) | provider (Marine Parasail)', 'text', RECEIVED), p_reference: A('Referencia', 'número de comprobante (opcional)'), p_note: A('Nota', 'opcional'),
      p_occurred: A('Cuándo', 'fecha y hora ISO (por defecto ahora)'),
    },
    target: { arg: 'p_booking', entity: 'booking' }, confirm: 'Registrar abono', done: 'Abono registrado: queda por verificar.',
  },
  verify_payment: {
    rpc: 'verify_payment', area: 'Pagos', title: 'Verificar un abono',
    help: 'Aprobar o rechazar un pago por verificar (get_payments). Rechazar exige comentario.',
    args: { p_id: A('Pago', 'id del pago'), p_approve: A('Aprobar', 'true aprobar, false rechazar', 'bool'), p_comment: A('Comentario', 'obligatorio si se rechaza') },
    target: { arg: 'p_id', entity: 'payment' }, done: (a) => (a.p_approve ? 'Pago aprobado.' : 'Pago rechazado.'),
  },
  register_refund: {
    rpc: 'register_refund', area: 'Pagos', title: 'Registrar un reembolso',
    help: 'No puede pasar de lo pagado.',
    args: { p_booking: A('Reserva', 'id de la reserva'), p_amount: A('Monto', 'en pesos', 'money'), p_method: A('Medio', METHODS), p_reason: A('Motivo', 'mínimo 5 letras'), p_occurred: A('Cuándo', 'fecha y hora ISO (por defecto ahora)') },
    target: { arg: 'p_booking', entity: 'booking' }, tone: 'danger', confirm: 'Registrar reembolso', done: 'Reembolso registrado.',
  },
  set_payment_received_by: {
    rpc: 'set_payment_received_by', area: 'Pagos', title: 'Cambiar quién recibió un pago',
    args: { p_id: A('Pago', 'id del pago'), p_received_by: A('Lo recibió', 'us | provider (Marine Parasail)', 'text', RECEIVED), p_reason: REASON },
    target: { arg: 'p_id', entity: 'payment' }, done: 'Listo: cambió quién recibió el pago.',
  },

  /* ---------- Cotizaciones ---------- */
  save_quote: {
    rpc: 'save_quote', area: 'Cotizaciones', title: 'Crear o cambiar una cotización',
    help: 'p_id vacío = nueva; con p_id se parte de la cotización actual y se cambia SOLO lo que mandes en p_data (items, si lo mandas, reemplaza la lista completa). ' +
      'p_data: first_name, last_name, phone (o wa_username), hotel, notes, message, valid_until (AAAA-MM-DD, obligatoria en una nueva), deposit_cop, ' +
      'items: [{product (nombre del catálogo) o name + unit_price_cop, date, start_time, adults, children, infants, per_person (true por defecto), discount_cop, description}].',
    args: { p_id: A('Cotización', 'id (vacío si es nueva)', 'hide'), p_data: A('Datos', 'objeto con los datos') },
    target: { arg: 'p_id', entity: 'quote' }, fill: fillQuote, auto: ['p_id'], confirm: 'Guardar cotización',
    done: (a, r) => (a.p_id ? 'Cotización actualizada.' : `Cotización creada${code8(r) ? ` (${code8(r)})` : ''}: ábrela en Cotizaciones para enviarla.`),
  },
  cancel_quote: {
    rpc: 'cancel_quote', area: 'Cotizaciones', title: 'Anular una cotización',
    args: { p_id: A('Cotización', 'id de la cotización'), p_reason: REASON },
    target: { arg: 'p_id', entity: 'quote' }, tone: 'danger', confirm: 'Anular', done: 'Cotización anulada.',
  },
  reopen_quote: {
    rpc: 'reopen_quote', area: 'Cotizaciones', title: 'Reabrir una cotización anulada',
    args: { p_id: A('Cotización', 'id de la cotización') },
    target: { arg: 'p_id', entity: 'quote' }, done: 'Cotización reabierta.',
  },
  delete_quote: {
    rpc: 'delete_quote', area: 'Cotizaciones', title: 'Eliminar una cotización',
    help: 'Solo si no sirve (p. ej. el cliente terminó pagando por la web). La base decide quién y cuándo.',
    args: { p_id: A('Cotización', 'id de la cotización'), p_reason: REASON },
    target: { arg: 'p_id', entity: 'quote' }, tone: 'danger', confirm: 'Eliminar', done: 'Cotización eliminada.',
  },
  sell_quote: {
    rpc: 'convert_quote', area: 'Cotizaciones', title: 'Convertir una cotización en venta',
    help: 'El cliente aceptó: cada actividad pasa a ser una reserva (sale su confirmación por WhatsApp). p_amount es el abono que ya pagó (0 si nada).',
    args: {
      p_id: A('Cotización', 'id de la cotización'), p_amount: A('Abono', 'en pesos (0 si nada)', 'money'), p_method: A('Medio del abono', `si hay abono: ${METHODS}`),
      p_received_by: A('Lo recibió', 'us (por defecto) | provider (Marine Parasail)', 'text', RECEIVED), p_sale_date: A('Fecha de venta', 'AAAA-MM-DD (por defecto hoy)', 'date'),
    },
    target: { arg: 'p_id', entity: 'quote' }, confirm: 'Convertir en venta', done: 'Cotización convertida en venta: ya están las reservas.',
  },
  set_quote_referral: {
    rpc: 'set_quote_referral', area: 'Cotizaciones', title: 'Poner un código de referido a una cotización',
    args: { p_quote: A('Cotización', 'id de la cotización'), p_code: A('Código', 'código de referido') },
    target: { arg: 'p_quote', entity: 'quote' }, done: 'Código de referido aplicado a la cotización.',
  },

  /* ---------- Potenciales ---------- */
  update_prospect: {
    rpc: 'update_prospect', area: 'Potenciales', title: 'Cambiar la ficha de un potencial',
    help: 'p_patch con SOLO lo que cambia: holder_name, holder_phone, wa_username, plan, plan_date (AAAA-MM-DD, llegada), pax, notes, note, followup_date.',
    args: { p_id: A('Potencial', 'id del potencial'), p_patch: A('Cambios', 'objeto con lo que cambia') },
    target: { arg: 'p_id', entity: 'prospect' }, done: 'Ficha del potencial actualizada.',
  },
  set_prospect_status: {
    rpc: 'set_prospect_status', area: 'Potenciales', title: 'Cambiar el estado de un potencial',
    help: 'open (reabrir) | won (vendido sin venta en el panel). Para perdido usa prepare_mark_lost.',
    args: { p_id: A('Potencial', 'id del potencial'), p_status: A('Estado', 'open | won', 'text', { open: 'Abierto otra vez', won: 'Vendido' }), p_note: A('Nota', 'opcional') },
    target: { arg: 'p_id', entity: 'prospect' }, done: 'Estado del potencial actualizado.',
  },

  /* ---------- Clientes ---------- */
  set_customer_stay: {
    rpc: 'set_customer_stay', area: 'Clientes', title: 'Llegada y salida del cliente en Cartagena',
    args: { p_phone: A('Celular', 'celular del cliente'), p_from: A('Llega', 'AAAA-MM-DD', 'date'), p_until: A('Se va', 'AAAA-MM-DD', 'date') },
    done: 'Estadía del cliente actualizada.',
  },
  create_referral_code: {
    rpc: 'create_referral_code', area: 'Clientes', title: 'Crear el código de referido de un cliente',
    args: { p_phone: A('Celular', 'celular del cliente'), p_name: A('Nombre', 'nombre del cliente') },
    done: (_a, r) => `Código de referido listo${typeof r === 'string' ? `: ${r}` : ''}.`,
  },
  resolve_review: {
    rpc: 'resolve_review', area: 'Clientes', title: 'Marcar atendida una calificación baja',
    args: { p_id: A('Calificación', 'id de la calificación'), p_note: A('Nota', 'qué se hizo (opcional)') },
    target: { arg: 'p_id', entity: 'review' }, done: 'Calificación marcada como atendida.',
  },

  /* ---------- Tareas ---------- */
  add_task: {
    rpc: 'craby_task_add', area: 'Tareas', title: 'Crear una tarea',
    help: 'Un pendiente con fecha («llamar a Ana mañana para cobrar el saldo»). Puede ligarse a una reserva o a un potencial. Solo el administrador asigna a otra persona (p_user: su nombre).',
    args: {
      p_text: A('Tarea', 'qué hay que hacer (3 a 300 letras)'), p_due: A('Para', 'AAAA-MM-DD (hoy o después)', 'date'), p_user: A('Persona', 'nombre de la persona (solo administrador; vacío = quien pregunta)', 'hide'),
      p_booking: A('Reserva', 'id de la reserva (opcional)', 'hide'), p_prospect: A('Potencial', 'id del potencial (opcional)', 'hide'),
    },
    fill: fillTask, confirm: 'Crear tarea', done: (a) => `Tarea creada para el ${short(a.p_due)}.`,
  },
  complete_task: {
    rpc: 'craby_task_done', area: 'Tareas', title: 'Marcar una tarea hecha (o pendiente otra vez)',
    args: { p_id: A('Tarea', 'id de la tarea (get_tasks)'), p_done: A('Hecha', 'true hecha (por defecto), false pendiente otra vez', 'bool') },
    target: { arg: 'p_id', entity: 'task' }, fill: async (_c, a) => { a.p_done ??= true }, auto: ['p_done'], done: (a) => (a.p_done === false ? 'La tarea quedó pendiente otra vez.' : 'Tarea hecha. ✅'),
  },
  delete_task: {
    rpc: 'craby_task_delete', area: 'Tareas', title: 'Borrar una tarea',
    args: { p_id: A('Tarea', 'id de la tarea (get_tasks)') },
    target: { arg: 'p_id', entity: 'task' }, tone: 'danger', confirm: 'Borrar', done: 'Tarea borrada.',
  },

  /* ---------- Sin pagar (reservas web sin pagar) ---------- */
  set_lead_status: {
    rpc: 'set_lead_status', area: 'Sin pagar', title: 'Cambiar el estado de una reserva web sin pagar',
    args: { p_id: A('Reserva sin pagar', 'id'), p_status: A('Estado', 'open | contacted | discarded', 'text', { open: 'Por contactar', contacted: 'Contactado', discarded: 'Descartado' }), p_note: A('Nota', 'opcional') },
    target: { arg: 'p_id', entity: 'lead' }, done: 'Estado actualizado.',
  },

  /* ---------- Cupos ---------- */
  set_capacity: {
    rpc: 'admin_set_inventory_override', area: 'Cupos', title: 'Cambiar los cupos de unas fechas',
    help: 'Capacidad para un rango de fechas (p_capacity 0 = cerrar esos días; vacío/null = volver a la capacidad normal). p_turn: un horario HH:MM o vacío para todos.',
    args: {
      p_experience: A('Producto', 'parasail'), p_from: A('Desde', 'AAAA-MM-DD', 'date'), p_to: A('Hasta', 'AAAA-MM-DD', 'date'),
      p_turn: A('Horario', 'HH:MM o vacío para todos'), p_capacity: { ...A('Capacidad', 'número de cupos (0 cierra; null vuelve a lo normal)'), zero: true }, p_reason: A('Motivo', 'opcional'),
    },
    fill: async (_c, a) => { a.p_turn ??= null }, tone: 'danger', confirm: 'Cambiar cupos', done: (_a, r) => `Cupos actualizados${typeof r === 'number' ? ` (${r} horarios)` : ''}.`,
  },
  save_capacity_turn: {
    rpc: 'admin_save_inventory_turn', area: 'Cupos', title: 'Cambiar la capacidad normal de un horario',
    args: { p_experience: A('Producto', 'parasail'), p_turn: A('Horario', 'HH:MM'), p_capacity: { ...A('Capacidad', 'cupos (null = sin control)'), zero: true }, p_active: A('Activo', 'true | false', 'bool') },
    done: 'Capacidad del horario actualizada.',
  },

  /* ---------- Anuncios ---------- */
  ads_add_note: {
    rpc: 'ads_add_note', area: 'Anuncios', title: 'Anotar en la bitácora de anuncios',
    args: { p_text: A('Nota', 'texto'), p_at: A('Cuándo', 'fecha y hora ISO (por defecto ahora)') },
    done: 'Nota guardada en la bitácora.',
  },
  ads_set_sale_origin: {
    rpc: 'ads_set_sale_origin', area: 'Anuncios', title: 'Atribuir una venta a un anuncio',
    args: { p_booking: A('Reserva', 'id de la reserva'), p_code: A('Anuncio', 'código PC-AD000 o PC-TR00') },
    target: { arg: 'p_booking', entity: 'booking' }, done: 'Venta atribuida al anuncio.',
  },
  ads_mark_sale: {
    rpc: 'ads_mark_sale', area: 'Anuncios', title: 'Marcar una venta como «otros» (no vino de anuncios)',
    args: { p_booking: A('Reserva', 'id de la reserva') }, target: { arg: 'p_booking', entity: 'booking' }, done: 'Venta marcada como «otros».',
  },
  ads_unmark_sale: {
    rpc: 'ads_unmark_sale', area: 'Anuncios', title: 'Devolver una venta a su origen automático',
    args: { p_booking: A('Reserva', 'id de la reserva') }, target: { arg: 'p_booking', entity: 'booking' }, done: 'La venta volvió a su origen automático.',
  },
  save_month_goal: {
    rpc: 'admin_save_goal', area: 'Anuncios', title: 'Meta de ventas del mes (negocio)',
    args: { p_month: A('Mes', 'primer día del mes AAAA-MM-01', 'date'), p_sales: A('Meta en pesos', 'pesos (null = sin meta)', 'money'), p_bookings: A('Meta de reservas', 'número (null = sin meta)') },
    done: 'Meta del mes guardada.',
  },

  /* ---------- Metas y comisiones del equipo ---------- */
  save_advisor_goals: {
    rpc: 'save_advisor_goals', area: 'Comisiones', title: 'Metas de venta de los asesores',
    help: 'p_goals: [{advisor_id (o el nombre en advisor), goal_cop}] (goal_cop vacío = sin meta).',
    args: { p_month: A('Mes', 'AAAA-MM-01', 'date'), p_goals: A('Metas', 'lista de metas') },
    fill: async (c, a) => {
      if (Array.isArray(a.p_goals)) {
        a.p_goals = await Promise.all((a.p_goals as unknown[]).slice(0, 50).map(async (g) => {
          const x = { ...((g && typeof g === 'object' ? g : {}) as Args) }
          if (x.advisor !== undefined && x.advisor_id === undefined) x.advisor_id = (await memberOf(c, x.advisor)).id
          delete x.advisor
          return x
        }))
      }
    },
    done: 'Metas guardadas.',
  },
  mark_commission_paid: {
    rpc: 'mark_commission_paid', area: 'Comisiones', title: 'Marcar pagada la comisión de un asesor',
    args: { p_month: A('Mes', 'AAAA-MM-01', 'date'), p_advisor: A('Asesor', 'nombre del asesor', 'hide'), p_paid: A('Pagada', 'true | false', 'bool') },
    fill: (c, a) => fillAdvisor(c, a, 'p_advisor'), done: (a) => (a.p_paid === false ? 'Comisión marcada sin pagar.' : 'Comisión marcada como pagada.'),
  },

  /* ---------- Proveedores y productos ---------- */
  save_product: {
    rpc: 'admin_save_product', area: 'Productos', title: 'Crear o cambiar un producto del catálogo',
    help: 'p_id vacío = nuevo. p_times: horarios HH:MM. p_experience: parasail si tiene control de cupos.',
    args: {
      p_id: A('Producto', 'id (vacío si es nuevo)', 'hide'), p_name: A('Nombre', 'nombre'), p_price: A('Precio por persona', 'pesos', 'money'), p_duration: A('Duración', 'minutos'),
      p_times: A('Horarios', 'lista HH:MM'), p_experience: A('Control de cupos', 'parasail o vacío'), p_active: A('Activo', 'true | false', 'bool'),
    },
    target: { arg: 'p_id', entity: 'product' }, fill: async (_c, a) => { a.p_id ??= null; a.p_times ??= [] }, done: 'Producto guardado.',
  },
  set_product_provider_net: {
    rpc: 'admin_set_product_provider_net', area: 'Productos', title: 'Proveedor y valor neto de un producto',
    args: { p_id: A('Producto', 'id o nombre del producto', 'hide'), p_provider: A('Proveedor', 'id del proveedor (null = quitarlo)', 'hide'), p_kind: A('Cómo se paga', 'fixed_per_pax | fixed_per_booking', 'text', { fixed_per_pax: 'Por persona', fixed_per_booking: 'Por reserva' }), p_amount: A('Valor neto', 'pesos', 'money') },
    fill: async (c, a) => { if (a.p_id && !isUuid(a.p_id as string)) a.p_id = (await productOf(c, a.p_id)).id },
    target: { arg: 'p_id', entity: 'product' }, done: 'Proveedor y valor neto guardados.',
  },
  pay_settlement: {
    rpc: 'pay_settlement', area: 'Proveedores', title: 'Marcar pagada una liquidación de proveedor',
    args: { p_id: A('Liquidación', 'id de la liquidación'), p_method: A('Medio', METHODS), p_reference: A('Referencia', 'opcional'), p_paid_at: A('Cuándo', 'fecha y hora ISO (por defecto ahora)') },
    tone: 'danger', confirm: 'Marcar pagada', done: 'Liquidación pagada.',
  },
  add_settlement_adjustment: {
    rpc: 'add_settlement_adjustment', area: 'Proveedores', title: 'Agregar un ajuste a una liquidación',
    args: { p_settlement: A('Liquidación', 'id de la liquidación'), p_amount: A('Monto', 'pesos (negativo descuenta)', 'money'), p_reason: REASON },
    done: 'Ajuste agregado.',
  },

  /* ---------- Referidos ---------- */
  mark_referral_paid: {
    rpc: 'mark_referral_paid', area: 'Referidos', title: 'Marcar pagado el premio de un referido',
    args: { p_id: A('Premio', 'id del premio'), p_paid: A('Pagado', 'true | false', 'bool') }, done: 'Premio actualizado.',
  },
  set_referral_code_active: {
    rpc: 'set_referral_code_active', area: 'Referidos', title: 'Activar o desactivar un código de referido',
    args: { p_id: A('Código', 'id del código'), p_active: A('Activo', 'true | false', 'bool') }, done: 'Código actualizado.',
  },

  /* ---------- Ajustes ---------- */
  save_sales_guide: {
    rpc: 'save_ai_settings', area: 'Ajustes', title: 'Guardar la guía de ventas de la IA',
    help: 'La guía que siguen Copiloto y «Sugerir respuesta» (precios clave, objeciones, cómo cerrar, tono). Reemplaza la anterior: si te piden agregar algo, parte de la guía actual.',
    args: { p_guide: A('Guía', 'texto completo (hasta 6000 letras)'), p_enabled: A('IA encendida', 'se conserva', 'hide'), p_daily_limit: A('Tope diario', 'se conserva', 'hide') },
    fill: fillGuide, auto: ['p_enabled', 'p_daily_limit'], done: 'Guía de ventas guardada.',
  },
  set_my_whatsapp: {
    rpc: 'set_staff_whatsapp', area: 'Ajustes', title: 'Cambiar el WhatsApp de una persona del equipo',
    args: { p_user: A('Persona', 'nombre (el asesor solo el suyo)', 'hide'), p_phone: A('WhatsApp', 'celular') },
    fill: async (c, a) => { a.p_user = a.p_user ? (await memberOf(c, a.p_user)).id : c.session.me.id }, auto: ['p_user'], done: 'WhatsApp guardado.',
  },
  add_lodging: {
    rpc: 'add_lodging', area: 'Ajustes', title: 'Agregar un hotel al catálogo de alojamientos',
    args: { p_name: A('Nombre', 'nombre del hotel'), p_kind: A('Tipo', 'hotel | posada | apartamento | otro'), p_sector: A('Sector', 'opcional'), p_address: A('Dirección', 'opcional'), p_phone: A('Teléfono', 'opcional') },
    done: 'Hotel agregado al catálogo.',
  },
}

/** Las operaciones que esta persona puede preparar (las mismas que puede hacer en el panel). */
export function opsFor(session: Session): [string, OpDef][] {
  const role = session.me.role
  return Object.entries(OPS).filter(([, d]) => (RPC[d.rpc]?.roles ?? []).some((r) => r === role))
}

/* ============================== El registro que cambia ============================== */


/** El nombre del registro, buscado con la sesión de quien pregunta (si no lo ve, null). */
async function labelOf(c: CrabyCtx, entity: Entity, id: string): Promise<string | null> {
  const t = c.session.token
  const one = async (path: string): Promise<Args | null> => (await userRest<Args[]>(t, path).catch(() => ({ data: [] as Args[] }))).data[0] ?? null
  switch (entity) {
    case 'booking': {
      const cols = 'holder_name,plan_name,experience_id,date,start_time'
      const b = (await one(`ops_bookings?id=eq.${id}&select=${cols}`)) ?? (c.session.me.role === 'admin' ? await one(`bookings?id=eq.${id}&select=${cols},booking_status`) : null)
      if (!b) return null
      c.card({ kind: 'reserva', id, title: `${clip(b.holder_name, 60) || 'Sin nombre'} · ${clip(b.plan_name, 50) || clip(b.experience_id, 30)}`, subtitle: short(b.date), href: c.bookingHref(id) })
      return `${clip(b.holder_name, 60) || 'Sin nombre'} · ${clip(b.plan_name, 50) || clip(b.experience_id, 30)} · ${short(b.date)}${typeof b.start_time === 'string' ? ` ${b.start_time.slice(0, 5)}` : ''}${b.booking_status === 'cancelled' ? ' (cancelada)' : ''}`
    }
    case 'quote': {
      const q = await one(`quotes?id=eq.${id}&select=number,first_name,last_name,status,total_cop`)
      return q ? `COT-${String(q.number ?? 0).padStart(4, '0')} · ${`${clip(q.first_name, 40)} ${clip(q.last_name, 40)}`.trim()} · ${money(Number(q.total_cop) || 0)}` : null
    }
    case 'prospect': {
      const p = await one(`prospects?id=eq.${id}&select=holder_name,status`)
      return p ? `${clip(p.holder_name, 60) || 'Potencial sin nombre'}${p.status !== 'open' ? ` (${p.status === 'won' ? 'vendido' : 'perdido'})` : ''}` : null
    }
    case 'payment': {
      const p = await one(`ops_payments?id=eq.${id}&select=booking_id,amount_cop,method,status`)
      if (!p) return null
      const b = await one(`ops_bookings?id=eq.${String(p.booking_id)}&select=holder_name`)
      return `${money(Number(p.amount_cop) || 0)} · ${clip(p.method, 20) || 'sin medio'}${b ? ` · ${clip(b.holder_name, 60)}` : ''}${p.status === 'pending_verification' ? ' (por verificar)' : ''}`
    }
    case 'change': {
      const x = await one(`my_changes?id=eq.${id}&select=kind,holder_name,booking_date,approval_status`)
      return x ? `${KIND_CHANGE[String(x.kind)] ?? clip(x.kind, 30)} · ${clip(x.holder_name, 60)} · ${short(x.booking_date)}` : null
    }
    case 'lead': {
      const l = await one(`booking_leads?id=eq.${id}&select=holder_name,activity_date`)
      return l ? `${clip(l.holder_name, 60)} · ${short(l.activity_date)}` : null
    }
    case 'product': {
      const p = await one(`sale_products?id=eq.${id}&select=name,price_cop`)
      return p ? `${clip(p.name, 60)} · ${money(Number(p.price_cop) || 0)}` : null
    }
    case 'task': {
      const x = await one(`craby_tasks?id=eq.${id}&select=text,due_date`)
      return x ? `«${clip(x.text, 80)}» · ${short(x.due_date)}` : null
    }
    case 'review': {
      const r = await one(`reviews?id=eq.${id}&select=name,rating`)
      return r ? `${clip(r.name, 60)}${r.rating ? ` · ${String(r.rating)}★` : ''}` : null
    }
  }
}

/* ============================== Lo que muestra la tarjeta ============================== */

const FIELD: Record<string, string> = {
  date: 'Fecha', start_time: 'Hora', slot_id: 'Horario', experience_id: 'Producto', adults: 'Adultos', children: 'Niños', infants: 'Infantes', holder_name: 'Nombre',
  holder_phone: 'Celular', holder_email: 'Correo', holder_document: 'Documento', lodging: 'Hotel', notes: 'Notas', note: 'Nota', total_cop: 'Total', discount_cop: 'Descuento',
  advisor_id: 'Asesor', provider_id: 'Proveedor', first_name: 'Nombre', last_name: 'Apellido', phone: 'Celular', wa_username: 'Usuario de WhatsApp', hotel: 'Hotel',
  message: 'Mensaje', valid_until: 'Válida hasta', deposit_cop: 'Abono', plan: 'Plan', plan_date: 'Llega', pax: 'Personas', followup_date: 'Próximo seguimiento',
  document: 'Documento', email: 'Correo', channel: 'Canal', goal_cop: 'Meta',
}
const MONEY_KEYS = /(_cop|price|amount)$/

function fmt(v: unknown, show: Show = 'text'): string {
  if (v === null || v === undefined || v === '') return ''
  if (show === 'money' && typeof v === 'number') return money(v)
  if (show === 'date' && typeof v === 'string') return short(v)
  if (show === 'bool' || typeof v === 'boolean') return v ? 'Sí' : 'No'
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'object' && x ? objText(x as Args) : String(x))).join(' | ') : ''
  if (typeof v === 'object') return objText(v as Args)
  return clip(String(v), 300)
}
function objText(o: Args): string {
  return Object.entries(o).filter(([k, v]) => v !== null && v !== undefined && v !== '' && !['product_id', 'photo_url', 'wa_handle_id', 'id'].includes(k))
    .map(([k, v]) => {
      if (k === 'items' && Array.isArray(v)) return `${v.length} ${v.length === 1 ? 'actividad' : 'actividades'}: ${v.map((it) => itemText(it as Args)).join('; ')}`
      const label = FIELD[k] ?? k
      const val = typeof v === 'number' && MONEY_KEYS.test(k) ? money(v) : /date|valid_until/.test(k) && typeof v === 'string' ? short(v) : typeof v === 'boolean' ? (v ? 'sí' : 'no') : clip(String(v), 120)
      return `${label}: ${val}`
    }).join(' · ')
}
function itemText(it: Args): string {
  const pax = (Number(it.adults) || 1) + (Number(it.children) || 0)
  return [clip(it.name, 60) || 'actividad', it.date ? short(it.date) : '', it.start_time ? clip(it.start_time, 5) : '', `${pax} pers`, typeof it.unit_price_cop === 'number' ? `${money(it.unit_price_cop)}${it.per_person === false ? '' : ' c/u'}` : '']
    .filter(Boolean).join(' ')
}

/** Los renglones de la tarjeta: cada dato que se manda, en palabras (lo arma el servidor con los datos reales, no la IA). */
export function detailsOf(def: OpDef, a: Args): string[] {
  const out: string[] = def.card ? def.card(a) : []
  if (!def.card) for (const [k, doc] of Object.entries(def.args)) {
    if (k === def.target?.arg || doc.show === 'hide') continue
    // Un cero no dice nada (descuento 0, infantes 0), salvo donde sí (cupo 0 = cerrar).
    if (a[k] === 0 && !doc.zero) continue
    const raw = a[k]
    const v = typeof raw === 'string' && doc.values?.[raw] ? doc.values[raw] : fmt(raw, doc.show)
    if (v) out.push(`${doc.label}: ${v}`)
  }
  return out.map((x) => (x.length > 220 ? `${x.slice(0, 217)}…` : x)).slice(0, 12)
}

/* ============================== Preparar y ejecutar ============================== */

const TYPE_HINT: Partial<Record<ArgType, string>> = {
  uuid: 'un id', 'uuid?': 'un id o null', 'uuidarr?': 'una lista de ids', text: 'un texto', longtext: 'un texto', int: 'un número entero', 'int?': 'un número entero o null',
  'num?': 'un número o null', bool: 'true o false', date: 'una fecha AAAA-MM-DD', ts: 'una fecha y hora ISO', json: 'un objeto o lista', textarr: 'una lista de horas HH:MM', products: 'una lista de productos',
}

type Propose = (c: CrabyCtx, kind: 'platform_op', target: string | null, params: Record<string, unknown>, summary: string, details: string[], label: { confirm: string; tone: Tone }) => Promise<string>

/** Revisa los datos como el panel, pero diciendo CUÁL dato está mal (para que Copiloto lo corrija). */
function checkArgs(def: OpDef, a: Args): Args {
  const rdef = RPC[def.rpc]!
  const out: Args = {}
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined) continue
    const t = rdef.args[k]
    need(t, `${k} no es un dato de esta operación. Datos: ${Object.keys(def.args).join(', ')}.`)
    try {
      out[k] = coerce(t!, v)
    } catch {
      throw new ToolInputError(`${k} debe ser ${TYPE_HINT[t!] ?? 'otro formato'}.`)
    }
  }
  const missing = rdef.required.filter((r) => out[r] === undefined)
  need(!missing.length, `Faltan datos: ${missing.map((m) => `${m} (${def.args[m]?.help ?? ''})`).join(', ')}.`)
  return out
}

/** La herramienta: el catálogo de lo que esta persona puede cambiar va en su descripción. */
export function buildChangeTool(c: CrabyCtx, propose: Propose) {
  const mine = opsFor(c.session)
  const names = mine.map(([n]) => n)
  const catalog = mine.map(([n, d]) => {
    const req = RPC[d.rpc]!.required
    const args = Object.entries(d.args).map(([k, a]) => `${k}${req.includes(k) && !(d.auto ?? []).includes(k) ? '*' : ''} (${a.help})`).join(', ')
    return `- ${n} [${d.area}] ${d.title}.${d.help ? ` ${d.help}` : ''} Datos: ${args}`
  }).join('\n')

  return betaTool({
    name: 'prepare_change',
    description:
      'Prepara un CAMBIO en el panel con su botón «Confirmar»: NO se hace hasta que la persona lo confirme y el panel responda. Se ejecuta con la misma ' +
      'función del panel, sus permisos y sus reglas. Necesitas los ids reales (de las herramientas de consulta) y los datos exactos; los marcados con * ' +
      'son obligatorios. Si un dato falta o no es claro, pregúntalo antes. Operaciones que puede hacer esta persona:\n' + catalog,
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: names, description: 'La operación del catálogo.' },
        args: { type: 'object', description: 'Los datos de la operación (con sus nombres p_…).', additionalProperties: true },
      },
      required: ['operation', 'args'],
      additionalProperties: false,
    },
    run: (input) => c.run('prepare_change', input, async () => {
      const op = typeof input.operation === 'string' && Object.hasOwn(OPS, input.operation) ? input.operation : ''
      need(op && names.includes(op), `Esa operación no existe o esta persona no la puede hacer. Operaciones: ${names.join(', ')}.`)
      const def = OPS[op]!
      need(input.args && typeof input.args === 'object' && !Array.isArray(input.args), 'args debe ser un objeto con los datos.')
      const raw: Args = { ...(input.args as Args) }
      for (const k of Object.keys(raw)) need(Object.hasOwn(def.args, k), `${k} no es un dato de ${op}. Datos: ${Object.keys(def.args).join(', ')}.`)
      await def.fill?.(c, raw)
      const args = checkArgs(def, raw)
      let target: string | null = null
      let label = ''
      if (def.target && args[def.target.arg]) {
        target = String(args[def.target.arg])
        const found = await labelOf(c, def.target.entity, target)
        need(found, 'Ese registro no existe o no está a la vista de esta persona: búscalo con las herramientas de consulta.')
        label = found!
      }
      const summary = `${def.title}${label ? `: ${label}` : ''}`
      return propose(c, 'platform_op', target, { op, args }, summary, detailsOf(def, args), { confirm: def.confirm ?? 'Confirmar', tone: def.tone ?? 'normal' })
    }),
  })
}

/** Las tareas (consulta). */
export function buildTaskTool(c: CrabyCtx) {
  const admin = c.session.me.role === 'admin'
  return betaTool({
    name: 'get_tasks',
    description: `Las tareas pendientes (con su id, fecha y lo que tienen ligado) de quien pregunta${admin ? '; con team=true, las de todo el equipo' : ''}. Con done=true también las hechas de los últimos 7 días.`,
    inputSchema: {
      type: 'object',
      properties: { team: { type: 'boolean', description: 'Todo el equipo (solo el administrador).' }, done: { type: 'boolean', description: 'Incluir las hechas recientes.' } },
      additionalProperties: false,
    },
    run: (input) => c.run('get_tasks', input, async () => {
      need(!input.team || admin, 'Las tareas del equipo son del administrador.')
      const r = await userRpc<{ open: number; due: number; late: number; today: string; rows: Args[] }>(c.session.token, 'craby_tasks_list', { p_scope: input.team ? 'team' : 'mine', p_include_done: input.done === true })
      if (!r.rows.length) return input.team ? 'El equipo no tiene tareas pendientes.' : 'No tienes tareas pendientes.'
      return [
        `${r.open} pendientes (${r.due} para hoy o antes${r.late ? `, ${r.late} atrasadas` : ''}).`,
        ...r.rows.slice(0, 40).map((x) => `- id ${String(x.id)} · ${x.done_at ? '✅ hecha' : x.due_date && String(x.due_date) < r.today ? '🔴 atrasada' : '⏳'} · ${short(x.due_date)} · ${clip(x.text, 160)}` +
          `${input.team ? ` · de ${clip(x.user_name, 40)}` : ''}${x.created_by !== x.user_id ? ` · la creó ${clip(x.created_by_name, 40)}` : ''}` +
          `${x.booking_label ? ` · reserva ${clip(x.booking_label, 80)} (id ${String(x.booking_id)})` : ''}${x.prospect_label ? ` · potencial ${clip(x.prospect_label, 60)} (id ${String(x.prospect_id)})` : ''}`),
      ].join('\n')
    }),
  })
}

/** El registro nuevo, para abrirlo en el panel (el asesor abre las reservas en «Consulta»). */
export interface OpenLink { label: string; href: string }
function openLink(role: string, page: 'reservas' | 'cotizaciones', id: string): OpenLink {
  return page === 'reservas'
    ? { label: 'Abrir la reserva', href: `#/admin/${role === 'admin' ? 'reservas' : 'consulta'}/${id}` }
    : { label: 'Abrir la cotización', href: `#/admin/cotizaciones/${id}` }
}

/** Confirmada: se ejecuta con la MISMA puerta del panel (lista permitida, rol, revisión de datos y efectos) y la sesión de quien confirma. */
export async function executeOp(session: Session, params: Record<string, unknown>): Promise<{ message: string; open?: OpenLink }> {
  const op = typeof params.op === 'string' && Object.hasOwn(OPS, params.op) ? params.op : ''
  if (!op) throw new ApiError(400, 'unknown_operation')
  const def = OPS[op]!
  const args = params.args && typeof params.args === 'object' && !Array.isArray(params.args) ? (params.args as Args) : null
  if (!args) throw new ApiError(400, 'invalid_data')
  const res = await callRpc(session, def.rpc, args)
  const out = (await res.json()) as { result?: unknown }
  const message = typeof def.done === 'function' ? def.done(args, out.result ?? null) : def.done
  const id = typeof out.result === 'string' && isUuid(out.result) ? out.result : null
  if (op === 'new_sale' && id) return { message, open: openLink(session.me.role, 'reservas', id) }
  if (op === 'save_quote' && id) return { message, open: openLink(session.me.role, 'cotizaciones', id) }
  return { message }
}
