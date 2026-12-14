import { APPROVAL, ATTENDANCE, BOOKING_STATUS, CANCEL_CATEGORY, CHANGE_KINDS, COMMISSION_STATUS, EXPERIENCES, LEDGER_STATUS, PAY_METHODS, ROLES, SETTLEMENT_STATUS, SLOTS, slotText } from './labels'
import { day, money, timeLabel } from './format'

export interface AuditRow {
  id: number
  at: string
  actor_id: string | null
  actor_id_name?: string | null
  actor_role: string
  action: string
  table_name: string
  record_id: string | null
  old_values: Record<string, unknown> | null
  new_values: Record<string, unknown> | null
  reason: string | null
}

const TABLES: Record<string, string> = {
  bookings: 'Reserva', payments: 'Pago', booking_changes: 'Novedad', commission_rules: 'Regla de comisión', providers: 'Proveedor', staff: 'Usuario',
  whatsapp_recipients: 'Número de avisos de venta', whatsapp_report_settings: 'Administración de avisos de venta',
  visit_alert_recipients: 'Número de alertas de visitas', visit_alert_settings: 'Administración de alertas de visitas',
  provider_settlements: 'Liquidación', settlement_adjustments: 'Ajuste de liquidación', month_closings: 'Cierre mensual', closing_overrides: 'Corrección extraordinaria',
  balance_transfers: 'Traslado de saldo',
}
export const TABLE_OPTIONS = TABLES
/** Tablas cuyo nombre es femenino (para el título: «Reserva modificada»). */
const FEMININE = new Set(['bookings', 'booking_changes', 'commission_rules', 'whatsapp_report_settings', 'visit_alert_settings', 'provider_settlements', 'closing_overrides'])

const FIELDS: Record<string, string> = {
  adults: 'Adultos', children: 'Niños', holder_document: 'Documento', infants: 'Infantes',
  booking_status: 'Estado de reserva', attendance_status: 'Asistencia', total_cop: 'Precio total', discount_cop: 'Descuento', date: 'Fecha de la actividad', original_date: 'Fecha original',
  slot_id: 'Horario', start_time: 'Hora', new_slot_id: 'Horario nuevo', new_start_time: 'Hora nueva',
  provider_id: 'Proveedor', advisor_id: 'Asesor', notes: 'Observaciones', cancel_reason: 'Motivo de cancelación', cancel_category: 'Categoría de la cancelación', cancel_provider_id: 'Operador de la cancelación', void_reason: 'Motivo de la anulación', voided_at: 'Anulado el', commission_cop: 'Comisión', commission_status: 'Estado de comisión',
  settlement_id: 'Liquidación', status: 'Estado', amount_cop: 'Valor', experience_id: 'Experiencia', holder_name: 'Nombre', holder_phone: 'WhatsApp', holder_email: 'Correo', lodging: 'Alojamiento',
  approval_status: 'Aprobación', admin_comment: 'Comentario del administrador', verified_by: 'Verificado por', method: 'Medio', active: 'Activo', role: 'Rol', reschedule_count: 'Reprogramaciones',
  adjustments_cop: 'Ajustes', commission_total_cop: 'Comisión total', paid_at: 'Pagada el', percent_bp: 'Porcentaje', amount_cop_: 'Valor',
  name: 'Nombre', phone: 'WhatsApp', notify_paid: 'Aviso de venta pagada', notify_pending: 'Aviso de pago pendiente', managed: 'Lista administrada en el panel',
}

const MONEY = new Set(['total_cop', 'discount_cop', 'commission_cop', 'amount_cop', 'adjustments_cop', 'commission_total_cop', 'total_cop'])
const DICTS: Record<string, Record<string, { label: string }>> = {
  cancel_category: CANCEL_CATEGORY,
  booking_status: BOOKING_STATUS, attendance_status: ATTENDANCE, commission_status: COMMISSION_STATUS, approval_status: APPROVAL,
}

