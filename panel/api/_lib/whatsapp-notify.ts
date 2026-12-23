import { clientConversationFast, type ChatHint } from './clientChat.js'
import { formatCOP } from '../../src/lib/format.js'
import { experienceById } from '../../src/config/experiences.js'
import { formatTime } from '../../src/lib/dates.js'
import { bookingLabels } from './email.js'
import { env } from './env.js'
import { getBooking, rest, type BookingRow, type LeadItem, type LeadRow, type ProspectReminderRow } from './store.js'
import { getGroup } from './groups.js'
import { logIntegration } from './integration-log.js'
import { alertRecipients, bookingAlertNumbers, ownerOrAdminNumbers, rowsForRecipient, type AlertRecipient } from './recipients.js'
import { fetchTemplate, routeConversation, sendTemplate, toE164, type SendResult } from './superchat.js'
import { panelIdsFor, pickTemplate, type TemplateIds } from './templates.js'
import { pendingSiteTemplateId } from './gateway.js'

export type WaKind = 'paidCustomer' | 'pendingCustomer' | 'paidAdvisor' | 'closedAdvisor' | 'operatorChangeAdvisor' | 'receiptAdvisor' | 'pendingAdvisor' | 'leadCustomer' | 'prospectReminder' | 'quoteExpiry' | 'reviewRequest' | 'onsiteCustomer' | 'paymentReceived' | 'dayBefore' | 'cancelCustomer' | 'confirmCustomer' | 'quotePdf'

export interface WaMessage {
  kind: WaKind
  /** Número del destinatario en formato E.164. */
  to: string
  /** Valores en el orden de las posiciones de la plantilla (cuerpo y, al final, el botón de enlace dinámico). */
  variables: string[]
  /** Plantilla distinta a la del tipo (p. ej. «completa tu pago» de Wompi, cuyo botón abre nuestra web y no el checkout de Bold). */
  templateId?: string
  /** Mensaje al cliente que confirma una compra: las experiencias que compró (la etiqueta de su tour en Superchat, ver `customerRoute`). */
  experiences?: string[]
  /** Avisos al equipo: cómo encontrar el chat del cliente en Superchat si no tiene celular (usuario de WhatsApp o su conversación). */
  chat?: ChatHint
}

/**
 * Cuántas variables espera cada plantilla (ver docs/whatsapp-plantillas.md): las del cuerpo y las de botones dinámicos.
 * Sirve para comprobar que lo que enviamos coincide con lo que se creó en Superchat.
 */
export const EXPECTED_VARIABLES: Record<WaKind, { body: number; buttons: number }> = {
  paidCustomer: { body: 6, buttons: 0 },
  pendingCustomer: { body: 4, buttons: 1 },
  paidAdvisor: { body: 2, buttons: 1 },
  /** Al equipo, cuando un pago aprobado deja la reserva en $0 (`alerta_reserva_cerrada`): cliente, detalle del cierre (a quién se le pagó el saldo) y el chat. */
  closedAdvisor: { body: 2, buttons: 1 },
  /** A quien deja de operar una reserva (`aviso_cambio_operador`): la venta pasó a un operador alternativo. Cliente y detalle; sin botones. */
  operatorChangeAdvisor: { body: 2, buttons: 0 },
  /** Al equipo, cuando la IA detecta un comprobante de pago en el chat (`parasail_alerta_comprobante`): cliente, lo que dice el comprobante y el chat. */
  receiptAdvisor: { body: 2, buttons: 1 },
  pendingAdvisor: { body: 2, buttons: 1 },
  /** Al cliente que dejó sus datos y no pagó (`recordatorio_reserva`): nombre y lo que estaba reservando. Con botones fijos sin variables (respuestas rápidas y enlace a la web). */
  leadCustomer: { body: 2, buttons: 0 },
  /** Al potencial de Superchat el día que el asesor programó (`recordatorio_potencial`): nombre y su plan. Sin botones: responde por el chat. */
  prospectReminder: { body: 2, buttons: 0 },
  /**
   * Al cliente un día antes de que venza su cotización (`cotizacion_por_vencer`, si el asesor activó «recordarle»): nombre, su plan y cuándo
   * vence, y el botón «Ver cotización» con el código del enlace. Se adapta: una plantilla con menos variables recibe solo las primeras.
   */
  quoteExpiry: { body: 3, buttons: 1 },
  /**
   * Encuesta después de la experiencia (`encuesta_experiencia`, Postventa): nombre y sus experiencias, y el botón «Calificar» con el código
   * del enlace (/opina/<código>). Se adapta: una plantilla con menos variables recibe solo las primeras.
   */
  reviewRequest: { body: 2, buttons: 1 },
  /**
   * Venta rápida SIN ABONO, al registrarla (`reserva_pago_en_sitio`): nombre, experiencia, fecha y horario, personas y valor a pagar al guía.
   * Botones fijos (respuesta «Confirmo mi asistencia» y enlace a la política de cancelación). Se adapta a una plantilla con menos variables.
   */
  onsiteCustomer: { body: 5, buttons: 0 },
  /** Cuando un pago aprobado deja la reserva pagada (`pago_recibido`): nombre, monto del pago y la experiencia con su fecha. Se adapta. */
  paymentReceived: { body: 3, buttons: 0 },
  /** El día anterior, a las reservas sin ningún pago (`recordatorio_reserva_manana`): nombre, experiencia, «a las 5:00 p. m.» y el valor. Se adapta. */
  dayBefore: { body: 4, buttons: 0 },
  /** Al anular una reserva o cotización sin pagar (`reserva_cancelada`, sin botones): nombre y lo que reservó. Se adapta. */
  cancelCustomer: { body: 2, buttons: 0 },
  /** Recordatorio de confirmación desde la cotización (`confirma_tu_reserva`, Marketing): nombre, lo que reservó, abono y el botón al enlace de la cotización. Se adapta. */
  confirmCustomer: { body: 3, buttons: 1 },
  /** La cotización con plantilla (`cotizacion_pdf`): PDF de encabezado, nombre, plan y el botón al enlace. Para fuera de la ventana de 24 h. */
  quotePdf: { body: 2, buttons: 1 },
}

