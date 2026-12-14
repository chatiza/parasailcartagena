import { todayInColombia } from '../validate.js'
import type { Role, Session } from './session.js'

/**
 * Listados paginados con filtros en el servidor. Cada lista declara qué relación consulta, qué roles la ven, qué columnas
 * devuelve y por cuáles puede ordenar/filtrar: nada llega a PostgREST que no esté aquí.
 */

export interface ListDef {
  rel: string
  roles: Role[]
  select: (s: Session) => string
  sorts: Record<string, string>
  defaultSort: string
  filters: (p: URLSearchParams, s: Session) => string[]
  /** Campos con id de usuario que se convierten a nombre (staff.full_name). */
  nameFields?: string[]
  /** Orden de desempate que se agrega siempre al final (p. ej. la hora de llegada). */
  tiebreak?: string
}

const enc = encodeURIComponent
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO = /^\d{4}-\d{2}-\d{2}$/
const ENUM = /^[a-z_]{1,30}$/
/** Medios de un pago registrado a mano (el filtro «Medio» de Pagos). */
const MANUAL_METHODS = new Set(['efectivo', 'transferencia', 'nequi', 'datafono', 'otro'])

export const isUuid = (v: string | null | undefined): v is string => !!v && UUID.test(v)
export const isIsoDate = (v: string | null | undefined): v is string => !!v && ISO.test(v) && !Number.isNaN(Date.parse(v))
const en = (v: string | null): string | undefined => (v && ENUM.test(v) ? v : undefined)

/** Texto de búsqueda sin caracteres que alteren la sintaxis de PostgREST. */
export const cleanQuery = (q: string | null): string => (q ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}\s@.+\-_]/gu, '').trim().slice(0, 60)

const nextDay = (d: string): string => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10)

/** Rango de fecha de creación en hora de Colombia (UTC−5). */
const createdRange = (from?: string, to?: string): string[] => [
  ...(from ? [`created_at=gte.${enc(`${from}T00:00:00-05:00`)}`] : []),
  ...(to ? [`created_at=lt.${enc(`${nextDay(to)}T00:00:00-05:00`)}`] : []),
]

export function bookingFilters(p: URLSearchParams): string[] {
  const out: string[] = []
  const from = isIsoDate(p.get('from')) ? p.get('from')! : undefined
  const to = isIsoDate(p.get('to')) ? p.get('to')! : undefined
  if (p.get('basis') === 'activity' || !p.get('basis')) {
    if (from) out.push(`date=gte.${from}`)
    if (to) out.push(`date=lte.${to}`)
  } else {
    out.push(...createdRange(from, to))
  }
  if (p.get('today') === '1') out.push(`date=eq.${todayInColombia()}`)
  if (p.get('upcoming') === '1') out.push(`date=gte.${todayInColombia()}`)
  const exp = en(p.get('experience'))
  if (exp) out.push(`experience_id=eq.${exp}`)
  const provider = p.get('provider')
  if (provider === 'none') out.push('provider_id=is.null')
  else if (isUuid(provider)) out.push(`provider_id=eq.${provider}`)
  const advisor = p.get('advisor')
  if (isUuid(advisor)) out.push(`advisor_id=eq.${advisor}`)
  for (const [param, col] of [['bookingStatus', 'booking_status'], ['paymentStatus', 'payment_status'], ['attendance', 'attendance_status'], ['commissionStatus', 'commission_status'], ['onlineStatus', 'online_status']] as const) {
    const v = en(p.get(param))
    if (v) out.push(`${col}=eq.${v}`)
  }
  const channel = en(p.get('channel'))
  if (channel === 'web' || channel === 'whatsapp' || channel === 'call') out.push(`sale_channel=eq.${channel}`)
  // Capacidad habitual u operador alternativo (migración 20270224000000: admin_bookings.fulfillment).
  const operation = p.get('operation')
  if (operation === 'regular' || operation === 'alternative') out.push(`fulfillment=eq.${operation}`)
  if (p.get('sales') === '1') out.push('is_sale=eq.true')
  const q = cleanQuery(p.get('q'))
  if (q) {
    const like = enc(`*${q}*`)
    out.push(`or=(holder_name.ilike.${like},holder_phone.ilike.${like},holder_email.ilike.${like}${isUuid(q) ? `,id.eq.${q}` : ''})`)
  }
  return out
}



