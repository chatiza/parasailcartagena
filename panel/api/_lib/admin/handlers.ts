import { ApiError, json } from '../http.js'
import { todayInColombia } from '../validate.js'
import { LISTS, bookingFilters, cleanQuery, isIsoDate, isUuid, orderParam, pageParams } from './lists.js'
import { toCsv } from './csv.js'
import { diagnose, sendTest } from '../whatsapp-diagnose.js'
import { importSheetCollections } from './sheets-import.js'
import { requireRole, type Role, type Session } from './session.js'
import { waitUntil } from '@vercel/functions'
import { notifyManualSale } from '../whatsapp-notify.js'
import { notifyFulfillmentChange } from '../fulfillmentNotify.js'
import { notifyDateChange, whenOf, type BookingWhen } from '../dateChangeNotify.js'
import { notifyPaymentReceived } from '../onsiteSales.js'
import { logIntegration } from '../integration-log.js'
import { runPaidEffects } from '../paid-effects.js'
import { annotateOnlinePayment, getBooking, markPaidIfUnpaid } from '../store.js'
import { markGroupMembersPaid } from '../groups.js'
import { PROVIDER_LABEL, providerOf } from '../gateway.js'
import { backupToSheet, deleteFromSheet, manualToSheet, type ManualSheetRow, type SheetDeleteResult } from '../sheets.js'
import { serviceFetch, userRest, userRpc } from './supabase.js'
import { quoteBookingIds } from '../quotes.js'
import { sendSaleReport } from '../crabySaleReport.js'
import { renderSettlementPdf, settlementView, type SettlementAdjustment, type SettlementBooking, type SettlementPayment, type SettlementRecord } from '../settlement-pdf.js'
import { rememberTeamIp } from '../quoteTeamIp.js'

export type ArgType = 'uuid' | 'uuid?' | 'uuidarr?' | 'text' | 'longtext' | 'textarr' | 'names' | 'products' | 'int' | 'int?' | 'num?' | 'bool' | 'date' | 'ts' | 'json'
export interface RpcDef {
  roles: Role[]
  args: Record<string, ArgType>
  required: string[]
}