/** Variables que el código envía hoy a cada plantilla. */
export const expectedVariables = (kind: WaKind): { body: number; buttons: number } => EXPECTED_VARIABLES[kind]

/**
 * Recordatorios al cliente que se adaptan a la plantilla de Superchat: el código arma nombre y detalle (lo que reservaba o su plan), pero
 * envía solo las que la plantilla tenga, en ese orden: 0 (un mensaje genérico, p. ej. `reactivacion_viaje_proximo`), 1 (solo el nombre)
 * o 2. Así se puede usar una plantilla ya aprobada sin variables. El resto de plantillas lleva siempre sus variables fijas.
 */
export const ADAPTIVE_KINDS: ReadonlySet<WaKind> = new Set<WaKind>(['leadCustomer', 'prospectReminder', 'quoteExpiry', 'reviewRequest', 'onsiteCustomer', 'paymentReceived', 'dayBefore', 'closedAdvisor', 'cancelCustomer', 'confirmCustomer'])

/** Cuántas variables envía el código a una plantilla que tiene `inTemplate`. */
export function variablesToSend(kind: WaKind, inTemplate: number): number {
  const e = expectedVariables(kind)
  return ADAPTIVE_KINDS.has(kind) ? Math.min(e.body + e.buttons, inTemplate) : e.body + e.buttons
}

/** WhatsApp rechaza variables vacías, con saltos de línea o tabulaciones. */
const clean = (s: string): string => s.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim() || '-'

export const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? full

