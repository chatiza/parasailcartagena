import { requireCronAuth } from './_lib/auth.js'
import { handle, json } from './_lib/http.js'
import { listChannelsAndTemplates } from './_lib/superchat.js'
import { diagnose, sendTest } from './_lib/whatsapp-diagnose.js'

/** Nombre de la plantilla en Superchat → variable de entorno que debe llevar su ID. */
const TEMPLATE_BY_NAME: Record<string, string> = {
  reserva_confirmada: 'SUPERCHAT_TPL_PAID_CUSTOMER',
  pago_pendiente: 'SUPERCHAT_TPL_PENDING_CUSTOMER',
  alerta_venta_pagada: 'SUPERCHAT_TPL_PAID_ADVISOR',
  alerta_reserva_cerrada: 'SUPERCHAT_TPL_CLOSED_ADVISOR',
  aviso_cambio_operador: 'SUPERCHAT_TPL_OPERATOR_CHANGE',
  alerta_venta_sin_pago: 'SUPERCHAT_TPL_PENDING_ADVISOR',
  aviso_pago_pendiente: 'SUPERCHAT_TPL_PENDING_ADVISOR',
  recordatorio_reserva: 'SUPERCHAT_TPL_LEAD_CUSTOMER',
  recordatorio_pago: 'SUPERCHAT_TPL_LEAD_CUSTOMER',
  recordatorio_potencial: 'SUPERCHAT_TPL_PROSPECT_REMINDER',
  reactivacion_viaje_proximo: 'SUPERCHAT_TPL_PROSPECT_REMINDER',
  reserva_pago_en_sitio: 'SUPERCHAT_TPL_ONSITE_CUSTOMER',
  recordatorio_reserva_manana: 'SUPERCHAT_TPL_DAY_BEFORE',
  pago_recibido: 'SUPERCHAT_TPL_PAYMENT_RECEIVED',
  reserva_cancelada: 'SUPERCHAT_TPL_CANCEL_CUSTOMER',
  confirma_tu_reserva: 'SUPERCHAT_TPL_CONFIRM_CUSTOMER',
  cotizacion_pdf: 'SUPERCHAT_TPL_QUOTE_PDF',
  cotizacion_por_vencer: 'SUPERCHAT_TPL_QUOTE_EXPIRY',
  encuesta_experiencia: 'SUPERCHAT_TPL_REVIEW_REQUEST',
  forma_de_pago: 'SUPERCHAT_TPL_PAY_CHOICE',
  pago_pendiente_web: 'SUPERCHAT_TPL_PENDING_CUSTOMER_SITE',
}
const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')

/**
 * Comprobación de las plantillas de WhatsApp (protegida con CRON_SECRET).
 *  - GET /api/whatsapp-check → configuración y, por cada plantilla, su estado en Superchat y si el número de variables
 *    coincide con el que envía el código.
 *  - GET /api/whatsapp-check?list=1 → lista los canales y las plantillas de tu Superchat con sus IDs y propone qué variable
 *    de entorno lleva cada uno (así no hay que buscarlos a mano).
 *  - GET /api/whatsapp-check?send=paidAdvisor|pendingAdvisor → envía un mensaje de PRUEBA con datos de ejemplo solo al
 *    número del asesor (nunca a clientes) para ver cómo llega y probar el botón.
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    const params = new URL(request.url).searchParams
    if (params.get('list')) {
      const found = await listChannelsAndTemplates()
      if ('error' in found) return json({ error: found.error }, 502)
      const suggestedEnv: Record<string, string> = {}
      // El Superchat es compartido con otras marcas: las de Parasail llevan el prefijo `parasail_` y mandan sobre las que no lo llevan.
      const mine = (name: string) => name.startsWith('parasail_')
      for (const t of [...found.templates].sort((a, b) => Number(mine(norm(a.name))) - Number(mine(norm(b.name))))) {
        const envName = TEMPLATE_BY_NAME[norm(t.name).replace(/^parasail_/, '')]
        if (envName) suggestedEnv[envName] = t.id
      }
      const whatsapp = found.channels.filter((c) => (c.type ?? '').includes('whats'))
      if (whatsapp.length === 1) suggestedEnv.SUPERCHAT_CHANNEL_ID = whatsapp[0]!.id
      return json({
        channels: found.channels,
        templates: found.templates,
        suggestedEnv,
        missing: [...new Set([...Object.values(TEMPLATE_BY_NAME), 'SUPERCHAT_CHANNEL_ID'])].filter((k) => !(k in suggestedEnv)),
      })
    }
    const send = params.get('send')
    if (send) {
      if (send !== 'paidAdvisor' && send !== 'pendingAdvisor') return json({ error: 'send debe ser paidAdvisor o pendingAdvisor' }, 400)
      const r = await sendTest(send)
      if ('error' in r) return json({ error: 'no hay número de asesor (ADVISOR_WHATSAPP) configurado' }, 400)
      return json({ sent: r.sent.map((s) => ({ kind: s.kind, to: s.to, ok: s.ok })) })
    }
    return json(await diagnose())
  })
}