/** Funciones de la base que el dashboard puede invocar. La base valida el rol de nuevo: esto es la primera barrera, no la única. */
const ADMIN: Role[] = ['admin']
const ALL: Role[] = ['admin', 'advisor', 'provider']
/** Control de disponibilidad (guías y proveedores externos): solo su propio panel. */
const AVAILABILITY: Role[] = ['availability']
/** Conductor (transporte): solo su ruta de recogidas. No vende ni registra unidades. */
const DRIVER: Role[] = ['driver']
/** Todo el equipo con sesión (catálogo de alojamientos: buscar y agregar). */
const STAFF: Role[] = ['admin', 'advisor', 'provider', 'availability', 'driver']
export const RPC: Record<string, RpcDef> = {
  // Radar de chats (Copiloto): la lista (la base filtra por dueño para el asesor) y la etiqueta de «No compró». «Ya no importa» va por /chat-radar/dismiss (cierra en Superchat).
  chat_radar_list: { roles: ['admin', 'advisor'], args: { p_bucket: 'text', p_days: 'int?', p_hours: 'int?', p_limit: 'int?' }, required: ['p_bucket'] },
  chat_radar_settings_get: { roles: ['admin', 'advisor'], args: {}, required: [] },
  admin_delete_booking_leads: { roles: ADMIN, args: { p_ids: 'uuidarr?', p_reason: 'text', p_confirm: 'text' }, required: ['p_ids', 'p_reason', 'p_confirm'] },
  // Ventas → Clientes → ficha → «Eliminar cliente» (migración 20270210000000): sin ventas reales ni pagos de Bold en camino; borra sus potenciales, «Sin pagar» y cotizaciones no vendidas.
  admin_delete_customer: { roles: ADMIN, args: { p_id: 'uuid', p_reason: 'text', p_confirm: 'text' }, required: ['p_id', 'p_reason', 'p_confirm'] },
  // «Anuncios» (solo el administrador): la meta de venta de cada mes. Leer: rutas `kpis` y `meta-ads`.
  // «Anuncios» · Bitácora: una nota del equipo (solo agrega; la base valida el texto y la fecha). Leer: ruta `changelog`.
  ads_add_note: { roles: ADMIN, args: { p_text: 'text', p_at: 'ts' }, required: ['p_text'] },
  // «Anuncios» · ventas «otros» (no vienen de anuncios): marcar o deshacer. La base valida que la venta cuente, no sea de la web y no tenga ya anuncio.
  ads_mark_sale: { roles: ADMIN, args: { p_booking: 'uuid' }, required: ['p_booking'] },
  ads_unmark_sale: { roles: ADMIN, args: { p_booking: 'uuid' }, required: ['p_booking'] },
  // «Anuncios» · cambiar el origen de una venta a un anuncio (p. ej. llegó por un anuncio y compró en la web). La base valida el código y que la
  // venta cuente; ads_unmark_sale la devuelve a su origen automático.
  ads_set_sale_origin: { roles: ADMIN, args: { p_booking: 'uuid', p_code: 'text' }, required: ['p_booking', 'p_code'] },
  // Pagos → Transacciones en línea: la pasarela que cobra los pagos nuevos (Bold o Wompi) y sus comisiones; el comparativo del periodo.
  admin_set_payment_gateway: { roles: ADMIN, args: { p_provider: 'text', p_fees: 'json', p_reason: 'text' }, required: ['p_provider', 'p_reason'] },
  online_gateway_summary: { roles: ADMIN, args: { p_from: 'date', p_to: 'date' }, required: ['p_from', 'p_to'] },
  admin_save_goal: { roles: ADMIN, args: { p_month: 'date', p_sales: 'int?', p_bookings: 'int?' }, required: ['p_month', 'p_sales', 'p_bookings'] },
  admin_update_booking: { roles: ADMIN, args: { p_id: 'uuid', p_patch: 'json', p_reason: 'text' }, required: ['p_id', 'p_patch', 'p_reason'] },
  admin_cancel_booking: { roles: ADMIN, args: { p_id: 'uuid', p_reason: 'text' }, required: ['p_id', 'p_reason'] },
  // Venta perdida por el operador (no la reportó a tiempo y se agotó el cupo): cancela la reserva si sigue activa y la cuenta aparte en el
  // cierre del mes («el cierre estuvo bien; falló el operador»). p_provider vacío = el proveedor de la reserva.
  mark_operator_loss: { roles: ADMIN, args: { p_booking: 'uuid', p_provider: 'uuid?', p_reason: 'text' }, required: ['p_booking', 'p_reason'] },
  unmark_operator_loss: { roles: ADMIN, args: { p_booking: 'uuid', p_reason: 'text' }, required: ['p_booking', 'p_reason'] },
  // Cancelaciones con motivo y traslados de saldo (migración 20270220000000). cancel_activity cancela con su categoría (clima, operador,
  // cliente, logística u otro) o clasifica una reserva ya cancelada. El traslado NO es un pago: el ledger no cambia (no duplica ingresos).
  cancel_activity: { roles: ADMIN, args: { p_booking: 'uuid', p_category: 'text', p_provider: 'uuid?', p_detail: 'text' }, required: ['p_booking', 'p_category'] },
  transfer_candidates: { roles: ADMIN, args: { p_booking: 'uuid' }, required: ['p_booking'] },
  transfer_booking_balance: { roles: ADMIN, args: { p_from: 'uuid', p_to: 'uuid', p_amount: 'int', p_mode: 'text', p_reason: 'text' }, required: ['p_from', 'p_to', 'p_amount', 'p_mode', 'p_reason'] },
  void_balance_transfer: { roles: ADMIN, args: { p_id: 'uuid', p_reason: 'text' }, required: ['p_id', 'p_reason'] },
  // Eliminar un valor neto anterior (cerrado o desactivado) que ninguna reserva usó.
  admin_delete_commission_rule: { roles: ADMIN, args: { p_id: 'uuid', p_reason: 'text' }, required: ['p_id', 'p_reason'] },
  set_booking_commission: { roles: ADMIN, args: { p_id: 'uuid', p_amount: 'int', p_reason: 'text' }, required: ['p_id', 'p_amount', 'p_reason'] },
  set_attendance: { roles: ALL, args: { p_id: 'uuid', p_status: 'text', p_note: 'text' }, required: ['p_id', 'p_status'] },
  report_change: {
    roles: ALL,
    args: { p_booking: 'uuid', p_kind: 'text', p_reason: 'text', p_new_date: 'date', p_new_experience: 'text', p_correction: 'json', p_evidence: 'text', p_new_slot: 'text', p_new_start_time: 'text' },
    required: ['p_booking', 'p_kind', 'p_reason'],
  },
  decide_change: { roles: ADMIN, args: { p_id: 'uuid', p_approve: 'bool', p_comment: 'text' }, required: ['p_id', 'p_approve'] },
  // Cambiar el hotel (lugar de recogida) directo, sin aprobación; p_others = también en las otras reservas próximas del mismo cliente
  // (misma compra o mismo celular). Devuelve los ids que cambiaron. La base revisa que quien lo pide vea la reserva.
  booking_lodging_siblings: { roles: ALL, args: { p_booking: 'uuid' }, required: ['p_booking'] },
  set_booking_lodging: { roles: ALL, args: { p_booking: 'uuid', p_lodging: 'text', p_others: 'bool' }, required: ['p_booking', 'p_lodging'] },
  report_manual_payment: {
    // El asesor, en sus ventas; el proveedor (la operación), en cualquiera. Quedan por verificar.
    roles: ['admin', 'advisor', 'provider'],
    args: { p_booking: 'uuid', p_amount: 'int', p_method: 'text', p_occurred: 'ts', p_reference: 'text', p_note: 'text', p_received_by: 'text' },
    required: ['p_booking', 'p_amount', 'p_method'],
  },
  create_manual_sale: {
    roles: ['admin', 'advisor'],
    args: { p_channel: 'text', p_first_name: 'text', p_last_name: 'text', p_phone: 'text', p_product: 'uuid?', p_plan: 'text', p_date: 'date', p_start_time: 'text', p_sale_date: 'date', p_hotel: 'text', p_pax: 'int', p_total: 'int', p_discount: 'int', p_deposit: 'int', p_method: 'text', p_notes: 'text', p_received_by: 'text', p_adults: 'int', p_children: 'int', p_document: 'text', p_infants: 'int' },
    required: ['p_channel', 'p_first_name', 'p_last_name', 'p_phone', 'p_date', 'p_pax', 'p_total', 'p_discount', 'p_deposit'],
  },
  // Operador alternativo (venta por fuera de la capacidad habitual, p. ej. el dueño sin cupos): la venta nace con otro operador (no ocupa
  // el cupo del habitual ni le llega su aviso a el contacto del proveedor), o una reserva pasa a otro operador / vuelve a la capacidad habitual. El asesor
  // y el administrador; la base revisa que sea su venta, el motivo y el valor a pagar al operador.
  create_alternative_sale: { roles: ['admin', 'advisor'], args: { p_sale: 'json', p_data: 'json' }, required: ['p_sale', 'p_data'] },
  set_booking_fulfillment: { roles: ['admin', 'advisor'], args: { p_booking: 'uuid', p_data: 'json' }, required: ['p_booking', 'p_data'] },
  // Lo que el panel necesita para elegir: proveedores activos, operador habitual por experiencia y (solo admin) números ligados.
  fulfillment_options: { roles: ['admin', 'advisor'], args: {}, required: [] },
  // «Confirmar al operador» (la ficha abre WhatsApp con el mensaje armado): queda la hora en el historial de la reserva.
  mark_operator_notified: { roles: ['admin', 'advisor'], args: { p_booking: 'uuid' }, required: ['p_booking'] },
  // Operador habitual de una experiencia (parasail → Marine Parasail) y número de «Avisos WhatsApp» ligado a un proveedor u operador.
  set_experience_operator: { roles: ADMIN, args: { p_experience: 'text', p_operator: 'uuid?' }, required: ['p_experience', 'p_operator'] },
  admin_set_recipient_provider: { roles: ADMIN, args: { p_recipient: 'uuid', p_provider: 'uuid?' }, required: ['p_recipient', 'p_provider'] },
  // Cotizaciones (Nueva venta → Cotizar): armar, enviar, anular / reabrir y convertir en venta cuando el cliente paga.
  save_quote: { roles: ['admin', 'advisor'], args: { p_id: 'uuid?', p_data: 'json' }, required: ['p_id', 'p_data'] },
  mark_quote_sent: { roles: ['admin', 'advisor'], args: { p_id: 'uuid' }, required: ['p_id'] },
  cancel_quote: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_reason: 'text' }, required: ['p_id', 'p_reason'] },
  reopen_quote: { roles: ['admin', 'advisor'], args: { p_id: 'uuid' }, required: ['p_id'] },
  // Eliminar una cotización que no sirve (p. ej. el cliente terminó pagando por la web). La base decide quién y cuándo.
  delete_quote: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_reason: 'text' }, required: ['p_id', 'p_reason'] },
  convert_quote: {
    roles: ['admin', 'advisor'],
    args: { p_id: 'uuid', p_amount: 'int', p_method: 'text', p_received_by: 'text', p_sale_date: 'date' },
    required: ['p_id', 'p_amount'],
  },
  // Lo mismo, con UN producto de la cotización (p_item) en operador alternativo (p_data como create_alternative_sale): no ocupa cupos del
  // habitual y el aviso de venta no le llega a su contacto (contacto → proveedor).
  convert_quote_alternative: {
    roles: ['admin', 'advisor'],
    args: { p_id: 'uuid', p_amount: 'int', p_method: 'text', p_received_by: 'text', p_sale_date: 'date', p_item: 'uuid', p_data: 'json' },
    required: ['p_id', 'p_amount', 'p_item', 'p_data'],
  },
  admin_save_product: {
    roles: ADMIN,
    args: { p_id: 'uuid?', p_name: 'text', p_price: 'int', p_duration: 'int?', p_times: 'textarr', p_experience: 'text', p_active: 'bool' },
    required: ['p_name', 'p_price', 'p_active'],
  },
  // Proveedor y valor neto de un producto del catálogo (p_provider null = quitarlo).
  admin_set_product_provider_net: { roles: ADMIN, args: { p_id: 'uuid', p_provider: 'uuid?', p_kind: 'text', p_amount: 'int?' }, required: ['p_id', 'p_provider'] },
  // «Todo en la actividad» por producto: si se permite y hasta cuántas personas (sin tope = null).
  admin_set_product_onsite: { roles: ADMIN, args: { p_id: 'uuid', p_allowed: 'bool', p_max_pax: 'int?' }, required: ['p_id', 'p_allowed', 'p_max_pax'] },
  // «Sin pagar» (reservas web sin pagar): solo el administrador.
  set_lead_status: { roles: ADMIN, args: { p_id: 'uuid', p_status: 'text', p_note: 'text' }, required: ['p_id', 'p_status'] },
  // Potenciales de Superchat (agenda de seguimientos): registrar un seguimiento y agendar el próximo; vendido / perdido / reabrir.
  prospect_followup: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_next: 'date', p_note: 'text' }, required: ['p_id', 'p_next'] },
  set_prospect_reminder: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_date: 'date', p_auto: 'bool' }, required: ['p_id', 'p_date', 'p_auto'] },
  set_prospect_status: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_status: 'text', p_note: 'text' }, required: ['p_id', 'p_status'] },
  // «Perdido» con su motivo (precio, fechas, no respondió, compró con otro, cambió de plan u otro con nota): alimenta el Embudo.
  mark_prospect_lost: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_reason: 'text', p_note: 'text' }, required: ['p_id', 'p_reason'] },
  // Ficha del potencial: solo las claves que cambian (la base valida cada campo y que el recontacto sea antes de la llegada).
  update_prospect: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_patch: 'json' }, required: ['p_id', 'p_patch'] },
  // «Vender» desde un potencial: enlaza la venta manual (p_booking) o la cotización (p_quote) recién guardada; la base exige una de las dos
  // y que sea del asesor (o del administrador).
  link_prospect: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_quote: 'uuid?', p_booking: 'uuid?' }, required: ['p_id'] },
  // Dueño del potencial (el primero que lo atiende): «Tomar» uno sin dueño; el administrador lo reasigna o lo deja «por tomar» (null).
  take_prospect: { roles: ['admin', 'advisor'], args: { p_id: 'uuid' }, required: ['p_id'] },
  assign_prospect: { roles: ADMIN, args: { p_id: 'uuid', p_owner: 'uuid?' }, required: ['p_id', 'p_owner'] },
  // WhatsApp de la persona: ahí le llega «el cliente abrió tu cotización». El asesor solo cambia el suyo (la base lo valida).
  set_staff_whatsapp: { roles: ['admin', 'advisor'], args: { p_user: 'uuid', p_phone: 'text' }, required: ['p_user', 'p_phone'] },
  // «Recordarle al cliente un día antes de que venza» en una cotización (administrador o el asesor que la hizo).
  set_quote_expiry_reminder: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_on: 'bool' }, required: ['p_id', 'p_on'] },
  // «Renovar» una cotización vencida desde su ficha: otra vigencia, mismo enlace (administrador o el asesor que la hizo; la base lo valida).
  renew_quote: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_until: 'date' }, required: ['p_id', 'p_until'] },
  // Postventa: una calificación baja ya atendida («Ya lo atendimos», con nota).
  resolve_review: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_note: 'text' }, required: ['p_id'] },
  // Metas y comisiones (solo el administrador): metas del mes, porcentajes, cierre del mes, su pago y reabrirlo.
  save_advisor_goals: { roles: ADMIN, args: { p_month: 'date', p_goals: 'json' }, required: ['p_month', 'p_goals'] },
  save_commission_rates: { roles: ADMIN, args: { p_default: 'num?', p_rates: 'json' }, required: ['p_default', 'p_rates'] },
  close_commissions: { roles: ADMIN, args: { p_month: 'date' }, required: ['p_month'] },
  reopen_commissions: { roles: ADMIN, args: { p_month: 'date' }, required: ['p_month'] },
  mark_commission_paid: { roles: ADMIN, args: { p_month: 'date', p_advisor: 'uuid', p_paid: 'bool' }, required: ['p_month', 'p_advisor', 'p_paid'] },
  // Referidos: revisar un código al cotizar o vender, ponerlo en una cotización o en una venta, y el código de un cliente (su ficha).
  referral_check: { roles: ['admin', 'advisor'], args: { p_code: 'text', p_phone: 'text' }, required: ['p_code'] },
  set_quote_referral: { roles: ['admin', 'advisor'], args: { p_quote: 'uuid', p_code: 'text' }, required: ['p_quote', 'p_code'] },
  // Forma de pago de la cotización (abono, solo comisión o todo en la actividad) y la comisión de unos productos para «Solo comisión».
  set_quote_pay_plan: { roles: ['admin', 'advisor'], args: { p_quote: 'uuid', p_plan: 'text' }, required: ['p_quote', 'p_plan'] },
  quote_net_estimate: { roles: ['admin', 'advisor'], args: { p_items: 'json' }, required: ['p_items'] },
  // ¿Se permite «Todo en la actividad»? (historial de «No llegó» del cliente y límites de los productos).
  onsite_check: { roles: ['admin', 'advisor'], args: { p_phone: 'text', p_items: 'json' }, required: ['p_phone', 'p_items'] },
  apply_booking_referral: { roles: ['admin', 'advisor'], args: { p_booking: 'uuid', p_code: 'text' }, required: ['p_booking', 'p_code'] },
  customer_referral: { roles: ['admin', 'advisor'], args: { p_phone: 'text' }, required: ['p_phone'] },
  create_referral_code: { roles: ['admin', 'advisor'], args: { p_phone: 'text', p_name: 'text' }, required: ['p_phone'] },
  // Referidos (solo el administrador): los ajustes, el pago de cada premio y desactivar un código. El tablero es GET /api/admin/referrals.
  save_referral_settings: { roles: ADMIN, args: { p_enabled: 'bool', p_percent: 'num?', p_reward: 'int' }, required: ['p_enabled', 'p_percent', 'p_reward'] },
  mark_referral_paid: { roles: ADMIN, args: { p_id: 'uuid', p_paid: 'bool' }, required: ['p_id', 'p_paid'] },
  set_referral_code_active: { roles: ADMIN, args: { p_id: 'uuid', p_active: 'bool' }, required: ['p_id', 'p_active'] },
  // Asistente de ventas con IA (solo el administrador): encendido, tope diario por persona y guía de ventas.
  save_ai_settings: { roles: ADMIN, args: { p_enabled: 'bool', p_daily_limit: 'int', p_guide: 'longtext' }, required: ['p_enabled', 'p_daily_limit', 'p_guide'] },
  save_copilot_settings: { roles: ADMIN, args: { p_enabled: 'bool', p_limit: 'int' }, required: ['p_enabled', 'p_limit'] },
  save_sc_card_settings: { roles: ADMIN, args: { p_enabled: 'bool' }, required: ['p_enabled'] },
  // Copiloto en Telegram: encendido y horas de los resúmenes (administrador); cada quien elige si recibe los suyos.
  save_telegram_settings: {
    roles: ADMIN,
    args: { p_enabled: 'bool', p_morning_on: 'bool', p_morning_at: 'text', p_evening_on: 'bool', p_evening_at: 'text' },
    required: ['p_enabled', 'p_morning_on', 'p_morning_at', 'p_evening_on', 'p_evening_at'],
  },
  telegram_set_my_notifications: { roles: ['admin', 'advisor'], args: { p_morning: 'bool', p_evening: 'bool' }, required: ['p_morning', 'p_evening'] },
  // Copiloto en WhatsApp: encendido, horas y plantillas de los resúmenes (administrador); cada quien elige si recibe los suyos.
  save_craby_wa_settings: {
    roles: ADMIN,
    args: { p_enabled: 'bool', p_morning_on: 'bool', p_morning_at: 'text', p_evening_on: 'bool', p_evening_at: 'text', p_template_morning: 'text', p_template_evening: 'text', p_template_lang: 'text' },
    required: ['p_enabled', 'p_morning_on', 'p_morning_at', 'p_evening_on', 'p_evening_at'],
  },
  craby_wa_set_my_notifications: { roles: ['admin', 'advisor'], args: { p_morning: 'bool', p_evening: 'bool' }, required: ['p_morning', 'p_evening'] },
  // Copiloto te manda el reporte de cada venta: cada quien lo prende o apaga en Telegram y en WhatsApp.
  telegram_set_my_sales: { roles: ['admin', 'advisor'], args: { p_on: 'bool' }, required: ['p_on'] },
  craby_wa_set_my_sales: { roles: ['admin', 'advisor'], args: { p_on: 'bool' }, required: ['p_on'] },
  // Tareas del equipo comercial (las crea la persona, el administrador o Copiloto al confirmarlas). La base decide quién puede qué.
  // «Ya lo atendí» en Pendientes (migración 20270211000000): cada persona, solo sus marcas.
  pending_mark: { roles: ['admin', 'advisor'], args: { p_kind: 'text', p_id: 'uuid', p_sig: 'text' }, required: ['p_kind', 'p_id'] },
  pending_unmark: { roles: ['admin', 'advisor'], args: { p_kind: 'text', p_id: 'uuid' }, required: ['p_kind', 'p_id'] },
  craby_task_add: { roles: ['admin', 'advisor'], args: { p_text: 'text', p_due: 'date', p_user: 'uuid?', p_booking: 'uuid?', p_prospect: 'uuid?' }, required: ['p_text', 'p_due'] },
  craby_task_done: { roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_done: 'bool' }, required: ['p_id', 'p_done'] },
  craby_task_delete: { roles: ['admin', 'advisor'], args: { p_id: 'uuid' }, required: ['p_id'] },
  craby_tasks_list: { roles: ['admin', 'advisor'], args: { p_scope: 'text', p_include_done: 'bool' }, required: [] },
  // Estadía del cliente en Cartagena: «Se va de Cartagena» al vender o cotizar, o llegada y salida en su ficha (Reservas → Clientes).
  set_customer_stay: { roles: ['admin', 'advisor'], args: { p_phone: 'text', p_from: 'date', p_until: 'date' }, required: ['p_phone'] },
  sale_plan_names: { roles: ['admin', 'advisor'], args: {}, required: [] },
  set_payment_received_by: { roles: ADMIN, args: { p_id: 'uuid', p_received_by: 'text', p_reason: 'text' }, required: ['p_id', 'p_received_by', 'p_reason'] },
  // Corregir un pago: medio (p. ej. efectivo → transferencia), valor (con motivo, sin liquidar) y referencia (20270305000000).
  correct_payment: { roles: ADMIN, args: { p_id: 'uuid', p_method: 'text', p_amount: 'int?', p_reference: 'text', p_reason: 'text' }, required: ['p_id', 'p_method'] },
  // p_notify (solo del servidor, no llega a la base): el administrador decidió si el cliente recibe el «pago recibido» cuando el pago
  // deja la reserva pagada (true = enviarlo aunque la reserva sea vieja; false = no escribirle). Sin p_notify, como siempre.
  verify_payment: { roles: ADMIN, args: { p_id: 'uuid', p_approve: 'bool', p_comment: 'text', p_notify: 'bool' }, required: ['p_id', 'p_approve'] },
  // ¿Aprobar este pago deja la reserva pagada? (para preguntar antes si se le avisa al cliente). Solo lectura.
  payment_closes_sale: { roles: ADMIN, args: { p_id: 'uuid' }, required: ['p_id'] },
  register_refund: { roles: ADMIN, args: { p_booking: 'uuid', p_amount: 'int', p_method: 'text', p_reason: 'text', p_occurred: 'ts' }, required: ['p_booking', 'p_amount', 'p_reason'] },
  // Revisar y liquidar (migración 20270302000000): una actividad y solo las que asistieron; la revisión es solo lectura y la marca
  // «Revisada» no toca la reserva ni sus pagos.
  create_settlement: { roles: ADMIN, args: { p_provider: 'uuid', p_from: 'date', p_to: 'date', p_notes: 'text', p_experience: 'text', p_only_attended: 'bool' }, required: ['p_provider', 'p_from', 'p_to'] },
  settlement_review: { roles: ADMIN, args: { p_provider: 'uuid', p_from: 'date', p_to: 'date', p_experience: 'text', p_only_attended: 'bool' }, required: ['p_provider', 'p_from', 'p_to'] },
  settle_booking: { roles: ADMIN, args: { p_booking: 'uuid', p_paid: 'bool', p_method: 'text', p_reference: 'text', p_notes: 'text' }, required: ['p_booking'] },
  set_payment_review: { roles: ADMIN, args: { p_booking: 'uuid', p_on: 'bool', p_note: 'text' }, required: ['p_booking', 'p_on'] },
  add_settlement_adjustment: { roles: ADMIN, args: { p_settlement: 'uuid', p_amount: 'int', p_reason: 'text' }, required: ['p_settlement', 'p_amount', 'p_reason'] },
  pay_settlement: { roles: ADMIN, args: { p_id: 'uuid', p_method: 'text', p_reference: 'text', p_paid_at: 'ts' }, required: ['p_id', 'p_method'] },
  void_settlement: { roles: ADMIN, args: { p_id: 'uuid', p_reason: 'text' }, required: ['p_id', 'p_reason'] },
  set_experience_provider: { roles: ADMIN, args: { p_experience: 'text', p_provider: 'uuid?', p_apply_existing: 'bool' }, required: ['p_experience', 'p_provider'] },
  approve_closing: { roles: ADMIN, args: { p_period: 'date', p_notes: 'text' }, required: ['p_period'] },
  // Control de disponibilidad: el usuario marca asistencia de sus productos y reporta / corrige las unidades que vende por fuera.
  availability_set_attendance: { roles: AVAILABILITY, args: { p_id: 'uuid', p_status: 'text' }, required: ['p_id', 'p_status'] },
  record_inventory_units: { roles: AVAILABILITY, args: { p_experience: 'text', p_date: 'date', p_turn: 'text', p_units: 'int', p_note: 'text', p_customer: 'text' }, required: ['p_experience', 'p_date', 'p_units'] },
  availability_hotel_names: { roles: AVAILABILITY, args: {}, required: [] },
  // Pagos de saldo que el proveedor recibe (o ve transferir a Parasail Cartagena): quedan por verificar hasta que el administrador los apruebe.
  availability_report_payment: {
    roles: AVAILABILITY,
    args: { p_booking: 'uuid', p_amount: 'int', p_method: 'text', p_received_by: 'text', p_reference: 'text', p_note: 'text', p_occurred: 'ts' },
    required: ['p_booking', 'p_amount', 'p_method'],
  },
  availability_pending_payments: { roles: AVAILABILITY, args: { p_ids: 'uuidarr?' }, required: [] },
  // ¿Salió o no se presentó? en una venta de un aliado (la suya; el guía y el admin del operador, las de sus productos).
  availability_set_sale_attendance: { roles: AVAILABILITY, args: { p_id: 'uuid', p_status: 'text' }, required: ['p_id', 'p_status'] },
  set_sale_contact: { roles: AVAILABILITY, args: { p_id: 'uuid', p_lodging: 'text', p_contact: 'text' }, required: ['p_id'] },
  correct_inventory_movement: { roles: AVAILABILITY, args: { p_id: 'uuid', p_new_units: 'int', p_reason: 'text' }, required: ['p_id', 'p_new_units', 'p_reason'] },
  // Conductor: estado de la recogida, hora asignada, constancia del mensaje de WhatsApp y sus datos para el mensaje.
  driver_set_pickup: { roles: DRIVER, args: { p_id: 'uuid', p_status: 'text' }, required: ['p_id', 'p_status'] },
  driver_set_pickup_time: { roles: DRIVER, args: { p_id: 'uuid', p_time: 'text' }, required: ['p_id', 'p_time'] },
  driver_mark_messaged: { roles: DRIVER, args: { p_id: 'uuid', p_kind: 'text' }, required: ['p_id', 'p_kind'] },
  driver_save_profile: { roles: DRIVER, args: { p_phone: 'text', p_vehicle: 'text', p_plate: 'text' }, required: ['p_phone', 'p_vehicle', 'p_plate'] },
  // Textos de los avisos de WhatsApp del conductor por producto: los lee el conductor (y el administrador); solo el administrador los cambia.
  driver_message_templates: { roles: ['admin', 'driver'], args: {}, required: [] },
  admin_save_driver_message: { roles: ADMIN, args: { p_experience: 'text', p_kind: 'text', p_body: 'text' }, required: ['p_experience', 'p_kind', 'p_body'] },
  // Catálogo de alojamientos de Cartagena: todo el equipo busca y agrega; solo el administrador corrige o desactiva.
  search_lodgings: { roles: STAFF, args: { p_q: 'text', p_limit: 'int?', p_all: 'bool' }, required: [] },
  add_lodging: { roles: STAFF, args: { p_name: 'text', p_kind: 'text', p_sector: 'text', p_address: 'text', p_lat: 'num?', p_lng: 'num?', p_phone: 'text' }, required: ['p_name'] },
  admin_update_lodging: {
    roles: ADMIN,
    args: { p_id: 'uuid', p_name: 'text', p_kind: 'text', p_sector: 'text', p_address: 'text', p_lat: 'num?', p_lng: 'num?', p_phone: 'text', p_active: 'bool' },
    required: ['p_id', 'p_name', 'p_kind', 'p_sector', 'p_address', 'p_lat', 'p_lng', 'p_phone', 'p_active'],
  },
  lodgings_by_names: { roles: STAFF, args: { p_names: 'names' }, required: ['p_names'] },
  // Administrador: capacidad del inventario, productos de cada usuario de disponibilidad y matriz de avisos por producto.
  // Capacidad: el administrador y el ADMIN DEL OPERADOR (usuario de disponibilidad con nivel operador, solo sus productos: lo valida la base).
  admin_save_inventory_turn: { roles: ['admin', 'availability'], args: { p_experience: 'text', p_turn: 'text', p_capacity: 'int?', p_active: 'bool' }, required: ['p_experience', 'p_turn', 'p_capacity', 'p_active'] },
  admin_set_inventory_override: {
    roles: ['admin', 'availability'],
    args: { p_experience: 'text', p_from: 'date', p_to: 'date', p_turn: 'text', p_capacity: 'int?', p_reason: 'text' },
    required: ['p_experience', 'p_from', 'p_to', 'p_capacity'],
  },
  // Nivel de un usuario de disponibilidad: vendedor, guía o admin del operador.
  admin_set_staff_level: { roles: ADMIN, args: { p_user: 'uuid', p_level: 'text' }, required: ['p_user', 'p_level'] },
  admin_set_staff_products: { roles: ADMIN, args: { p_user: 'uuid', p_products: 'products' }, required: ['p_user', 'p_products'] },
  admin_set_recipient_product: { roles: ADMIN, args: { p_recipient: 'uuid', p_experience: 'text', p_enabled: 'bool' }, required: ['p_recipient', 'p_experience', 'p_enabled'] },
  authorize_period_correction: { roles: ADMIN, args: { p_period: 'date', p_reason: 'text' }, required: ['p_period', 'p_reason'] },
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const bad = (code: string) => new ApiError(400, code)