/** Textos cortos para los avisos al asesor ("vie, 30 oct", "Parasail", "5:00 a. m."). */
const SHORT_NAMES: Record<string, string> = { parasail: 'Parasail' }
export const shortExperienceName = (id: string) => SHORT_NAMES[id] ?? id
const shortExperience = (b: BookingRow) => SHORT_NAMES[b.experience_id] ?? b.experience_id
/** "2026-10-30" → "vie 30 oct". */
export const shortDate = (iso: string) => {
  const parts = new Intl.DateTimeFormat('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).formatToParts(new Date(`${iso}T12:00:00Z`))
  const get = (t: string) => parts.find((p) => p.type === t)?.value.replace('.', '') ?? ''
  return `${get('weekday')} ${get('day')} ${get('month')}`
}
const startHour = (b: BookingRow) => {
  const slot = experienceById(b.experience_id as never)?.slots.find((s) => s.id === b.slot_id)
  const t = slot?.startTime
  return t ? formatTime(t, 'es') : ''
}

/**
 * Los datos del cliente y de la reserva que completan un aviso al equipo (pago pendiente o venta): documento, correo, quién vendió
 * y la nota. Lo que no hay, no sale. Las notas se recortan (la variable de la plantilla tiene un límite).
 */
export function customerExtras(r: { holder_document?: string | null; holder_email?: string | null; notes?: string | null }, seller?: string | null): string[] {
  const notes = (r.notes ?? '').replace(/\s+/g, ' ').trim()
  return [
    r.holder_document?.trim() ? `Doc. ${r.holder_document.trim()}` : '',
    r.holder_email?.trim() ? `Correo: ${r.holder_email.trim()}` : '',
    seller?.trim() ? `Vendió: ${seller.trim()}` : '',
    notes ? `Nota: ${notes.length > 140 ? `${notes.slice(0, 139)}…` : notes}` : '',
  ].filter(Boolean)
}
/** El detalle de un aviso al equipo, con un tope (la plantilla no admite textos muy largos). */
export const detailLine = (parts: string[]): string => {
  const t = parts.filter(Boolean).join(' · ')
  return t.length > 700 ? `${t.slice(0, 699)}…` : t
}

export const messages = (list: { kind: WaKind; to: string | null; variables: string[]; templateId?: string; experiences?: string[]; chat?: ChatHint }[]): WaMessage[] =>
  list.flatMap((m) => (m.to ? [{
    kind: m.kind, to: m.to, variables: m.variables.map(clean),
    ...(m.templateId ? { templateId: m.templateId } : {}),
    ...(m.chat ? { chat: m.chat } : {}),
    ...(m.experiences?.length ? { experiences: [...new Set(m.experiences)] } : {}),
  }] : []))

/**
 * Cuando el cliente paga: confirmación al cliente y aviso de venta pagada a cada número de `advisors`.
 * Los números salen de «Avisos WhatsApp» del panel (ver `alertNumbers`); sin indicarlos se usa ADVISOR_WHATSAPP.
 */
export function buildPaidMessages(b: BookingRow, advisors: string[] = env.advisorWhatsapp()): WaMessage[] {
  const l = bookingLabels(b, 'es')
  const clientDigits = b.holder_phone.replace(/\D/g, '')
  return messages([
    { kind: 'paidCustomer', to: toE164(b.holder_phone), variables: [firstName(b.holder_name), l.experience, `${l.date} · ${l.time}`, l.people, l.paid, l.balance], experiences: [b.experience_id] },
    // Aviso corto: Cliente + Detalle en una línea cada uno (Meta exige más de 6 palabras fijas por variable).
    ...advisors.map((to) => ({
      kind: 'paidAdvisor' as const,
      to,
      variables: [
        `${b.holder_name} · ${b.holder_phone}`,
        detailLine([shortExperience(b), shortDate(b.date), startHour(b), l.people, `Pagó ${l.paid}`, `Resta ${l.balance}`, ...customerExtras(b)]),
        clientDigits,
      ],
    })),
  ])
}

/** Cuando el cliente deja el pago sin terminar: recordatorio con el link al cliente y aviso de pago pendiente a cada número de `advisors`. */
export function buildPendingMessages(b: BookingRow, advisors: (string | AlertRecipient)[] = env.advisorWhatsapp(), group: BookingRow[] = [b], siteTemplate: string | undefined = env.superchatPendingSiteTemplate()): WaMessage[] {
  const l = bookingLabels(b, 'es')
  const clientDigits = b.holder_phone.replace(/\D/g, '')
  // Compra con varias actividades: un solo link por la suma de los anticipos; el aviso las nombra todas.
  const several = group.length > 1
  const due = formatCOP(group.reduce((sum, r) => sum + r.amount_due_cop, 0))
  const names = group.map((r) => bookingLabels(r, 'es').experience).join(' + ')
  const dates = new Set(group.map((r) => r.date)).size > 1 ? 'varias fechas' : l.date
  // Al equipo: cada asesor solo con las actividades que tiene encendidas (Configuración → Notificaciones).
  const advisorDetail = (mine: BookingRow[]): string => {
    const one = mine.length === 1 ? mine[0]! : null
    return detailLine([
      'Reserva web sin pagar',
      one
        ? [shortExperience(one), shortDate(one.date), startHour(one), bookingLabels(one, 'es').people].filter(Boolean).join(' · ')
        : mine.map((r) => [shortExperience(r), shortDate(r.date), startHour(r), bookingLabels(r, 'es').people].filter(Boolean).join(' ')).join(' + '),
      `Total ${formatCOP(mine.reduce((n, r) => n + r.total_cop - (r.discount_cop ?? 0), 0))}`,
      `Anticipo sin pagar ${formatCOP(mine.reduce((n, r) => n + r.amount_due_cop, 0))}`,
      ...customerExtras(b),
    ])
  }
  return messages([
    // El botón "Completar pago" necesita el código del link de Bold (LNK_…); sin él no hay recordatorio útil.
    // Wompi: su checkout no tiene una dirección fija para el botón, así que va a NUESTRA web (/?reserva=<id>, «Continuar mi pago» con el
    // link vigente) con su propia plantilla (`parasail_pago_pendiente_web`: la crea el panel o va en SUPERCHAT_TPL_PENDING_CUSTOMER_SITE). Sin ella, al cliente no se le envía (el asesor sí recibe su aviso).
    b.pay_provider === 'wompi'
      ? { kind: 'pendingCustomer', to: b.bold_link_id && siteTemplate ? toE164(b.holder_phone) : null, templateId: siteTemplate, variables: [firstName(b.holder_name), several ? names : l.experience, several ? dates : l.date, several ? due : l.paid, b.id] }
      : { kind: 'pendingCustomer', to: b.bold_link_id ? toE164(b.holder_phone) : null, variables: [firstName(b.holder_name), several ? names : l.experience, several ? dates : l.date, several ? due : l.paid, b.bold_link_id ?? ''] },
    ...advisors.flatMap((a) => {
      const { phone, products, providerId } = typeof a === 'string' ? { phone: a, products: null, providerId: null } : a
      const mine = rowsForRecipient(group, products, providerId)
      return mine.length ? [{ kind: 'pendingAdvisor' as const, to: phone, variables: [`${b.holder_name} · ${b.holder_phone}`, advisorDetail(mine), clientDigits] }] : []
    }),
  ])
}

/**
 * Cliente que dejó sus datos, llegó al resumen y no pagó (aún no hay reserva ni link de pago):
 *  - al cliente, un recordatorio por WhatsApp (`leadCustomer`): si responde, el chat queda en el buzón web;
 *  - a cada número de `advisors`, el aviso de «pago pendiente» (`pendingAdvisor`) dejando claro que no llegó a pagar, con el botón para abrir el chat.
 */
export function buildLeadMessages(l: LeadRow, advisors: (string | AlertRecipient)[] = env.advisorWhatsapp()): WaMessage[] {
  const clientDigits = l.holder_phone.replace(/\D/g, '')
  const items = l.items ?? []
  const people = (i: LeadItem) =>
    `${i.adults} ${i.adults === 1 ? 'adulto' : 'adultos'}${i.children ? ` + ${i.children} ${i.children === 1 ? 'niño' : 'niños'}` : ''}${i.infants ? ` + ${i.infants} ${i.infants === 1 ? 'infante' : 'infantes'}` : ''}`
  // Cada asesor solo con las actividades que tiene encendidas: si le toca solo una parte, el resumen y el total son de esa parte.
  const forAdvisor = (products: string[] | null): { summary: string; total: number } | null => {
    const mine = rowsForRecipient(items, products)
    if (!products || !items.length || mine.length === items.length) return { summary: l.summary, total: l.total_cop }
    if (!mine.length) return null
    return { summary: mine.map((i) => `${shortExperienceName(i.experience_id)} · ${shortDate(i.date)} · ${people(i)}`).join(' + '), total: mine.reduce((n, i) => n + i.total_cop, 0) }
  }
  return messages([
    { kind: 'leadCustomer', to: toE164(l.holder_phone), variables: [firstName(l.holder_name), l.summary] },
    ...advisors.flatMap((a) => {
      const { phone, products } = typeof a === 'string' ? { phone: a, products: null } : a
      const v = forAdvisor(products)
      return v ? [{ kind: 'pendingAdvisor' as const, to: phone, variables: [`${l.holder_name} · ${l.holder_phone}`, detailLine(['Dejó sus datos y no pagó', v.summary, `Total ${formatCOP(v.total)}`, ...customerExtras(l)]), clientDigits] }] : []
    }),
  ])
}

/**
 * Potencial de Superchat el día del recordatorio que el asesor programó (con «enviar la plantilla» activado):
 *  - al cliente, la plantilla `prospectReminder` (nombre y su plan: «Parasail para el dom 15 nov · 2 personas») si hay un número válido;
 *  - a cada número de `advisors` (el asesor dueño del potencial; ver `ownerOrAdminNumbers`), el aviso «Hoy toca recordarle» (plantilla `pendingAdvisor`) con el botón para abrir el chat, y si no hubo
 *    número o plantilla lo dice, para que el asesor le escriba a mano.
 */
export function buildProspectMessages(p: ProspectReminderRow, advisors: string[] = env.advisorWhatsapp()): WaMessage[] {
  const phone = toE164(p.holder_phone)
  const plan = [p.plan || 'tu plan', p.plan_date ? `para el ${shortDate(p.plan_date)}` : '', p.pax ? `${p.pax} ${p.pax === 1 ? 'persona' : 'personas'}` : ''].filter(Boolean)
  const planText = plan.length > 1 ? `${plan[0]} ${plan.slice(1).join(' · ')}` : plan[0]!
  const digits = p.holder_phone.replace(/\D/g, '')
  return messages([
    { kind: 'prospectReminder', to: phone, variables: [firstName(p.holder_name), planText] },
    ...advisors.map((to) => ({
      kind: 'pendingAdvisor' as const,
      to,
      variables: [`${p.holder_name} · ${p.holder_phone || p.wa_username || 'sin número'}`, [`Hoy toca recordarle`, planText, phone ? 'Se le envió la plantilla' : 'Sin número: escríbele a mano'].join(' · '), digits || '0'],
      chat: { username: p.wa_username },
    })),
  ])
}

/** Celular de una venta manual: sin indicativo ("3001234567") es colombiano; con "+" o 57 delante se respeta. */
export function manualPhoneE164(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  return toE164(digits.length === 10 && digits.startsWith('3') ? `57${digits}` : digits)
}

/** Canal de la venta manual, para el aviso al equipo. */
const MANUAL_CHANNEL: Record<string, string> = { whatsapp: 'Venta manual por WhatsApp', call: 'Venta manual por llamada' }

/**
 * Venta manual (panel → Nueva venta): la misma confirmación que recibe quien paga en línea, al cliente, y el mismo aviso de
 * venta pagada (`alerta_venta_pagada`) a cada número de `advisors` (lista «Avisos WhatsApp» del panel). El plan, la hora y el
 * saldo salen de lo registrado, descuento incluido; sin abono se muestra $0 y todo el valor como saldo.
 *
 * Venta con varios productos (cotización convertida: una reserva por producto, mismo `group_id`): pasar todas en `group`.
 * Sale UN solo mensaje al cliente y UNO a cada asesor con todos los productos, abono y saldo sumados. Antes salía uno por
 * producto al mismo tiempo y Superchat rechazaba todos menos el primero (409): el cliente se quedaba sin la mayoría.
 */
export function buildManualSaleMessages(
  b: BookingRow,
  advisors: (string | AlertRecipient)[] = env.advisorWhatsapp(),
  group: BookingRow[] = [b],
  opts: { seller?: string | null; operators?: Record<string, string>; note?: string; customerChat?: string | null } = {},
): WaMessage[] {
  const items = group.length ? group : [b]
  // Sin celular (el cliente solo dejó su usuario de WhatsApp): la confirmación va a su chat de Superchat (`ch_…`) si se conoce.
  const phone = manualPhoneE164(b.holder_phone)
  const customer = phone ?? (opts.customerChat && /^ch_[A-Za-z0-9]{1,64}$/.test(opts.customerChat) ? opts.customerChat : null)
  const channel = MANUAL_CHANNEL[b.sale_channel ?? ''] ?? 'Venta manual'
  const rowsOf = (list: BookingRow[]) => list.map((r) => {
    const l = bookingLabels(r, 'es')
    return {
      r,
      l,
      plan: r.plan_name || l.experience,
      time: r.start_time ? formatTime(r.start_time, 'es') : '',
      paid: r.amount_due_cop,
      balance: Math.max(r.total_cop - (r.discount_cop ?? 0) - r.amount_due_cop, 0),
    }
  })
  type Row = ReturnType<typeof rowsOf>[number]
  const sum = (rs: Row[], k: 'paid' | 'balance') => rs.reduce((n, x) => n + x[k], 0)
  const rows = rowsOf(items)
  const paid = sum(rows, 'paid')
  const balance = sum(rows, 'balance')
  // Venta rápida SIN ABONO (le paga al guía el día de la experiencia): su propia plantilla al cliente (no «Pagaste hoy $0») y, al equipo,
  // el aviso de pago pendiente (no el de venta pagada). Lo decide la venta completa, no lo que le toca a cada asesor.
  const onsite = paid <= 0
  // Botón «Abrir chat con el cliente»: solo dígitos, con indicativo (un celular colombiano sin +57 se completa).
  const chatDigits = (phone ?? b.holder_phone).replace(/\D/g, '')

  /**
   * El aviso al equipo lleva TODO lo de los productos que le tocan a ese asesor: canal, qué, cuándo, personas, la plata (solo de esos
   * productos) y los datos del cliente (documento, correo), quién vendió y la nota de esos productos.
   */
  const advisorDetail = (mine: Row[]): string => {
    const extras = customerExtras({ ...b, notes: [...new Set(mine.map((x) => x.r.notes?.trim()).filter(Boolean))].join(' · ') || null }, opts.seller)
    // Venta con operador alternativo (por fuera de la capacidad habitual): que el equipo sepa quién la opera.
    const alt = [...new Set(mine.filter((x) => x.r.fulfillment === 'alternative').map((x) => (x.r.operator_id && opts.operators?.[x.r.operator_id]) || 'por confirmar'))]
    if (alt.length) extras.unshift(`🔁 Operador alterno: ${alt.join(', ')}`)
    const what = mine.length === 1
      ? [mine[0]!.plan, shortDate(mine[0]!.r.date), mine[0]!.time, mine[0]!.l.people]
      : [`${mine.length} productos: ${mine.map((x) => [x.plan, shortDate(x.r.date), x.time, x.l.people].filter(Boolean).join(' ')).join(' / ')}`]
    // `note`: lo que encabeza el aviso cuando no es una venta nueva (p. ej. «Ahora la operan ustedes» al volver de un operador alterno).
    const head = opts.note ? [opts.note] : []
    return detailLine(onsite
      ? [...head, channel, 'Venta rápida sin abono · paga al guía', ...what, `Valor ${formatCOP(sum(mine, 'balance'))}`, ...extras]
      : [...head, channel, ...what, `Pagó ${formatCOP(sum(mine, 'paid'))}`, `Resta ${formatCOP(sum(mine, 'balance'))}`, ...extras])
  }
  // Cada asesor recibe solo los productos que tiene encendidos (Configuración → Notificaciones): quien solo tiene parasail no ve el parasail.
  const toAdvisors = advisors.flatMap((a) => {
    const { phone, products, providerId } = typeof a === 'string' ? { phone: a, products: null, providerId: null } : a
    const allowed = new Set(rowsForRecipient(items, products, providerId))
    const mine = rows.filter((x) => allowed.has(x.r))
    if (!mine.length) return []
    return [{ kind: onsite ? ('pendingAdvisor' as const) : ('paidAdvisor' as const), to: phone, variables: [`${b.holder_name} · ${b.holder_phone}`, advisorDetail(mine), chatDigits] }]
  })
  // Lo que compró: la etiqueta de cada tour en su chat de Superchat.
  const experiences = items.map((r) => r.experience_id)
  const toCustomer = (plan: string, when: string, people: string) =>
    onsite
      ? { kind: 'onsiteCustomer' as const, to: customer, variables: [firstName(b.holder_name), plan, when, people, formatCOP(balance)], experiences }
      : { kind: 'paidCustomer' as const, to: customer, variables: [firstName(b.holder_name), plan, when, people, formatCOP(paid), formatCOP(balance)], experiences }

  if (rows.length === 1) {
    const x = rows[0]!
    return messages([toCustomer(x.plan, x.time ? `${x.l.date} · ${x.time}` : x.l.date, x.l.people), ...toAdvisors])
  }

  // Varios productos: cada uno con su hora y personas («1) Parasail (5:00 a. m., 3 adultos) · 2) …»); con fechas distintas, también su día.
  const dates = [...new Set(rows.map((x) => x.r.date))].sort()
  const oneDay = dates.length === 1
  const plans = rows
    .map((x, i) => `${i + 1}) ${x.plan} (${[oneDay ? '' : shortDate(x.r.date), x.time, x.l.people].filter(Boolean).join(', ')})`)
    .join(' · ')
  const dateText = oneDay ? rows[0]!.l.date : dates.map((d) => rows.find((x) => x.r.date === d)!.l.date).join(' y ')
  const peopleSet = [...new Set(rows.map((x) => x.l.people))]
  const people = peopleSet.length === 1 ? peopleSet[0]! : 'las indicadas en cada experiencia'
  return messages([toCustomer(plans, dateText, people), ...toAdvisors])
}

/** Nombre de cada operador de las reservas con operador alternativo (para el aviso al equipo). Si no se puede leer, el aviso sale igual. */
async function operatorNames(rows: BookingRow[]): Promise<Record<string, string>> {
  const ids = [...new Set(rows.filter((r) => r.fulfillment === 'alternative').map((r) => r.operator_id).filter((v): v is string => !!v && /^[0-9a-f-]{36}$/i.test(v)))]
  if (!ids.length) return {}
  try {
    const res = await rest(`providers?id=in.(${ids.join(',')})&select=id,name`)
    return Object.fromEntries(((await res.json()) as { id: string; name: string }[]).map((p) => [p.id, p.name]))
  } catch {
    return {}
  }
}

/** El nombre de quien vendió (para el aviso al equipo). Si no se puede leer, el aviso sale igual, sin él. */
async function sellerName(id: string | null | undefined): Promise<string | null> {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null
  try {
    const res = await rest(`staff?user_id=eq.${id}&select=full_name`)
    return ((await res.json()) as { full_name?: string }[])[0]?.full_name ?? null
  } catch {
    return null
  }
}

/**
 * El chat de Superchat (`ch_…`) del cliente que solo dejó su usuario de WhatsApp: el de la cotización de la que salieron estas reservas.
 * null si no viene de una cotización, si la cotización no lo tiene o si no se puede leer (la venta sigue sin confirmación al cliente).
 */
async function quoteChatOf(bookingIds: string[]): Promise<string | null> {
  const ids = bookingIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id))
  if (!ids.length) return null
  try {
    const items = (await (await rest(`quote_items?booking_id=in.(${ids.join(',')})&select=quote_id&limit=1`)).json()) as { quote_id: string }[]
    const quoteId = items[0]?.quote_id
    if (!quoteId || !/^[0-9a-f-]{36}$/i.test(quoteId)) return null
    const q = (await (await rest(`quotes?id=eq.${quoteId}&select=wa_handle_id`)).json()) as { wa_handle_id: string | null }[]
    const h = q[0]?.wa_handle_id
    return h && /^ch_[A-Za-z0-9]{1,64}$/.test(h) ? h : null
  } catch {
    return null
  }
}