const LEAD_STATUSES = ['open', 'contacted', 'discarded', 'checkout', 'paid'] as const

export function leadFilters(p: URLSearchParams): string[] {
  const out: string[] = []
  const status = en(p.get('status'))
  // «done»: ya pulsaron pagar o pagaron, así que no necesitan seguimiento de este tipo.
  if (status === 'done') out.push('status=in.(checkout,paid)')
  else if (status && (LEAD_STATUSES as readonly string[]).includes(status)) out.push(`status=eq.${status}`)
  const q = cleanQuery(p.get('q'))
  if (q) {
    const d = q.replace(/\D/g, '')
    out.push(`or=(holder_name.ilike.${enc(`*${q}*`)},holder_email.ilike.${enc(`*${q}*`)}${d.length >= 3 ? `,holder_phone.ilike.${enc(`*${d.split('').join('*')}*`)}` : ''})`)
  }
  return out
}

const PROSPECT_STATUSES = ['open', 'won', 'lost'] as const

/**
 * Potenciales de Superchat: estado, «para hoy o atrasados» (due=1), dueño y búsqueda. `owner`: `me` (los míos), `none` (por tomar) o el id de
 * una persona del equipo.
 */
export function prospectFilters(p: URLSearchParams, s?: Session): string[] {
  const out: string[] = []
  const status = en(p.get('status'))
  if (status && (PROSPECT_STATUSES as readonly string[]).includes(status)) out.push(`status=eq.${status}`)
  if (p.get('due') === '1') out.push(`followup_date=lte.${todayInColombia()}`)
  const owner = p.get('owner')
  if (owner === 'none') out.push('owner_id=is.null')
  else if (owner === 'me' && s) out.push(`owner_id=eq.${s.me.id}`)
  else if (isUuid(owner)) out.push(`owner_id=eq.${owner}`)
  const q = cleanQuery(p.get('q'))
  if (q) {
    const d = q.replace(/\D/g, '')
    out.push(`or=(holder_name.ilike.${enc(`*${q}*`)},plan.ilike.${enc(`*${q}*`)}${d.length >= 3 ? `,holder_phone.ilike.${enc(`*${d}*`)}` : ''})`)
  }
  return out
}

/** Sin tildes ni mayúsculas (lo mismo que plain_text en la base: así «perez» encuentra «Pérez»). */
const plainText = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Directorio de clientes. `q`: cada palabra con letras debe estar en el nombre (sin tildes) y, si trae 3 o más dígitos, también en el
 * celular (sus últimos 10). `phone`: un celular exacto (para «este número ya es de…» al vender).
 */
/** Grupos de clientes (customers_panel.segments): se arman solos en la base; aquí solo se filtra por uno. */
export const CUSTOMER_SEGMENTS = ['en_isla', 'en_isla_sin_plan', 'llegan_sin_comprar', 'cotizacion_vencida', 'recompra', 'sin_compra'] as const

export function customerFilters(p: URLSearchParams): string[] {
  const out: string[] = []
  const seg = p.get('segment')
  if (seg && (CUSTOMER_SEGMENTS as readonly string[]).includes(seg)) out.push(`segments=cs.%7B${seg}%7D`)
  const phone = (p.get('phone') ?? '').replace(/\D/g, '')
  if (phone.length >= 7 && phone.length <= 15) out.push(`phone_key=eq.${phone.slice(-10)}`)
  const q = cleanQuery(p.get('q'))
  if (q) {
    const d = q.replace(/\D/g, '')
    const words = plainText(q).split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, '')).filter((w) => /[a-z]/.test(w)).slice(0, 5)
    for (const w of words) out.push(`search=like.${enc(`*${w}*`)}`)
    if (d.length >= 3) out.push(`phone_key=like.${enc(`*${d.slice(-10)}*`)}`)
    else if (!words.length) out.push('id=is.null') // nada que buscar (p. ej. «12»)
  }
  return out
}