/** Revisa y convierte un dato según su tipo (lanza 400 invalid_data). También lo usa Copiloto para decir qué dato está mal. */
export function coerce(type: ArgType, v: unknown): unknown {
  switch (type) {
    case 'uuid':
      if (typeof v !== 'string' || !UUID.test(v)) throw bad('invalid_data')
      return v
    case 'uuid?':
      if (v === null) return null
      if (typeof v !== 'string' || !UUID.test(v)) throw bad('invalid_data')
      return v
    case 'uuidarr?':
      if (v === null) return null
      if (!Array.isArray(v) || v.length > 100 || !v.every((x) => typeof x === 'string' && UUID.test(x))) throw bad('invalid_data')
      return v
    case 'text':
      if (v === null) return null
      if (typeof v !== 'string' || v.length > 2000) throw bad('invalid_data')
      return v
    // Un texto largo (la guía de ventas del asistente con IA): la base pone su propio máximo.
    case 'longtext':
      if (v === null) return null
      if (typeof v !== 'string' || v.length > 8000) throw bad('invalid_data')
      return v
    case 'int?':
      if (v === null) return null
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || Math.abs(v) > 2_000_000_000) throw bad('invalid_data')
      return v
    case 'textarr':
      if (!Array.isArray(v) || v.length > 20 || !v.every((x) => typeof x === 'string' && x.length <= 5)) throw bad('invalid_data')
      return v
    case 'names':
      if (!Array.isArray(v) || v.length > 100 || !v.every((x) => typeof x === 'string' && x.length <= 200)) throw bad('invalid_data')
      return v
    case 'num?':
      if (v === null) return null
      if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1000) throw bad('invalid_data')
      return v
    case 'products':
      if (!Array.isArray(v) || v.length > 3 || !v.every((x) => typeof x === 'string' && EXPERIENCES.has(x))) throw bad('invalid_data')
      return v
    case 'int':
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || Math.abs(v) > 2_000_000_000) throw bad('invalid_data')
      return v
    case 'bool':
      if (typeof v !== 'boolean') throw bad('invalid_data')
      return v
    case 'date':
      if (v === null) return null
      if (typeof v !== 'string' || !isIsoDate(v)) throw bad('invalid_data')
      return v
    case 'ts':
      if (v === null) return null
      if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw bad('invalid_data')
      return v
    case 'json':
      if (v === null || typeof v !== 'object') throw bad('invalid_data')
      return v
  }
}