/**
 * Tras registrar una venta manual: confirmación por WhatsApp al cliente y aviso de venta pagada al equipo.
 * Una venta con varios productos (mismo `group_id`) manda UN mensaje con todos: solo lo envía la reserva que encabeza el grupo
 * (su id es el `group_id`); llamarla con las demás no hace nada, así los que recorren cada reserva no repiten el envío.
 * Nunca lanza (un fallo queda en la bitácora de integraciones).
 */
export async function notifyManualSale(bookingId: string): Promise<void> {
  try {
    const b = await getBooking(bookingId)
    if (!b || b.source !== 'manual') return
    if (b.group_id && b.group_id !== b.id) return
    const group = (await getGroup(b)).filter((r) => r.source === 'manual')
    if (!group.some((r) => r.id === b.id)) group.unshift(b)
    // La que encabeza primero; el resto en el orden en que se crearon.
    group.sort((x, y) => (x.id === b.id ? -1 : y.id === b.id ? 1 : 0))
    // Sin abono, el aviso al equipo es el de pago pendiente: le llega a quien tiene encendido ese aviso.
    const onsite = group.reduce((sum, r) => sum + r.amount_due_cop, 0) <= 0
    const list = buildManualSaleMessages(b, await alertRecipients(onsite ? 'pendingAdvisor' : 'paidAdvisor', [...new Set(group.map((r) => r.experience_id))]), group, {
      seller: await sellerName(b.advisor_id),
      operators: await operatorNames(group),
      // Cliente sin celular que solo dejó su usuario de WhatsApp: el chat de Superchat de su cotización.
      customerChat: manualPhoneE164(b.holder_phone) ? null : await quoteChatOf(group.map((r) => r.id)),
    })
    if (!list.some((m) => m.kind === 'paidCustomer' || m.kind === 'onsiteCustomer')) {
      await logIntegration('whatsapp', 'error', `${onsite ? 'onsiteCustomer' : 'paidCustomer'}: venta manual sin celular válido ni chat de Superchat; no se envió la confirmación al cliente`, { bookingId })
    }
    // Al cliente: igual que una venta web pagada, su chat pasa al buzón web con «Confirmada» y la etiqueta del tour (salen «Cotizacion», «Pago pendiente» y «Potencial»).
    if (list.length) await sendMessages(list, bookingId)
  } catch (e) {
    console.error('[whatsapp] venta manual', e)
  }
}