/** `experienceId` (si se conoce) permite escribir la hora de un horario de la web: «morning» es 5:00 a. m. en la parasail y 5:30 a. m. en el parasail. */
function show(key: string, v: unknown, experienceId?: string): string {
  if (v === null || v === undefined || v === '') return '—'
  if (key === 'slot_id' || key === 'new_slot_id' || key === 'original_slot_id') return experienceId ? slotText(experienceId, String(v)) : (SLOTS[String(v)] ?? String(v))
  if (key === 'start_time' || key === 'new_start_time' || key === 'original_start_time') return timeLabel(String(v)) || String(v)
  if (typeof v === 'boolean') return v ? 'Sí' : 'No'
  if (MONEY.has(key) && typeof v === 'number') return money(v)
  if (key === 'percent_bp' && typeof v === 'number') return `${v / 100} %`
  if (key === 'experience_id' || key === 'new_experience_id') return EXPERIENCES[String(v)] ?? String(v)
  if (key === 'date' || key === 'original_date' || key === 'new_date') return day(String(v))
  if (key === 'role') return ROLES[String(v)] ?? String(v)
  if (key === 'method') return PAY_METHODS[String(v)] ?? String(v)
  if (key === 'kind') return CHANGE_KINDS[String(v)] ?? String(v)
  if (key === 'status') return (LEDGER_STATUS[String(v)] ?? SETTLEMENT_STATUS[String(v)])?.label ?? String(v)
  const d = DICTS[key]?.[String(v)]
  if (d) return d.label
  if (typeof v === 'object') return '…'
  return String(v)
}

/** Texto legible de un renglón de auditoría. */
export function auditSummary(r: AuditRow, experienceId?: string): { title: string; changes: string[] } {
  const what = TABLES[r.table_name] ?? r.table_name
  // Concordancia: «Reserva modificada», «Pago modificado».
  const fem = FEMININE.has(r.table_name)
  const verb = (r.action === 'insert' ? 'creado' : r.action === 'delete' ? 'eliminado' : 'modificado').replace(/o$/, fem ? 'a' : 'o')
  const changes: string[] = []
  if (r.action === 'update') {
    for (const k of Object.keys(r.new_values ?? {})) {
      if (['updated_at', 'verified_at', 'decided_at', 'applied_at', 'commission_rule'].includes(k)) continue
      changes.push(`${FIELDS[k] ?? k}: ${show(k, r.old_values?.[k], experienceId)} → ${show(k, r.new_values?.[k], experienceId)}`)
    }
  } else if (r.action === 'insert') {
    const n = r.new_values ?? {}
    for (const k of ['kind', 'status', 'amount_cop', 'method', 'new_date', 'new_experience_id', 'reason']) if (n[k] !== undefined && n[k] !== null) changes.push(`${FIELDS[k] ?? (k === 'kind' ? 'Tipo' : k === 'reason' ? 'Motivo' : k === 'new_date' ? 'Nueva fecha' : k)}: ${show(k, n[k])}`)
  }
  // Un número de avisos que se agrega o se quita: qué número era (en un cambio solo se muestra lo que cambió).
  if ((r.table_name === 'whatsapp_recipients' || r.table_name === 'visit_alert_recipients') && r.action !== 'update') {
    const v = (r.action === 'delete' ? r.old_values : r.new_values) ?? {}
    changes.push(`${FIELDS.name}: ${show('name', v.name)} · ${FIELDS.phone}: ${show('phone', v.phone)}`)
    // Ventas: cada número elige qué avisos recibe. Visitas tiene un solo aviso, no hay nada que elegir.
    if (r.table_name === 'whatsapp_recipients') changes.push(`${FIELDS.notify_paid}: ${show('notify_paid', v.notify_paid)} · ${FIELDS.notify_pending}: ${show('notify_pending', v.notify_pending)}`)
  }
  return { title: `${what} ${verb}`, changes }
}