/** Los argumentos de una función permitida, revisados: solo los que admite, cada uno con su tipo, y los obligatorios presentes. */
export function rpcArgs(def: RpcDef, body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('invalid_body')
  const args: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    const t = Object.hasOwn(def.args, k) ? def.args[k] : undefined
    if (!t) throw bad('invalid_data')
    args[k] = coerce(t, v)
  }
  for (const r of def.required) if (args[r] === undefined) throw bad('invalid_data')
  return args
}

/** Ejecuta una función permitida con argumentos validados. */
export async function callRpc(session: Session, name: string, body: unknown, request?: Request): Promise<Response> {
  // hasOwn: un nombre como "constructor" o "__proto__" no debe resolver a algo heredado del objeto.
  const def = Object.hasOwn(RPC, name) ? RPC[name] : undefined
  if (!def) throw new ApiError(404, 'unknown_rpc')
  requireRole(session, ...def.roles)
  const args = rpcArgs(def, body)
  // Lo que es solo del servidor no se manda a la base.
  const notify = name === 'verify_payment' && typeof args.p_notify === 'boolean' ? args.p_notify : undefined
  delete args.p_notify
  // Cambio de fecha u hora (directo o al aprobar una novedad): se guarda cuándo era antes, para avisarle al equipo y al proveedor.
  const moved = await beforeDateChange(name, args)
  const data = await userRpc<unknown>(session.token, name, args)
  if (moved) waitUntil(notifyDateChange(moved.id, moved.before, moved.reason))
  // Cotización creada o editada: se anota la red del asesor para no contar como visita del cliente cuando él mismo abre el enlace.
  if (name === 'save_quote' && request) {
    const id = uuidArg(data)
    if (id) waitUntil(rememberTeamIp(id, request))
  }
  // Las ventas manuales (WhatsApp / llamada) también se respaldan en la hoja de Google, y se actualizan cuando cambian.
  const sync = SHEET_SYNC[name]
  if (sync) waitUntil(sync(args, data).then((id) => (id ? syncManualToSheet(id) : undefined)).catch((e: unknown) => console.error('[sheets] sincronización manual', e)))
  // Venta manual nueva: confirmación por WhatsApp al cliente (la misma plantilla de quien paga en línea).
  if (name === 'create_manual_sale' || name === 'create_alternative_sale') {
    const id = uuidArg(data)
    if (id) {
      waitUntil(notifyManualSale(id))
      // Copiloto le manda el reporte para el grupo a quien vendió y a los administradores (Telegram/WhatsApp), una vez por venta.
      waitUntil(sendSaleReport(id))
    }
  }
  // Hotel cambiado (en una o varias reservas): la fila de cada venta manual en la hoja se vuelve a escribir.
  if (name === 'set_booking_lodging' && Array.isArray(data)) {
    const ids = data.map(uuidArg).filter((id): id is string => id !== null)
    if (ids.length) waitUntil(Promise.all(ids.map((id) => syncManualToSheet(id).catch((e: unknown) => console.error('[sheets] cambio de hotel', e)))))
  }
  // Cotización convertida en venta: cada reserva nueva (una por producto) recibe lo mismo que una venta manual: confirmación por
  // WhatsApp al cliente, aviso al asesor y su fila en la hoja.
  if (name === 'convert_quote' || name === 'convert_quote_alternative') {
    const quoteId = uuidArg(args.p_id)
    if (quoteId) waitUntil(quoteBookingIds(quoteId).then(async (ids) => {
      await Promise.all(ids.map(async (id) => {
        await notifyManualSale(id)
        await syncManualToSheet(id).catch((e: unknown) => console.error('[sheets] cotización', e))
      }))
      // Copiloto: un solo reporte para toda la cotización (sus reservas comparten grupo).
      if (ids[0]) await sendSaleReport(ids[0])
    }))
  }
  // Pago aprobado: si dejó la reserva pagada (p. ej. lo que el cliente le pagó al guía en una venta sin abono), la venta queda cerrada:
  // «pago recibido» al cliente y «venta pagada» al equipo, una sola vez. Si el administrador respondió la pregunta del pago total, se
  // respeta: «No» no le escribe al cliente; «Sí» le escribe aunque la reserva sea vieja.
  if (name === 'verify_payment' && args.p_approve === true) {
    const id = uuidArg(args.p_id)
    if (id) waitUntil(notifyPaymentReceived(id, notify === undefined ? {} : { customer: notify, anyDate: notify }))
  }
  // Cambio de operador de una reserva: a quien gana la reserva le llega el aviso de venta; a quien la pierde, el aviso de cambio (o la
  // ficha muestra a quién avisarle a mano). Se espera para poder mostrarlo; si falla, el cambio ya quedó guardado igual.
  if (name === 'set_booking_fulfillment' && data && typeof data === 'object') {
    const id = uuidArg(args.p_booking)
    const notice = id ? await notifyFulfillmentChange(id) : null
    return json({ ok: true, result: { ...(data as Record<string, unknown>), notice } })
  }
  return json({ ok: true, result: data ?? null })
}