const maskPhone = (p: string): string => (p.startsWith('ch_') ? 'su chat de WhatsApp (usuario)' : `…${p.replace(/\D/g, '').slice(-4)}`)

/**
 * Para los recordatorios que se adaptan (`ADAPTIVE_KINDS`), lee su plantilla en Superchat y devuelve cuántas variables enviar.
 * Si no se puede leer, no devuelve nada para ese tipo y se envía todo como siempre (Superchat dirá si no coincide).
 */
async function adaptiveCounts(list: WaMessage[], panel: TemplateIds): Promise<Map<WaKind, { count: number; headerFileId?: string }>> {
  const out = new Map<WaKind, { count: number; headerFileId?: string }>()
  const kinds = [...new Set(list.map((m) => m.kind))].filter((k) => ADAPTIVE_KINDS.has(k))
  await Promise.all(
    kinds.map(async (kind) => {
      const id = pickTemplate(kind, panel)
      if (!id) return
      try {
        const info = await fetchTemplate(id)
        // Si la plantilla tiene imagen (o video o documento) en el encabezado, se manda la que tiene guardada.
        if (!('error' in info)) out.set(kind, { count: variablesToSend(kind, info.variables.length), ...(info.headerFileId ? { headerFileId: info.headerFileId } : {}) })
      } catch {
        /* sin lectura: se envía todo */
      }
    }),
  )
  return out
}

