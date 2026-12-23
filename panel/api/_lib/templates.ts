import { serviceFetch } from './admin/supabase.js'
import { env } from './env.js'

/** Un ID de plantilla: una palabra corta, sin espacios (la misma regla que revisa la base). */
export const TEMPLATE_ID = /^[A-Za-z0-9_-]{3,80}$/

/* ------------------------------------------------------------------ Plantillas de ventas y recordatorios ------------------------------------------------------------------ */

/**
 * Las plantillas de Superchat (avisos de venta al equipo, mensajes de venta al cliente y recordatorios):
 * el ID escrito en el panel (Comunicación → WhatsApp → Plantillas; se guarda en `whatsapp_template_settings`) manda y, vacío, se usa el de Vercel.
 */
export const SALES_TEMPLATES = {
  paidAdvisor: { column: 'paid_advisor_template_id', envVar: 'SUPERCHAT_TPL_PAID_ADVISOR' },
  // Reserva cerrada: el pago que la dejó en $0 (a quién se le pagó el saldo). Vacía: sale el «Venta pagada» con el detalle del cierre.
  closedAdvisor: { column: 'closed_advisor_template_id', envVar: 'SUPERCHAT_TPL_CLOSED_ADVISOR' },
  // A quien deja de operar una reserva (operador alternativo): aviso_cambio_operador. Vacía: no sale nada automático.
  operatorChangeAdvisor: { column: 'operator_change_template_id', envVar: 'SUPERCHAT_TPL_OPERATOR_CHANGE' },
  // La IA detectó el comprobante de un pago en el chat (parasail_alerta_comprobante): cliente, lo que dice el comprobante y su chat.
  receiptAdvisor: { column: 'receipt_advisor_template_id', envVar: 'SUPERCHAT_TPL_RECEIPT_ADVISOR' },
  pendingAdvisor: { column: 'pending_advisor_template_id', envVar: 'SUPERCHAT_TPL_PENDING_ADVISOR' },
  paidCustomer: { column: 'paid_customer_template_id', envVar: 'SUPERCHAT_TPL_PAID_CUSTOMER' },
  pendingCustomer: { column: 'pending_customer_template_id', envVar: 'SUPERCHAT_TPL_PENDING_CUSTOMER' },
  leadCustomer: { column: 'lead_customer_template_id', envVar: 'SUPERCHAT_TPL_LEAD_CUSTOMER' },
  prospectReminder: { column: 'prospect_reminder_template_id', envVar: 'SUPERCHAT_TPL_PROSPECT_REMINDER' },
  quoteExpiry: { column: 'quote_expiry_template_id', envVar: 'SUPERCHAT_TPL_QUOTE_EXPIRY' },
  reviewRequest: { column: 'review_request_template_id', envVar: 'SUPERCHAT_TPL_REVIEW_REQUEST' },
  // Venta rápida sin abono (paga al guía): su confirmación, el recordatorio del día anterior y el «pago recibido» al cerrarla.
  onsiteCustomer: { column: 'onsite_customer_template_id', envVar: 'SUPERCHAT_TPL_ONSITE_CUSTOMER' },
  paymentReceived: { column: 'payment_received_template_id', envVar: 'SUPERCHAT_TPL_PAYMENT_RECEIVED' },
  dayBefore: { column: 'day_before_template_id', envVar: 'SUPERCHAT_TPL_DAY_BEFORE' },
  // Al anular una reserva o cotización sin pagar: «tu reserva … fue cancelada por falta de pago» (reserva_cancelada).
  cancelCustomer: { column: 'cancel_customer_template_id', envVar: 'SUPERCHAT_TPL_CANCEL_CUSTOMER' },
  // Recordarle al cliente confirmar su reserva (desde la cotización, manual): cupos en orden de confirmación, abono y botón al pago.
  confirmCustomer: { column: 'confirm_customer_template_id', envVar: 'SUPERCHAT_TPL_CONFIRM_CUSTOMER' },
  // La cotización con plantilla (PDF de encabezado): para el cliente que no ha escrito en las últimas 24 h.
  quotePdf: { column: 'quote_pdf_template_id', envVar: 'SUPERCHAT_TPL_QUOTE_PDF' },
  // Cotización por WhatsApp, 4.º mensaje: «¿Cómo prefieres pagar?» con los botones «En línea» (enlace a /pagar/<código>) y «Transferencia».
  payChoice: { column: 'pay_choice_template_id', envVar: 'SUPERCHAT_TPL_PAY_CHOICE' },
  // Al tocar «Transferencia»: la plantilla con la imagen y los datos de la cuenta.
  transferData: { column: 'transfer_template_id', envVar: 'SUPERCHAT_TPL_TRANSFER_DATA' },
} as const
export type SalesTemplateKind = keyof typeof SALES_TEMPLATES
export const isSalesTemplate = (kind: string): kind is SalesTemplateKind => kind in SALES_TEMPLATES
export type TemplateKind = SalesTemplateKind
export type TemplateIds = Partial<Record<TemplateKind, string>>

/** Lo escrito en el panel para las plantillas de ventas, tal como viene de la fila de ajustes. */
export function panelSalesTemplateIds(row: Record<string, unknown> | undefined): TemplateIds {
  const out: TemplateIds = {}
  for (const kind of Object.keys(SALES_TEMPLATES) as SalesTemplateKind[]) {
    const v = row?.[SALES_TEMPLATES[kind].column]
    if (typeof v === 'string' && TEMPLATE_ID.test(v.trim())) out[kind] = v.trim()
  }
  return out
}

/** Los ID de ventas escritos en el panel (llave de servicio). Nunca lanza: si la tabla no existe o no responde, vacío (= los de Vercel). */
export async function salesTemplateIds(): Promise<TemplateIds> {
  try {
    const res = await serviceFetch('/rest/v1/whatsapp_template_settings?select=*&limit=1')
    if (!res.ok) return {}
    return panelSalesTemplateIds(((await res.json()) as Record<string, unknown>[])[0])
  } catch {
    return {}
  }
}

/** Los ID del panel que hacen falta para estos tipos de mensaje (solo consulta la tabla que toque). */
export async function panelIdsFor(kinds: readonly string[]): Promise<TemplateIds> {
  return kinds.some(isSalesTemplate) ? salesTemplateIds() : {}
}

/** El ID que se usa de verdad para cualquier plantilla: el del panel y, si está vacío, el de Vercel. */
export const pickTemplate = (kind: TemplateKind, panel: TemplateIds): string | undefined => panel[kind] || env.superchatTemplate(kind)