const MANUAL_SELECT = 'id,created_at,date,source,sale_channel,plan_name,experience_id,start_time,adults,children,payable_cop,net_paid_cop,holder_name,holder_email,holder_phone,lodging,booking_status'
const bookingOf = async (table: 'payments' | 'booking_changes', id: unknown): Promise<string | null> => {
  if (typeof id !== 'string' || !UUID.test(id)) return null
  const res = await serviceFetch(`/rest/v1/${table}?id=eq.${id}&select=booking_id`)
  const rows = res.ok ? ((await res.json()) as { booking_id: string }[]) : []
  return rows[0]?.booking_id ?? null
}
const uuidArg = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null)

/**
 * Antes de cambiar una reserva (admin_update_booking con fecha u horario, o decide_change aprobando): qué reserva es, cuándo era y el
 * motivo. Si no aplica o no se puede leer, `null` (el cambio sigue igual, solo no sale el aviso).
 */
async function beforeDateChange(name: string, args: Record<string, unknown>): Promise<{ id: string; before: BookingWhen; reason: string | null } | null> {
  try {
    let id: string | null = null
    let reason: string | null = null
    if (name === 'admin_update_booking') {
      const patch = args.p_patch as Record<string, unknown> | null
      if (!patch || !['date', 'slot_id', 'start_time'].some((k) => Object.hasOwn(patch, k))) return null
      id = uuidArg(args.p_id)
      reason = typeof args.p_reason === 'string' ? args.p_reason : null
    } else if (name === 'decide_change' && args.p_approve === true && typeof args.p_id === 'string' && UUID.test(args.p_id)) {
      const res = await serviceFetch(`/rest/v1/booking_changes?id=eq.${args.p_id}&select=booking_id,reason`)
      const row = res.ok ? ((await res.json()) as { booking_id: string; reason: string | null }[])[0] : undefined
      id = row?.booking_id ?? null
      reason = row?.reason ?? null
    }
    if (!id) return null
    const b = await getBooking(id)
    return b ? { id, before: whenOf(b), reason } : null
  } catch (e) {
    console.error('[whatsapp] cambio de fecha: no se pudo leer la reserva antes del cambio', e)
    return null
  }
}
/** Qué reserva tocó cada función (para volver a escribir su fila en la hoja). */
const SHEET_SYNC: Record<string, (args: Record<string, unknown>, result: unknown) => Promise<string | null>> = {
  create_manual_sale: async (_a, r) => uuidArg(r),
  create_alternative_sale: async (_a, r) => uuidArg(r),
  set_booking_fulfillment: async (a) => uuidArg(a.p_booking),
  report_manual_payment: async (a) => uuidArg(a.p_booking),
  availability_report_payment: async (a) => uuidArg(a.p_booking),
  register_refund: async (a) => uuidArg(a.p_booking),
  admin_update_booking: async (a) => uuidArg(a.p_id),
  admin_cancel_booking: async (a) => uuidArg(a.p_id),
  mark_operator_loss: async (a) => uuidArg(a.p_booking),
  cancel_activity: async (a) => uuidArg(a.p_booking),
  // El traslado cambia el saldo (y en «sumar al valor», el valor) de la receptora: se reescribe su fila.
  transfer_booking_balance: async (a) => uuidArg(a.p_to),
  verify_payment: async (a) => bookingOf('payments', a.p_id),
  set_payment_received_by: async (a) => bookingOf('payments', a.p_id),
  // Un valor corregido cambia lo pagado de la reserva: se reescribe su fila.
  correct_payment: async (a) => bookingOf('payments', a.p_id),
  decide_change: async (a) => bookingOf('booking_changes', a.p_id),
}

/** Escribe (o actualiza) en la hoja la fila de una venta manual. Las reservas de la web ya se respaldan por su propio flujo. */
export async function syncManualToSheet(id: string): Promise<void> {
  const res = await serviceFetch(`/rest/v1/admin_bookings?id=eq.${id}&select=${MANUAL_SELECT}`)
  if (!res.ok) return
  const row = ((await res.json()) as ManualSheetRow[])[0]
  if (!row || row.source !== 'manual') return
  const { booking, event } = manualToSheet(row)
  await backupToSheet(booking, event)
}

/** Reemplaza ids de usuario por nombres (staff.full_name) en las filas de una lista. Solo el administrador puede leer staff. */
async function attachNames(session: Session, rows: Record<string, unknown>[], fields: string[]): Promise<void> {
  if (session.me.role !== 'admin') return
  const ids = new Set<string>()
  for (const r of rows) for (const f of fields) if (typeof r[f] === 'string' && UUID.test(r[f] as string)) ids.add(r[f] as string)
  if (!ids.size) return
  const { data } = await userRest<{ user_id: string; full_name: string }[]>(session.token, `staff?select=user_id,full_name&user_id=in.(${[...ids].join(',')})`)
  const names = new Map(data.map((s) => [s.user_id, s.full_name]))
  for (const r of rows) for (const f of fields) if (typeof r[f] === 'string') r[`${f}_name`] = names.get(r[f] as string) ?? null
}

/** Una página de un listado del panel (con los mismos roles, columnas y filtros): la usan el panel y Copiloto (que consulta como quien pregunta). */
export async function listRows(session: Session, resource: string, p: URLSearchParams): Promise<{ rows: Record<string, unknown>[]; total: number; page: number; size: number }> {
  const def = Object.hasOwn(LISTS, resource) ? LISTS[resource] : undefined
  if (!def) throw new ApiError(404, 'not_found')
  requireRole(session, ...def.roles)
  const { page, size, range } = pageParams(p)
  const query = [`select=${def.select(session)}`, ...def.filters(p, session), `order=${orderParam(def, p)}`].join('&')
  const { data, total } = await userRest<Record<string, unknown>[]>(session.token, `${def.rel}?${query}`, { count: true, range })
  if (def.nameFields) await attachNames(session, data, def.nameFields)
  return { rows: data, total: total ?? data.length, page, size }
}

export async function listResource(session: Session, resource: string, p: URLSearchParams): Promise<Response> {
  return json(await listRows(session, resource, p))
}

/**
 * Historial de operadores de una reserva (capacidad habitual / operador alternativo), el más reciente primero. La base solo se lo entrega
 * al administrador y al asesor de la venta. Si aún no existe la tabla (migración pendiente), vacío: la ficha sale igual.
 */
const assignmentsOf = (token: string, id: string): Promise<Record<string, unknown>[]> =>
  userRest<Record<string, unknown>[]>(token, `booking_assignments?booking_id=eq.${id}&select=*&order=assigned_at.desc`).then((r) => r.data, () => [])

/** Ficha de una reserva: datos + pagos + novedades + historial de modificaciones (solo administrador). */
export async function bookingDetail(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const t = session.token
  const [booking, payments, changes, audit, loss, transfers, assignments] = await Promise.all([
    userRest<Record<string, unknown>[]>(t, `admin_bookings?id=eq.${id}&select=*`),
    userRest<Record<string, unknown>[]>(t, `payments?booking_id=eq.${id}&select=*&order=occurred_at.asc`),
    userRest<Record<string, unknown>[]>(t, `booking_changes?booking_id=eq.${id}&select=*&order=reported_at.desc`),
    userRest<Record<string, unknown>[]>(t, `audit_log?select=*&order=at.desc&limit=60&or=(and(table_name.eq.bookings,record_id.eq.${id}),and(table_name.eq.booking_changes,new_values->>booking_id.eq.${id}),and(table_name.eq.payments,new_values->>booking_id.eq.${id}),and(table_name.eq.operator_losses,new_values->>booking_id.eq.${id}),and(table_name.eq.operator_losses,old_values->>booking_id.eq.${id}),and(table_name.eq.balance_transfers,new_values->>from_booking_id.eq.${id}),and(table_name.eq.balance_transfers,new_values->>to_booking_id.eq.${id}))`),
    // «Perdida por el operador» (solo el administrador la lee; si la base aún no tiene la tabla, la ficha sale igual).
    userRest<Record<string, unknown>[]>(t, `operator_losses?booking_id=eq.${id}&select=provider_name,reason,marked_at,was_cancelled`).catch(() => ({ data: [] as Record<string, unknown>[], total: null })),
    // Traslados de saldo de la reserva (entrada y salida, también los anulados). Sin la migración, la ficha sale igual.
    userRpc<unknown[]>(t, 'booking_transfers', { p_booking: id }).catch(() => [] as unknown[]),
    assignmentsOf(t, id),
  ])
  if (!booking.data[0]) throw new ApiError(404, 'not_found')
  await attachNames(session, payments.data, ['reported_by', 'verified_by'])
  await attachNames(session, changes.data, ['reported_by', 'decided_by'])
  await attachNames(session, audit.data, ['actor_id'])
  await attachNames(session, assignments, ['assigned_by'])
  return json({ booking: booking.data[0], payments: payments.data, changes: changes.data, audit: audit.data, operator_loss: loss.data[0] ?? null, transfers: Array.isArray(transfers) ? transfers : [], assignments })
}