/** Los avisos al equipo cuyo botón abre el chat del cliente (la última variable es el final de `/c/…`). */
const CHAT_BUTTON_KINDS: ReadonlySet<WaKind> = new Set<WaKind>(['paidAdvisor', 'closedAdvisor', 'receiptAdvisor', 'pendingAdvisor'])

/**
 * El botón «Abrir chat con el cliente» lleva a su conversación EXACTA en Superchat (`/c/cv_…`), tenga celular o solo usuario de WhatsApp. Si no
 * se encuentra, queda como venía: su celular (Superchat lo busca) o «0» (la bandeja).
 */
async function withClientChat(list: WaMessage[]): Promise<WaMessage[]> {
  const found = new Map<string, Promise<string | null>>()
  return Promise.all(list.map(async (m) => {
    if (!CHAT_BUTTON_KINDS.has(m.kind) || !m.variables.length) return m
    const last = m.variables[m.variables.length - 1]!
    const hint: ChatHint = { ...m.chat, phone: /^\d{8,15}$/.test(last) ? last : null }
    const key = JSON.stringify(hint)
    if (!found.has(key)) found.set(key, clientConversationFast(hint))
    const cv = await found.get(key)!
    return cv ? { ...m, variables: [...m.variables.slice(0, -1), cv] } : m
  }))
}