export const LISTS: Record<string, ListDef> = {
  // Directorio de clientes (migración 20270117000000): uno por celular, con sus cifras. Reservas → Clientes, buscador al vender y Ctrl K.
  customers: {
    rel: 'customers_panel',
    roles: ['admin', 'advisor'],
    select: () =>
      'id,name,phone,phone_key,email,hotel,first_seen_at,last_seen_at,purchases,spent_cop,last_purchase_date,last_plan_name,last_experience_id,open_quotes,open_prospects,stay_from,stay_until,upcoming_purchases,expired_quotes,segments',
    sorts: { recent: 'last_seen_at', name: 'name', purchases: 'purchases', arrival: 'stay_from', departure: 'stay_until' },
    defaultSort: 'last_seen_at.desc',
    tiebreak: 'id.asc',
    filters: (p) => customerFilters(p),
  },
  prospects: {
    rel: 'prospects',
    roles: ['admin', 'advisor'],
    // quotes: las cotizaciones hechas desde el potencial (Vender → Cotizar; quotes.prospect_id, migración 20270116000000).
    select: () =>
      'id,created_at,updated_at,status,holder_name,holder_phone,wa_username,plan,plan_date,pax,notes,followup_date,note,followups,last_contact_at,closed_at,booking_id,auto_remind,reminder_sent_at,wa_handle_id,last_template_name,last_template_at,lost_reason,owner_id,owner_at,quotes(id,number,status,created_at,sent_at,first_viewed_at,views,valid_until,online_paid_cop)',
    sorts: { followup: 'followup_date', plan: 'plan_date', created: 'created_at', name: 'holder_name', closed: 'closed_at' },
    defaultSort: 'followup_date.asc',
    tiebreak: 'created_at.asc',
    filters: (p, s) => prospectFilters(p, s),
  },
  leads: {
    rel: 'booking_leads',
    roles: ['admin'],
    select: () => 'id,created_at,updated_at,status,summary,activity_date,total_cop,holder_name,holder_email,holder_phone,lodging,note,contacted_at,reminded_at',
    sorts: { created: 'created_at', activity: 'activity_date', name: 'holder_name', total: 'total_cop' },
    defaultSort: 'created_at.desc',
    filters: (p) => leadFilters(p),
  },
  bookings: {
    rel: 'admin_bookings',
    roles: ['admin'],
    select: () =>
      'id,created_at,date,slot_id,experience_id,pax,adults,children,infants,holder_name,holder_phone,booking_status,attendance_status,payment_status,online_status,payable_cop,net_paid_cop,balance_due_cop,provider_id,provider_name,advisor_name,commission_cop,commission_status,origin,is_sale,reschedule_count,cancel_reason,sale_channel,plan_name,hotel_name,check_out,start_time,fulfillment,operator_name',
    sorts: { date: 'date', created: 'created_at', total: 'payable_cop', balance: 'balance_due_cop', name: 'holder_name' },
    defaultSort: 'date.desc',
    filters: (p) => bookingFilters(p),
  },
  'ops-bookings': {
    rel: 'ops_bookings',
    roles: ['admin', 'advisor', 'provider'],
    select: () => 'id,date,slot_id,experience_id,pax,adults,children,infants,holder_name,holder_phone,lodging,provider_name,payable_cop,paid_cop,balance_due_cop,payment_status,advisor_name,created_at,booking_status,attendance_status,notes,original_date,reschedule_count,pending_changes,sale_channel,plan_name,hotel_name,check_out,start_time',
    sorts: { date: 'date', name: 'holder_name' },
    defaultSort: 'date.desc',
    filters: (p) => {
      const out: string[] = []
      const from = isIsoDate(p.get('from')) ? p.get('from')! : undefined
      const to = isIsoDate(p.get('to')) ? p.get('to')! : undefined
      if (from) out.push(`date=gte.${from}`)
      if (to) out.push(`date=lte.${to}`)
      if (p.get('today') === '1') out.push(`date=eq.${todayInColombia()}`)
      if (p.get('upcoming') === '1') out.push(`date=gte.${todayInColombia()}`)
      const exp = en(p.get('experience'))
      if (exp) out.push(`experience_id=eq.${exp}`)
      const att = en(p.get('attendance'))
      if (att) out.push(`attendance_status=eq.${att}`)
      const pay = en(p.get('paymentStatus'))
      if (pay) out.push(`payment_status=eq.${pay}`)
      if (p.get('toCollect') === '1') out.push('balance_due_cop=gt.0')
      const channel = en(p.get('channel'))
      if (channel === 'web' || channel === 'whatsapp' || channel === 'call') out.push(`sale_channel=eq.${channel}`)
      const q = cleanQuery(p.get('q'))
      if (q) out.push(`or=(holder_name.ilike.${enc(`*${q}*`)},holder_phone.ilike.${enc(`*${q}*`)})`)
      return out
    },
  },
  // Disponibilidad → detalle de una salida (administrador): las reservas que ocupan cupo ese día en ese producto. El panel las reparte por
  // hora como la base (inventory_turn). Trae el operador para separar las del operador alternativo, que no ocupan cupo. El asesor usa
  // ops-bookings (solo sus ventas). Sin fecha o sin producto no devuelve nada: no es una lista general de reservas.
  'slot-bookings': {
    rel: 'admin_bookings',
    roles: ['admin'],
    select: () => 'id,date,slot_id,start_time,experience_id,pax,adults,children,infants,holder_name,holder_phone,lodging,booking_status,attendance_status,payable_cop,net_paid_cop,advisor_name,plan_name,notes,fulfillment,operator_name',
    sorts: { name: 'holder_name' },
    defaultSort: 'holder_name.asc',
    tiebreak: 'id.asc',
    filters: (p) => {
      const date = isIsoDate(p.get('date')) ? p.get('date')! : undefined
      const exp = en(p.get('experience'))
      if (!date || !exp) return ['id=is.null']
      return [`date=eq.${date}`, `experience_id=eq.${exp}`, 'booking_status=in.(confirmed,rescheduled,reschedule_requested,completed)']
    },
  },
  // Control de disponibilidad: reservas de la EMPRESA de sus productos autorizados (la vista recorta filas y columnas por rol y producto).
  'availability-bookings': {
    rel: 'availability_bookings',
    roles: ['availability'],
    select: () => 'id,date,experience_id,slot_id,start_time,turn,plan_name,holder_name,holder_phone,lodging,adults,children,infants,pax,booking_status,attendance_status,payable_cop,paid_cop,balance_cop,created_at',
    sorts: { date: 'date', name: 'holder_name' },
    defaultSort: 'date.asc',
    tiebreak: 'turn.asc,holder_name.asc',
    filters: (p) => {
      const out: string[] = []
      const from = isIsoDate(p.get('from')) ? p.get('from')! : undefined
      const to = isIsoDate(p.get('to')) ? p.get('to')! : undefined
      if (from) out.push(`date=gte.${from}`)
      if (to) out.push(`date=lte.${to}`)
      if (p.get('today') === '1') out.push(`date=eq.${todayInColombia()}`)
      const exp = en(p.get('experience'))
      if (exp) out.push(`experience_id=eq.${exp}`)
      const att = en(p.get('attendance'))
      if (att) out.push(`attendance_status=eq.${att}`)
      const q = cleanQuery(p.get('q'))
      if (q) out.push(`or=(holder_name.ilike.${enc(`*${q}*`)},holder_phone.ilike.${enc(`*${q}*`)},lodging.ilike.${enc(`*${q}*`)})`)
      return out
    },
  },
  // Conductor: su ruta de recogidas (reservas de la empresa de sus productos, SIN dinero; la vista recorta por rol y producto).
  'driver-bookings': {
    rel: 'driver_bookings',
    roles: ['driver'],
    select: () => 'id,date,experience_id,slot_id,start_time,turn,plan_name,holder_name,holder_phone,lodging,adults,children,infants,pax,booking_status,pickup_status,pickup_time,pickup_status_at,messaged_at,onway_at,source,seller,contact',
    sorts: { date: 'date', name: 'holder_name' },
    defaultSort: 'date.asc',
    tiebreak: 'turn.asc,lodging.asc,holder_name.asc',
    filters: (p) => {
      const out: string[] = []
      if (isIsoDate(p.get('from'))) out.push(`date=gte.${p.get('from')}`)
      if (isIsoDate(p.get('to'))) out.push(`date=lte.${p.get('to')}`)
      const exp = en(p.get('experience'))
      if (exp) out.push(`experience_id=eq.${exp}`)
      const st = en(p.get('pickup'))
      if (st === 'pending' || st === 'picked_up' || st === 'no_show') out.push(`pickup_status=eq.${st}`)
      const q = cleanQuery(p.get('q'))
      if (q) out.push(`or=(holder_name.ilike.${enc(`*${q}*`)},holder_phone.ilike.${enc(`*${q}*`)},lodging.ilike.${enc(`*${q}*`)})`)
      return out
    },
  },
  // Ventas de los aliados (lo que registran los usuarios de disponibilidad), con su detalle: el administrador ve todas; el guía y el
  // admin del operador, las de sus productos (la vista lo recorta; el vendedor no ve ninguna: usa su historial).
  'partner-sales': {
    rel: 'availability_partner_sales',
    roles: ['admin', 'availability'],
    select: () => 'id,created_at,experience_id,activity_date,turn,units,customer_name,lodging,contact,note,seller,seller_level,mine',
    sorts: { date: 'activity_date', created: 'created_at' },
    defaultSort: 'activity_date.asc',
    tiebreak: 'turn.asc,customer_name.asc',
    filters: (p) => {
      const out: string[] = []
      if (isIsoDate(p.get('from'))) out.push(`activity_date=gte.${p.get('from')}`)
      if (isIsoDate(p.get('to'))) out.push(`activity_date=lte.${p.get('to')}`)
      const exp = en(p.get('experience'))
      if (exp) out.push(`experience_id=eq.${exp}`)
      if (p.get('others') === '1') out.push('mine=eq.false')
      const q = cleanQuery(p.get('q'))
      if (q) out.push(`or=(customer_name.ilike.${enc(`*${q}*`)},seller.ilike.${enc(`*${q}*`)},lodging.ilike.${enc(`*${q}*`)},contact.ilike.${enc(`*${q}*`)})`)
      return out
    },
  },
  // Historial propio de unidades reportadas (la tabla tiene RLS: cada usuario ve solo lo suyo; el administrador, nada).
  'my-movements': {
    rel: 'my_inventory_movements',
    roles: ['availability'],
    select: () => 'id,created_at,experience_id,activity_date,turn,units,kind,corrects_id,note,net_units,customer_name',
    sorts: { created: 'created_at', date: 'activity_date' },
    defaultSort: 'created_at.desc',
    filters: (p) => {
      const out: string[] = []
      const exp = en(p.get('experience'))
      if (exp) out.push(`experience_id=eq.${exp}`)
      const kind = en(p.get('kind'))
      if (kind === 'sale' || kind === 'adjustment') out.push(`kind=eq.${kind}`)
      if (isIsoDate(p.get('from'))) out.push(`activity_date=gte.${p.get('from')}`)
      if (isIsoDate(p.get('to'))) out.push(`activity_date=lte.${p.get('to')}`)
      // Búsqueda por el nombre del cliente que anotó el proveedor (sus propias reservas).
      const q = cleanQuery(p.get('q'))
      if (q) out.push(`customer_name=ilike.${enc(`*${q}*`)}`)
      return out
    },
  },
  // Hotel y contacto que el proveedor anotó en sus ventas (RLS: solo los suyos). Se piden por los ids de las ventas que se ven.
  'my-sale-contacts': {
    rel: 'inventory_sale_contacts',
    roles: ['availability'],
    select: () => 'movement_id,lodging,contact,updated_at',
    sorts: { updated: 'updated_at' },
    defaultSort: 'updated_at.desc',
    filters: (p) => {
      const ids = (p.get('ids') ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200)
      return ids.length ? [`movement_id=in.(${ids.join(',')})`] : []
    },
  },
  // ¿Salió o no se presentó? de las ventas de aliados (RLS: las propias; el guía y el admin del operador, las de sus productos; el
  // administrador, todas). Se piden por los ids de las ventas que se ven. Sin fila = sin marcar.
  // «Ya lo atendí» de Pendientes (migración 20270211000000): cada persona lee solo sus marcas (la base lo exige con RLS).
  'pending-marks': {
    rel: 'pending_marks',
    roles: ['admin', 'advisor'],
    select: () => 'kind,item_id,sig,marked_at',
    sorts: { marked: 'marked_at' },
    defaultSort: 'marked_at.desc',
    tiebreak: 'item_id.asc',
    filters: (_p, s) => [`user_id=eq.${s.me.id}`],
  },
  'sale-attendance': {
    rel: 'inventory_sale_attendance',
    roles: ['admin', 'availability'],
    select: () => 'movement_id,status,updated_at',
    sorts: { updated: 'updated_at' },
    defaultSort: 'updated_at.desc',
    filters: (p) => {
      const ids = (p.get('ids') ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200)
      return ids.length ? [`movement_id=in.(${ids.join(',')})`] : ['movement_id=is.null']
    },
  },
  'ops-payments': {
    rel: 'ops_payments',
    roles: ['admin', 'advisor', 'provider'],
    select: () => 'id,booking_id,kind,status,amount_cop,method,occurred_at',
    sorts: { occurred: 'occurred_at' },
    defaultSort: 'occurred_at.asc',
    filters: (p) => (isUuid(p.get('booking')) ? [`booking_id=eq.${p.get('booking')}`] : []),
  },
  payments: {
    rel: 'payments',
    roles: ['admin'],
    select: () =>
      'id,booking_id,kind,status,amount_cop,method,provider_txn_id,reference,occurred_at,verification_result,error,note,source,reported_by,verified_by,verified_at,received_by,booking:bookings(holder_name,experience_id,date,commission_status,provider:providers!bookings_provider_id_fkey(name))',
    sorts: { occurred: 'occurred_at', amount: 'amount_cop' },
    defaultSort: 'occurred_at.desc',
    nameFields: ['reported_by', 'verified_by'],
    filters: (p) => {
      const out: string[] = []
      const st = en(p.get('status'))
      if (st) out.push(`status=eq.${st}`)
      const kind = en(p.get('kind'))
      if (kind) out.push(`kind=eq.${kind}`)
      // Transacciones en línea: solo las de una pasarela (bold | wompi) o las de ambas (online). Pagos: un medio manual (efectivo, …).
      const method = p.get('method')
      if (method === 'bold' || method === 'wompi' || (method && MANUAL_METHODS.has(method))) out.push(`method=eq.${method}`)
      else if (method === 'online') out.push('method=in.(bold,wompi)')
      if (isIsoDate(p.get('from'))) out.push(`occurred_at=gte.${enc(`${p.get('from')}T00:00:00-05:00`)}`)
      if (isIsoDate(p.get('to'))) out.push(`occurred_at=lt.${enc(`${nextDay(p.get('to')!)}T00:00:00-05:00`)}`)
      if (isUuid(p.get('booking'))) out.push(`booking_id=eq.${p.get('booking')}`)
      return out
    },
  },
  changes: {
    rel: 'my_changes',
    roles: ['admin', 'advisor', 'provider'],
    select: (s) =>
      s.me.role === 'admin'
        ? 'id,booking_id,kind,reason,reported_at,original_date,new_date,original_slot_id,new_slot_id,original_start_time,new_start_time,new_experience_id,evidence,approval_status,decided_at,admin_comment,holder_name,experience_id,booking_date,reported_by_name'
        : 'id,booking_id,kind,reason,reported_at,original_date,new_date,original_slot_id,new_slot_id,original_start_time,new_start_time,new_experience_id,approval_status,decided_at,admin_comment,holder_name,experience_id,booking_date',
    sorts: { reported: 'reported_at' },
    defaultSort: 'reported_at.desc',
    filters: (p) => {
      const out: string[] = []
      const st = en(p.get('status'))
      if (st) out.push(`approval_status=eq.${st}`)
      const kind = en(p.get('kind'))
      if (kind) out.push(`kind=eq.${kind}`)
      if (isUuid(p.get('booking'))) out.push(`booking_id=eq.${p.get('booking')}`)
      return out
    },
  },
  'experience-providers': { rel: 'experience_providers', roles: ['admin'], select: () => 'experience_id,provider_id', sorts: { exp: 'experience_id' }, defaultSort: 'experience_id.asc', filters: () => [] },
  // Proveedor y valor neto de cada producto: solo el administrador (el asesor no ve costos).
  'product-provider-net': { rel: 'product_provider_net', roles: ['admin'], select: () => 'product_id,provider_id,kind,amount_cop', sorts: { product: 'product_id' }, defaultSort: 'product_id.asc', filters: () => [] },
  // «Todo en la actividad» por producto (si se permite y el tope de personas): lo edita el administrador en Productos.
  'product-onsite-rules': { rel: 'product_onsite_rules', roles: ['admin', 'advisor'], select: () => 'product_id,allowed,max_pax', sorts: { product: 'product_id' }, defaultSort: 'product_id.asc', filters: () => [] },
  'sale-products': {
    rel: 'sale_products',
    roles: ['admin', 'advisor'],
    select: () => 'id,name,price_cop,duration_min,times,experience_id,active,sort,photo_url',
    sorts: { sort: 'sort', name: 'name' },
    defaultSort: 'sort.asc',
    // El asesor solo ve los productos activos; el administrador ve todos (?active=1 para solo activos).
    filters: (p, session) => (session.me.role !== 'admin' || p.get('active') === '1' ? ['active=eq.true'] : []),
  },
  // Cotizaciones (Reservas → Cotizaciones). Estado: open | sold | cancelled; «vencida», «vista» y «pagó en línea» se calculan en el panel
  // (expired = abierta con la vigencia pasada; paid = abierta con un pago en línea por convertir).
  quotes: {
    rel: 'quotes',
    roles: ['admin', 'advisor'],
    select: () => 'id,number,status,channel,first_name,last_name,phone,wa_username,valid_until,total_cop,deposit_cop,created_by,created_at,sent_at,first_viewed_at,last_viewed_at,views,sold_at,online_paid_cop,convert_error,group_id,cancel_reason,renew_requested_at,items:quote_items(name,date,position)',
    sorts: { created_at: 'created_at', valid_until: 'valid_until', total_cop: 'total_cop' },
    defaultSort: 'created_at.desc',
    nameFields: ['created_by'],
    filters: (p, session) => {
      const out: string[] = []
      const st = p.get('status')
      const today = todayInColombia()
      if (st === 'open') out.push('status=eq.open', `valid_until=gte.${today}`, 'online_paid_cop=is.null')
      else if (st === 'expired') out.push('status=eq.open', `valid_until=lt.${today}`, 'online_paid_cop=is.null')
      else if (st === 'paid') out.push('status=eq.open', 'online_paid_cop=not.is.null')
      else if (st === 'sold' || st === 'cancelled') out.push(`status=eq.${st}`)
      if (p.get('mine') === '1') out.push(`created_by=eq.${session.me.id}`)
      const q = cleanQuery(p.get('q'))
      if (q) {
        // Por nombre, apellido, usuario de WhatsApp, celular (3+ dígitos) o código (COT-0012, 12).
        const d = q.replace(/\D/g, '')
        const n = /^(?:cot-?\s*)?0*(\d{1,7})$/i.exec(q)
        out.push(`or=(${[`first_name.ilike.${enc(`*${q}*`)}`, `last_name.ilike.${enc(`*${q}*`)}`, `wa_username.ilike.${enc(`*${q.replace(/^@+/, '')}*`)}`, ...(d.length >= 3 ? [`phone.ilike.${enc(`*${d}*`)}`] : []), ...(n ? [`number.eq.${n[1]}`] : [])].join(',')})`)
      }
      return out
    },
  },
  providers: { rel: 'providers', roles: ['admin'], select: () => '*', sorts: { name: 'name' }, defaultSort: 'name.asc', filters: () => [] },
  rules: {
    rel: 'commission_rules',
    roles: ['admin'],
    select: () => '*,provider:providers(name)',
    sorts: { created: 'created_at', from: 'valid_from' },
    defaultSort: 'valid_from.desc',
    filters: (p) => (isUuid(p.get('provider')) ? [`provider_id=eq.${p.get('provider')}`] : []),
  },
  settlements: {
    rel: 'provider_settlements',
    roles: ['admin'],
    select: () => '*,provider:providers(name)',
    sorts: { created: 'created_at' },
    defaultSort: 'created_at.desc',
    filters: (p) => {
      const out: string[] = []
      if (isUuid(p.get('provider'))) out.push(`provider_id=eq.${p.get('provider')}`)
      const st = en(p.get('status'))
      if (st) out.push(`status=eq.${st}`)
      return out
    },
  },
  closings: {
    rel: 'month_closings',
    roles: ['admin'],
    select: () => 'id,period,version,status,approved_at,approved_by,notes,totals:snapshot->totals',
    sorts: { period: 'period' },
    defaultSort: 'period.desc',
    filters: () => [],
  },
  audit: {
    rel: 'audit_log',
    roles: ['admin'],
    select: () => '*',
    sorts: { at: 'at' },
    defaultSort: 'at.desc',
    nameFields: ['actor_id'],
    filters: (p) => {
      const out: string[] = []
      const table = en(p.get('table'))
      if (table) out.push(`table_name=eq.${table}`)
      const rec = p.get('record')
      if (rec && /^[0-9a-f-]{36}$/i.test(rec)) out.push(`record_id=eq.${rec}`)
      if (isUuid(p.get('actor'))) out.push(`actor_id=eq.${p.get('actor')}`)
      if (isIsoDate(p.get('from'))) out.push(`at=gte.${enc(`${p.get('from')}T00:00:00-05:00`)}`)
      if (isIsoDate(p.get('to'))) out.push(`at=lt.${enc(`${nextDay(p.get('to')!)}T00:00:00-05:00`)}`)
      return out
    },
  },
  integrations: {
    rel: 'integration_log',
    roles: ['admin'],
    select: () => '*',
    sorts: { at: 'at' },
    defaultSort: 'at.desc',
    filters: (p) => {
      const out: string[] = []
      if (p.get('open') === '1') out.push('resolved_at=is.null')
      const srcParam = p.get('source')
      if (srcParam && /^[a-z]{1,20}(,[a-z]{1,20}){0,4}$/.test(srcParam)) out.push(srcParam.includes(',') ? `source=in.(${srcParam})` : `source=eq.${srcParam}`)
      return out
    },
  },
}

/** Parámetros de paginación: página 1..n, tamaño 1..100. */
export function pageParams(p: URLSearchParams): { page: number; size: number; range: [number, number] } {
  const page = Math.max(1, Math.min(10_000, Number.parseInt(p.get('page') ?? '1', 10) || 1))
  const size = Math.max(1, Math.min(100, Number.parseInt(p.get('size') ?? '25', 10) || 25))
  return { page, size, range: [(page - 1) * size, page * size - 1] }
}

export function orderParam(def: ListDef, p: URLSearchParams): string {
  const [key, dir] = (p.get('sort') ?? '').split('.')
  const col = key ? def.sorts[key] : undefined
  const order = col ? `${col}.${dir === 'asc' ? 'asc' : 'desc'}` : def.defaultSort
  return def.tiebreak ? `${order},${def.tiebreak}` : order
}