/** Resumen operativo (todos los roles; el proveedor lo recibe sin importes). */
export async function opsSummary(session: Session): Promise<Response> {
  requireRole(session, 'admin', 'advisor', 'provider')
  return json(await userRpc<unknown>(session.token, 'ops_summary'))
}

/** Ficha de solo lectura para asesores/proveedores: la reserva (según su rol), sus abonos y sus novedades. */
export async function opsDetail(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin', 'advisor', 'provider')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const t = session.token
  const cols = LISTS['ops-bookings']!.select(session)
  const [b, pays, changes, assignments] = await Promise.all([
    userRest<Record<string, unknown>[]>(t, `ops_bookings?id=eq.${id}&select=${cols}`),
    userRest<Record<string, unknown>[]>(t, `ops_payments?booking_id=eq.${id}&select=id,kind,status,amount_cop,method,occurred_at&order=occurred_at.asc`),
    userRest<Record<string, unknown>[]>(t, `my_changes?booking_id=eq.${id}&select=id,kind,reason,reported_at,original_date,new_date,original_slot_id,new_slot_id,original_start_time,new_start_time,approval_status,decided_at,admin_comment&order=reported_at.desc`),
    // El proveedor (operación) no ve el historial de operadores: la base le devuelve vacío.
    session.me.role === 'provider' ? Promise.resolve([]) : assignmentsOf(t, id),
  ])
  if (!b.data[0]) throw new ApiError(404, 'not_found')
  return json({ booking: b.data[0], payments: pays.data, changes: changes.data, assignments })
}

/** Estado de WhatsApp (Superchat) para el administrador: configuración, plantillas aprobadas y tiempos de envío. */
export async function whatsappStatus(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  return json(await diagnose())
}

export async function whatsappTest(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (body.kind !== 'paidAdvisor' && body.kind !== 'pendingAdvisor') throw bad('invalid_data')
  const r = await sendTest(body.kind)
  if ('error' in r) throw bad('no_advisor')
  return json(r)
}

export async function settlementDetail(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const t = session.token
  const [s, items, adjustments] = await Promise.all([
    userRest<Record<string, unknown>[]>(t, `provider_settlements?id=eq.${id}&select=*,provider:providers(name)`),
    userRest<Record<string, unknown>[]>(t, `admin_bookings?settlement_id=eq.${id}&select=id,date,experience_id,holder_name,pax,payable_cop,commission_cop,commission_rule&order=date.asc`),
    userRest<Record<string, unknown>[]>(t, `settlement_adjustments?settlement_id=eq.${id}&select=*&order=created_at.asc`),
  ])
  if (!s.data[0]) throw new ApiError(404, 'not_found')
  return json({ settlement: s.data[0], bookings: items.data, adjustments: adjustments.data })
}

/**
 * GET /api/admin/settlements/:id/pdf · el PDF de la liquidación para mandárselo al proveedor: la cuenta, una fila por reserva y cada pago
 * con quién lo recibió. Solo el administrador. Lee lo mismo que la ficha (`settlementDetail`) más los pagos de esas reservas.
 */
export async function settlementPdf(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const t = session.token
  const [s, items, adjustments] = await Promise.all([
    userRest<SettlementRecord[]>(t, `provider_settlements?id=eq.${id}&select=*,provider:providers(name)`),
    userRest<SettlementBooking[]>(t, `admin_bookings?settlement_id=eq.${id}&select=id,date,experience_id,plan_name,slot_id,start_time,holder_name,adults,children,infants,payable_cop,net_paid_cop,commission_cop,attendance_status,booking_status,provider_collected_cop,transfer_in_cop,transfer_out_cop&order=date.asc,holder_name.asc`),
    userRest<SettlementAdjustment[]>(t, `settlement_adjustments?settlement_id=eq.${id}&select=amount_cop,reason,created_at&order=created_at.asc`),
  ])
  if (!s.data[0]) throw new ApiError(404, 'not_found')
  const ids = items.data.map((b) => b.id)
  const payments = ids.length
    ? (await userRest<SettlementPayment[]>(t, `payments?booking_id=in.(${ids.join(',')})&status=in.(approved,pending_verification)&select=booking_id,kind,status,amount_cop,method,received_by,occurred_at,reference&order=occurred_at.asc`)).data
    : []
  const view = settlementView({ settlement: s.data[0], bookings: items.data, payments, adjustments: adjustments.data }, todayInColombia())
  const pdf = await renderSettlementPdf(view)
  return new Response(pdf as BodyInit, {
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${view.fileName}"`, 'cache-control': 'no-store' },
  })
}

function range(p: URLSearchParams): { from: string; to: string } {
  const today = todayInColombia()
  const first = `${today.slice(0, 8)}01`
  const from = isIsoDate(p.get('from')) ? p.get('from')! : first
  const to = isIsoDate(p.get('to')) ? p.get('to')! : today
  if (to < from) throw bad('invalid_range')
  return { from, to }
}

export async function dashboard(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = range(p)
  const exp = p.get('experience')
  const prov = p.get('provider')
  const data = await userRpc<unknown>(session.token, 'admin_dashboard', {
    p_from: from,
    p_to: to,
    p_basis: p.get('basis') === 'activity' ? 'activity' : 'created',
    p_experience: exp && /^[a-z]{1,20}$/.test(exp) ? exp : null,
    p_provider: isUuid(prov) ? prov : null,
    p_status: p.get('status') && /^[a-z_]{1,30}$/.test(p.get('status')!) ? p.get('status') : null,
  })
  return json(data)
}

/** «Anuncios» · indicadores de un mes (`month=YYYY-MM`; sin él, el mes en curso). Solo el administrador. */
export async function teamKpis(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const month = p.get('month')
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('invalid_data')
  return json(await userRpc<unknown>(session.token, 'team_kpis', { p_month: month ? `${month}-01` : null }))
}

export async function providerSummary(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = range(p)
  return json(await userRpc<unknown>(session.token, 'provider_summary', { p_from: from, p_to: to }))
}

export async function monthReport(session: Session, p: URLSearchParams, fn: 'month_report' | 'closing_drift'): Promise<Response> {
  requireRole(session, 'admin')
  const period = p.get('period')
  if (!period || !/^\d{4}-\d{2}$/.test(period)) throw bad('invalid_data')
  return json(await userRpc<unknown>(session.token, fn, { p_period: `${period}-01` }))
}

const REPORTS = new Set([
  'reservas_dia', 'reservas_semana', 'reservas_mes', 'ventas_experiencia', 'ventas_proveedor', 'reservas_estado', 'asistencia',
  'saldos_pendientes', 'pagos_recibidos', 'comisiones_por_liquidar', 'cancelaciones_reprogramaciones', 'cierres',
])
export const REPORT_NAMES = [...REPORTS]

/** Reportes de «vendido vs. realizado», cancelaciones por motivo y traslados de saldo (salen de activity_report, migración 20270220000000). */
const ACTIVITY_REPORTS = new Set(['vendido_realizado', 'cancelaciones_motivo', 'traslados_saldo'])
const CATEGORY_ES: Record<string, string> = {
  weather: 'No realizada por clima', operator: 'Cancelada por el operador', client: 'Cancelada por el cliente',
  logistics: 'No realizada por problemas operativos o logísticos', other: 'Cancelada por otro motivo', uncategorized: 'Sin clasificar',
}
const MODE_ES: Record<string, string> = { add_value: 'Sumó al valor de la actividad', pay_balance: 'Abonó al saldo de la actividad' }
type ActRow = Record<string, unknown>
interface ActivityReport { by_day: ActRow[]; cancellations: ActRow[]; transfers: ActRow[] }

/** Resumen de «vendido vs. realizado», cancelaciones y traslados del periodo (Reportes). */
export async function activityReport(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = range(p)
  return json({ ok: true, result: await userRpc<ActivityReport>(session.token, 'activity_report', { p_from: from, p_to: to }) })
}