/**
 * Envía los mensajes y deja CADA resultado en la bitácora de integraciones (Auditoría → Errores de integración): qué plantilla,
 * a qué número (solo los últimos 4 dígitos), y lo que respondió Superchat. Así se puede saber qué pasó con un envío concreto.
 */
export async function sendMessages(input: WaMessage[], bookingId?: string): Promise<SendResult[]> {
  const list = await withClientChat(input)
  // El ID de cada plantilla puede venir del panel (Comunicación → WhatsApp); vacío = el de Vercel.
  const panel = await panelIdsFor(list.map((m) => m.kind))
  const adaptive = await adaptiveCounts(list, panel)
  return Promise.all(
    list.map(async (m) => {
      const a = adaptive.get(m.kind)
      const variables = a === undefined ? m.variables : m.variables.slice(0, a.count)
      const r = await sendTemplate({ to: m.to, templateId: m.templateId ?? pickTemplate(m.kind, panel), variables, ...(a?.headerFileId ? { fileId: a.headerFileId } : {}) })
      if (!r.ok) console.warn(`[whatsapp] ${m.kind} no enviado: ${r.reason}`)
      await logIntegration('whatsapp', r.ok ? 'info' : 'error', `${m.kind}: ${r.ok ? 'Superchat aceptó el mensaje' : `NO enviado (${r.reason})`} → ${maskPhone(m.to)}`, {
        bookingId,
        detail: { kind: m.kind, status: r.status, response: r.detail },
      })
      // Mensajes al cliente: su chat pasa al buzón que le corresponde (ventas web → buzón web, con «Confirmada» y su tour si compró; )
      if (r.ok) await routeCustomerChat(m.kind, r.conversationId, bookingId, m.experiences)
      return r
    }),
  )
}

/** Las etiquetas de Superchat de los tours de estas experiencias (Parasail), sin repetir; las que no tienen etiqueta no cuentan. */
export const tourLabels = (experienceIds: (string | null | undefined)[]): string[] =>
  [...new Set(experienceIds.flatMap((e) => (e ? [env.superchatLabelExperience(e)] : [])).filter((l): l is string => !!l))]