/** Filas de un reporte de actividad, con los nombres de columna del panel. */
export function activityRows(name: string, r: ActivityReport): Record<string, unknown>[] {
  if (name === 'vendido_realizado') {
    return r.by_day.map((d) => ({
      'Día': d.day, 'Vendidas': d.sold_n, 'Vendido (COP)': d.sold_cop, 'Actividades del día': d.activities_n, 'Realizadas': d.realized_n, 'Realizado (COP)': d.realized_cop,
      'No realizadas': d.not_realized_n, 'No realizado (COP)': d.not_realized_cop, 'Por clima': d.weather_n, 'Por el operador': d.operator_n, 'Por el cliente': d.client_n,
      'Otras causas': d.other_n, 'Trasladado (COP)': d.transferred_cop,
    }))
  }
  if (name === 'cancelaciones_motivo') {
    return r.cancellations.map((c) => ({
      'Fecha actividad': c.activity_date, 'Vendida': c.sale_date, 'Cliente': c.holder_name, 'Experiencia': c.plan_name ?? c.experience, 'Pasajeros': c.pax,
      'Valor vendido (COP)': c.value_cop, 'Motivo': CATEGORY_ES[String(c.category)] ?? c.category, 'Detalle': c.reason, 'Operador': c.operator, 'Asesor': c.advisor_name ?? 'Web',
      'Pagado (COP)': c.paid_cop, 'Trasladado (COP)': c.transferred_cop, 'Reembolsado (COP)': c.refunded_cop, 'Pagado sin usar (COP)': c.retained_cop, 'ID de reserva': c.booking_id,
    }))
  }
  return r.transfers.map((t) => ({
    'Fecha del traslado': t.day, 'Cliente': t.from_holder, 'Actividad de origen': t.from_plan ?? t.from_experience, 'Fecha origen': t.from_date,
    'Valor de origen (COP)': t.from_value_cop, 'Motivo de origen': CATEGORY_ES[String(t.from_category)] ?? t.from_category, 'Trasladado (COP)': t.amount_cop,
    'Actividad receptora': t.to_plan ?? t.to_experience, 'Fecha receptora': t.to_date, 'Valor original receptora (COP)': t.to_value_before_cop,
    'Valor final receptora (COP)': t.to_value_after_cop, 'Total aplicado a la receptora (COP)': t.to_applied_cop, 'Cómo se aplicó': MODE_ES[String(t.mode)] ?? t.mode,
    'Estado': t.voided ? `Anulado: ${String(t.void_reason ?? '')}` : 'Vigente', 'Motivo': t.reason, 'Registró': t.by, 'ID origen': t.from_id, 'ID receptora': t.to_id,
  }))
}

export async function report(session: Session, p: URLSearchParams, format: 'json' | 'csv'): Promise<Response> {
  const name = p.get('report') ?? ''
  const { from, to } = range(p)
  const basis = p.get('basis') === 'activity' ? 'activity' : 'created'
  const exp = p.get('experience')
  const prov = p.get('provider')
  let rows: Record<string, unknown>[]
  let filename: string
  if (name === 'ops_bookings') {
    // Exportación operativa: la ven administrador, asesor y proveedor, siempre a través de la vista que ya recorta filas y columnas.
    requireRole(session, 'admin', 'advisor', 'provider')
    const def = LISTS['ops-bookings']!
    const query = [`select=date,slot_id,experience_id,holder_name,pax,booking_status,attendance_status,notes`, ...def.filters(p, session), 'order=date.asc', 'limit=5000'].join('&')
    rows = (await userRest<Record<string, unknown>[]>(session.token, `ops_bookings?${query}`)).data
    filename = `operacion_${from}_${to}`
  } else if (name === 'reservas') {
    // Lista de reservas con EXACTAMENTE los mismos filtros de la pantalla.
    requireRole(session, 'admin')
    const query = [
      'select=id,created_at,date,experience_id,slot_id,pax,adults,children,infants,holder_name,holder_phone,holder_email,provider_name,advisor_name,booking_status,payment_status,attendance_status,total_cop,discount_cop,payable_cop,net_paid_cop,balance_due_cop,commission_cop,commission_status,origin,cancel_reason',
      ...bookingFilters(p),
      'order=date.desc',
      'limit=10000',
    ].join('&')
    const { data } = await userRest<Record<string, unknown>[]>(session.token, `admin_bookings?${query}`)
    rows = data.map((r) => ({
      'ID de reserva': r.id, 'Creada': r.created_at, 'Fecha actividad': r.date, 'Experiencia': r.experience_id, 'Horario': r.slot_id, 'Pasajeros': r.pax, 'Adultos': r.adults, 'Niños': r.children, 'Infantes': r.infants,
      'Cliente': r.holder_name, 'WhatsApp': r.holder_phone, 'Correo': r.holder_email, 'Proveedor': r.provider_name, 'Asesor': r.advisor_name,
      'Estado de reserva': r.booking_status, 'Estado de pago': r.payment_status, 'Asistencia': r.attendance_status,
      'Total (COP)': r.total_cop, 'Descuento (COP)': r.discount_cop, 'Valor (COP)': r.payable_cop, 'Pagado neto (COP)': r.net_paid_cop, 'Saldo (COP)': r.balance_due_cop,
      'Comisión (COP)': r.commission_cop, 'Estado comisión': r.commission_status, 'Origen': r.origin, 'Motivo cancelación': r.cancel_reason,
    }))
    filename = `reservas_${from}_${to}`
  } else if (ACTIVITY_REPORTS.has(name)) {
    requireRole(session, 'admin')
    rows = activityRows(name, await userRpc<ActivityReport>(session.token, 'activity_report', { p_from: from, p_to: to }))
    filename = `${name}_${from}_${to}`
  } else {
    requireRole(session, 'admin')
    if (!REPORTS.has(name)) throw new ApiError(404, 'unknown_report')
    rows = await userRpc<Record<string, unknown>[]>(session.token, 'admin_report', {
      p_report: name,
      p_from: from,
      p_to: to,
      p_basis: basis,
      p_experience: exp && /^[a-z]{1,20}$/.test(exp) ? exp : null,
      p_provider: isUuid(prov) ? prov : null,
    })
    filename = `${name}_${from}_${to}`
  }
  // Nombres de columna de la base → lenguaje del panel (sin migración).
  const RENAME: Record<string, string> = { 'Ventas netas (COP)': 'Valor de las reservas (COP)', 'Venta neta (COP)': 'Valor (COP)', 'Ventas brutas (COP)': 'Total antes de descuentos (COP)' }
  rows = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [RENAME[k] ?? k, v])))
  if (format === 'json') return json({ rows })
  return new Response(toCsv(rows), {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}.csv"`,
      'cache-control': 'no-store',
    },
  })
}

// ---------- Proveedores, reglas, personal ----------
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

export async function saveProvider(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const row = {
    name: str(body.name, 80),
    contact_name: str(body.contact_name, 80),
    phone: str(body.phone, 30),
    email: str(body.email, 120),
    notes: str(body.notes, 500),
    active: body.active === false ? false : true,
  }
  if (!row.name) throw bad('invalid_data')
  const id = body.id
  if (id !== undefined) {
    if (!isUuid(id as string)) throw bad('invalid_data')
    const r = await userRest<unknown[]>(session.token, `providers?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(row), headers: { prefer: 'return=representation' } })
    if (!r.data.length) throw new ApiError(404, 'not_found')
  } else {
    await userRest(session.token, 'providers', { method: 'POST', body: JSON.stringify(row), headers: { prefer: 'return=minimal' } })
  }
  return json({ ok: true })
}

const EXPERIENCES = new Set(['parasail'])
const KINDS = new Set(['percent_of_sale', 'fixed_per_pax', 'fixed_per_booking'])

export async function createRule(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const kind = body.kind as string
  if (!KINDS.has(kind) || !isUuid(body.provider_id as string)) throw bad('invalid_data')
  const exp = body.experience_id ? String(body.experience_id) : null
  if (exp && !EXPERIENCES.has(exp)) throw bad('invalid_data')
  const row: Record<string, unknown> = {
    provider_id: body.provider_id,
    experience_id: exp,
    kind,
    percent_bp: null,
    amount_cop: null,
    valid_from: isIsoDate(body.valid_from as string) ? body.valid_from : todayInColombia(),
    notes: str(body.notes, 300),
  }
  if (kind === 'percent_of_sale') {
    // El administrador escribe el porcentaje (ej. 12.5); se guarda en puntos básicos enteros.
    const pct = Number(body.percent)
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw bad('invalid_data')
    row.percent_bp = Math.round(pct * 100)
  } else {
    const amount = Number(body.amount_cop)
    if (!Number.isInteger(amount) || amount < 0 || amount > 100_000_000) throw bad('invalid_data')
    row.amount_cop = amount
  }
  // Vigencias consecutivas: al crear una regla nueva para el mismo proveedor y experiencia, la anterior se cierra el día previo.
  const same = `provider_id=eq.${body.provider_id}&active=eq.true&valid_to=is.null&${exp ? `experience_id=eq.${exp}` : 'experience_id=is.null'}`
  const previous = await userRest<{ id: string; valid_from: string }[]>(session.token, `commission_rules?select=id,valid_from&${same}`)
  for (const prev of previous.data) {
    if ((row.valid_from as string) <= prev.valid_from) throw bad('rule_overlap')
    const end = new Date(Date.parse(row.valid_from as string) - 86_400_000).toISOString().slice(0, 10)
    await userRest(session.token, `commission_rules?id=eq.${prev.id}`, { method: 'PATCH', body: JSON.stringify({ valid_to: end }), headers: { prefer: 'return=minimal' } })
  }
  await userRest(session.token, 'commission_rules', { method: 'POST', body: JSON.stringify({ ...row, created_by: session.me.id }), headers: { prefer: 'return=minimal' } })
  return json({ ok: true })
}

export async function deactivateRule(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad('invalid_data')
  await userRest(session.token, `commission_rules?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ active: false }), headers: { prefer: 'return=minimal' } })
  return json({ ok: true })
}

export async function resolveIntegration(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!/^\d{1,12}$/.test(id)) throw bad('invalid_data')
  await userRest(session.token, `integration_log?id=eq.${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ resolved_at: new Date().toISOString(), resolved_by: session.me.id }),
    headers: { prefer: 'return=minimal' },
  })
  return json({ ok: true })
}

/** Marca como revisados todos los registros de integración abiertos (los mismos que lista «Sin revisar»). */
export async function resolveAllIntegrations(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  await userRest(session.token, 'integration_log?resolved_at=is.null', {
    method: 'PATCH',
    body: JSON.stringify({ resolved_at: new Date().toISOString(), resolved_by: session.me.id }),
    headers: { prefer: 'return=minimal' },
  })
  return json({ ok: true })
}

// ---------- Personal (usuarios de acceso) ----------
export async function listUsers(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  return json({ rows: await userRpc<unknown[]>(session.token, 'admin_list_staff') })
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** Roles que el administrador puede asignar a una cuenta. */
const STAFF_ROLES: string[] = ['admin', 'advisor', 'provider', 'availability', 'driver']

export async function createUser(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const email = str(body.email, 120)?.toLowerCase()
  const password = typeof body.password === 'string' ? body.password : ''
  const fullName = str(body.full_name, 80)
  const role = body.role as string
  if (!email || !EMAIL.test(email) || !fullName || !STAFF_ROLES.includes(role)) throw bad('invalid_data')
  if (password.length < 10 || password.length > 72) throw bad('weak_password')
  if (role === 'provider' && !isUuid(body.provider_id as string)) throw bad('provider_required')
  // Usuario de disponibilidad o conductor: sus productos autorizados se pueden enviar al crearlo (se validan ANTES de crear la cuenta).
  const products = (role === 'availability' || role === 'driver') && body.products !== undefined ? (coerce('products', body.products) as string[]) : null
  const created = await serviceFetch('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) })
  const user = (await created.json().catch(() => null)) as { id?: string; msg?: string; error_code?: string } | null
  if (!created.ok || !user?.id) {
    if (created.status === 422 || /already/i.test(user?.msg ?? '')) throw new ApiError(409, 'email_in_use')
    console.error('[admin] no se pudo crear el usuario', created.status, user?.error_code)
    throw new ApiError(502, 'auth_unavailable')
  }
  try {
    await userRpc(session.token, 'admin_create_staff', { p_user: user.id, p_role: role, p_full_name: fullName, p_provider: role === 'provider' ? body.provider_id : null })
    if (products) await userRpc(session.token, 'admin_set_staff_products', { p_user: user.id, p_products: products })
  } catch (e) {
    // No dejar una cuenta de acceso sin rol: se revierte la creación.
    await serviceFetch(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' }).catch(() => undefined)
    throw e
  }
  return json({ ok: true, id: user.id })
}

export async function updateUser(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad('invalid_data')
  const role = body.role as string
  const fullName = str(body.full_name, 80)
  if (!STAFF_ROLES.includes(role) || !fullName || typeof body.active !== 'boolean') throw bad('invalid_data')
  // Correo y contraseña (opcionales): se validan ANTES de cambiar nada.
  const email = body.email === undefined || body.email === null || body.email === '' ? null : str(body.email, 120)?.toLowerCase() ?? ''
  const password = typeof body.password === 'string' && body.password !== '' ? body.password : null
  if (email !== null && !EMAIL.test(email)) throw bad('invalid_data')
  if (password !== null && (password.length < 10 || password.length > 72)) throw bad('weak_password')
  await userRpc(session.token, 'admin_update_staff', {
    p_user: id,
    p_role: role,
    p_full_name: fullName,
    p_provider: role === 'provider' && isUuid(body.provider_id as string) ? body.provider_id : null,
    p_active: body.active,
  })
  if (email !== null || password !== null) {
    const res = await serviceFetch(`/auth/v1/admin/users/${id}`, { method: 'PUT', body: JSON.stringify({ ...(email !== null ? { email, email_confirm: true } : {}), ...(password !== null ? { password } : {}) }) })
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { msg?: string; error_code?: string } | null
      if (res.status === 422 || /already|registered/i.test(err?.msg ?? '') || err?.error_code === 'email_exists') throw new ApiError(409, 'email_in_use')
      console.error('[admin] no se pudo actualizar la cuenta de acceso', res.status, err?.error_code)
      throw new ApiError(502, 'auth_unavailable')
    }
  }
  return json({ ok: true })
}

/** Elimina a una persona del equipo: primero su rol en la base (la base valida permisos, que no sea uno mismo, etc.) y luego su cuenta de acceso. */
export async function deleteUser(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad('invalid_data')
  await userRpc(session.token, 'admin_delete_staff', { p_user: id })
  const res = await serviceFetch(`/auth/v1/admin/users/${id}`, { method: 'DELETE' })
  // Si la cuenta de acceso no se pudo borrar, la persona ya no tiene rol (sin acceso a nada); se avisa para borrarla a mano.
  if (!res.ok && res.status !== 404) {
    console.error('[admin] usuario sin rol pero su cuenta de acceso sigue existiendo', id, res.status)
    return json({ ok: true, authAccountRemoved: false })
  }
  return json({ ok: true, authAccountRemoved: true })
}

export async function sheetsImport(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  return json(await importSheetCollections(session, body.dryRun !== false))
}

/**
 * Elimina reservas (solo administrador). `mode: 'ids'` borra las indicadas; `mode: 'cancelled'` borra todas las canceladas y `mode: 'pending'` las que siguen pendientes de pago online (hasta 500 por vez).
 * La base decide qué se puede borrar (no las ya liquidadas ni las de un mes cerrado: se omiten y se informan) y después se quitan de la
 * hoja de Google las filas de las que sí se borraron.
 */
export async function deleteBookings(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (body.confirm !== 'ELIMINAR') throw bad('confirmation_required')
  const reason = str(body.reason, 300)
  if (!reason || reason.length < 3) throw bad('reason_required')
  let ids: string[]
  if (body.mode === 'cancelled' || body.mode === 'pending') {
    const filter = body.mode === 'cancelled' ? 'booking_status=eq.cancelled' : 'online_status=eq.pending_payment'
    const { data } = await userRest<{ id: string }[]>(session.token, `admin_bookings?select=id&${filter}&order=created_at.asc&limit=500`)
    ids = data.map((r) => r.id)
  } else {
    if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > 200 || !body.ids.every((i) => typeof i === 'string' && isUuid(i))) throw bad('invalid_data')
    ids = [...new Set(body.ids as string[])]
  }
  if (!ids.length) return json({ deleted: [], skipped: [], sheets: { status: 'removed', removed: 0 } satisfies SheetDeleteResult })
  const result = await userRpc<{ deleted: string[]; skipped: { id: string; reason: string }[] }>(session.token, 'admin_delete_bookings', { p_ids: ids, p_reason: reason, p_confirm: 'ELIMINAR' })
  const sheets: SheetDeleteResult = result.deleted.length ? await deleteFromSheet(result.deleted) : { status: 'removed', removed: 0 }
  return json({ deleted: result.deleted, skipped: result.skipped, sheets })
}

export { cleanQuery }

/**
 * Bold aprobó el pago pero su aviso (webhook) NO llegó: el administrador lo confirma a mano. Hace lo mismo que haría el aviso de
 * Bold (reserva pagada → confirmación, correo al cliente y al equipo, WhatsApp al cliente y al asesor, compra a Meta/GA4 y respaldo en
 * la hoja), pero queda a nombre de quien lo hizo, con su motivo, en «Errores de integración». Es idempotente: si la reserva ya está
 * pagada (p. ej. el aviso llegó justo antes) no hace nada y avisa. El dinero NO se mueve aquí: se confirma que Bold ya lo recibió.
 */
export async function confirmOnlinePayment(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const id = uuidArg(body.booking_id)
  if (!id) throw bad('invalid_data')
  const reason = str(body.reason, 300)
  if (!reason || reason.length < 3) throw bad('reason_required')
  const boldPaymentId = str(body.bold_payment_id, 80) ?? undefined
  const booking = await getBooking(id)
  if (!booking) throw new ApiError(404, 'not_found')
  if (booking.status === 'paid') throw new ApiError(409, 'already_paid')
  if (booking.status !== 'pending_payment' && booking.status !== 'expired' && booking.status !== 'payment_failed') throw new ApiError(409, 'not_confirmable')
  const gw = providerOf(booking)
  const Gw = PROVIDER_LABEL[gw]

  const patch = { paid_at: new Date().toISOString(), ...(boldPaymentId ? { bold_payment_id: gw === 'wompi' && !boldPaymentId.startsWith('wompi:') ? `wompi:${boldPaymentId}` : boldPaymentId } : {}) }
  const updated = await markPaidIfUnpaid(id, patch)
  if (!updated) throw new ApiError(409, 'already_paid') // alguien (el aviso de Bold) la pagó justo antes
  // Compra con varias actividades: el mismo cobro paga a todas las reservas del carrito.
  const others = await markGroupMembersPaid(updated, patch)
  for (const o of others) await annotateOnlinePayment(o.id, { verification_result: 'confirmado_a_mano', note: `Confirmado a mano por ${session.me.full_name} junto con la reserva ${id} (misma compra). ${reason}` })

  // El libro de pagos queda «aprobado» por el disparador; se aclara que esta vez lo confirmó una persona y no el aviso firmado de Bold.
  await annotateOnlinePayment(id, { verification_result: 'confirmado_a_mano', note: `Confirmado a mano por ${session.me.full_name}: ${Gw} aprobó el pago pero su aviso no llegó. ${reason}` })
  waitUntil(logIntegration(gw, 'warning', `Pago confirmado a mano por ${session.me.full_name}: ${Gw} lo aprobó pero su aviso no llegó (revisar el webhook). Motivo: ${reason}`, { bookingId: id, detail: { by: session.me.id, boldPaymentId: boldPaymentId ?? null } }))
  // Mismos efectos que el aviso de Bold (correo, WhatsApp, Meta/GA4, hoja). El WhatsApp se espera para decirle al administrador si salió.
  const whatsapp = await runPaidEffects(updated, 'MANUAL_CONFIRM')
  for (const o of others) await runPaidEffects(o, 'MANUAL_CONFIRM')
  return json({ ok: true, status: 'paid', whatsapp })
}

/** Envía a la hoja de Google todas las ventas manuales que ya existen (por si se registraron antes de esta sincronización). */
export async function syncManualSales(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const { data } = await userRest<{ id: string }[]>(session.token, 'admin_bookings?select=id&source=eq.manual&order=created_at.asc&limit=300')
  let sent = 0
  for (const r of data) {
    await syncManualToSheet(r.id)
    sent++
  }
  return json({ sent })
}