/**
 * Al COMPRAR: se ponen «Confirmada» y la etiqueta del tour que compró; se quitan «Cotizacion», «Pago pendiente» y «Potencial» (ya compró:
 * no está cotizando, no debe nada para confirmar y dejó de ser un potencial).
 */
function purchaseLabels(experiences: string[] | undefined): { addLabelIds: string[]; removeLabelIds: string[] } {
  const confirmed = env.superchatLabelConfirmed()
  const remove = [env.superchatLabelQuoteSent(), env.superchatLabelPendingPayment(), env.superchatLabelProspect()].filter((l): l is string => !!l)
  return { addLabelIds: [...(confirmed ? [confirmed] : []), ...tourLabels(experiences ?? [])], removeLabelIds: remove }
}

/**
 * A dónde pasa la conversación del CLIENTE tras escribirle (los avisos al asesor no se mueven):
 *  - compra confirmada (pago web aprobado, venta manual o cotización vendida, con abono o «todo en la actividad», y el pago recibido): al
 *    buzón web, fuera del de pauta y orgánicos, con «Confirmada» y la etiqueta del tour que compró; se le quitan «Cotizacion», «Pago
 *    pendiente» y «Potencial».
 *  - otros mensajes de una venta (pago pendiente, recordatorios): al buzón web, sin cambiar etiquetas.
 */
function customerRoute(kind: WaKind, experiences?: string[]): { inboxId: string | undefined; addLabelIds: string[]; removeLabelIds?: string[]; inboxName: string; assignUserId?: string } | null {
  switch (kind) {
    case 'paidCustomer':
    case 'paymentReceived':
    case 'onsiteCustomer':
      return { inboxId: env.superchatWebInboxId() || undefined, ...purchaseLabels(experiences), inboxName: 'buzón web' }
    case 'pendingCustomer':
    case 'leadCustomer':
    case 'prospectReminder':
    case 'quoteExpiry':
    case 'dayBefore':
      return { inboxId: env.superchatWebInboxId() || undefined, addLabelIds: [], inboxName: 'buzón web' }
    default:
      return null
  }
}

/**
 * Tras escribirle al cliente, mueve su conversación al buzón que le toca (ver `customerRoute`) y, si compró, le cambia «Cotizacion», «Pago
 * pendiente» y «Potencial» por «Confirmada» y la etiqueta de su tour. Un fallo aquí nunca afecta al envío: solo queda en la bitácora.
 */
async function routeCustomerChat(kind: WaKind, conversationId: string | undefined, bookingId?: string, experiences?: string[]): Promise<void> {
  const route = customerRoute(kind, experiences)
  if (!route) return
  const { inboxId, addLabelIds, removeLabelIds = [], inboxName, assignUserId } = route
  if (!inboxId && addLabelIds.length === 0 && removeLabelIds.length === 0 && !assignUserId) return
  if (!conversationId) {
    await logIntegration('whatsapp', 'error', `${kind}: Superchat no devolvió la conversación; no se pudo pasar al ${inboxName}`, { bookingId })
    return
  }
  const r = await routeConversation({ conversationId, inboxId, addLabelIds, removeLabelIds, ...(assignUserId ? { assignUserId } : {}) })
  const confirmed = env.superchatLabelConfirmed()
  const hasTour = addLabelIds.some((l) => l !== confirmed)
  const what = [
    inboxId ? inboxName : '',
    confirmed && addLabelIds.includes(confirmed) ? 'etiqueta confirmada' : '',
    hasTour ? 'etiqueta del tour' : '',
    removeLabelIds.length ? 'sin «Cotizacion», «Pago pendiente» ni «Potencial»' : '',
  ].filter(Boolean).join(' + ')
  await logIntegration('whatsapp', r.ok ? 'info' : 'error', `${kind}: ${r.ok ? `conversación movida (${what})` : `NO se movió la conversación (${r.reason})`}`, {
    bookingId,
    detail: { conversationId, inboxId, labels: addLabelIds, removed: removeLabelIds, status: r.status, response: r.detail },
  })
}

// Avisos al equipo: cada número los recibe solo si tiene encendido el producto de la venta (Configuración → Notificaciones; ver alertNumbers).
export const notifyPaid = async (b: BookingRow) => sendMessages(buildPaidMessages(b, await bookingAlertNumbers('paidAdvisor', [b])), b.id)
export const notifyPending = async (b: BookingRow) => {
  const group = await getGroup(b)
  const siteTemplate = b.pay_provider === 'wompi' ? await pendingSiteTemplateId() : undefined
  return sendMessages(buildPendingMessages(b, await alertRecipients('pendingAdvisor', group.map((r) => r.experience_id)), group, siteTemplate), b.id)
}

export const notifyLead = async (l: LeadRow) => sendMessages(buildLeadMessages(l, await alertRecipients('pendingAdvisor', (l.items ?? []).map((i) => i.experience_id))))

// El potencial es de su asesor: el aviso «Hoy toca recordarle» va solo a él (o a los administradores si no tiene dueño o número), nunca a
// la lista de ventas, donde hay otros asesores.
export const notifyProspectReminder = async (p: ProspectReminderRow) => sendMessages(buildProspectMessages(p, await ownerOrAdminNumbers(p.owner_id)))
