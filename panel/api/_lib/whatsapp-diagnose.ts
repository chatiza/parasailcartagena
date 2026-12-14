import { env } from './env.js'
import type { BookingRow } from './store.js'
import { fetchTemplate } from './superchat.js'
import { panelIdsFor, pickTemplate } from './templates.js'
import { alertNumbers, salesAlertCount, type AlertKind } from './recipients.js'
import { buildPaidMessages, buildPendingMessages, EXPECTED_VARIABLES, sendMessages, variablesToSend, type WaKind } from './whatsapp-notify.js'

export const KINDS = Object.keys(EXPECTED_VARIABLES) as WaKind[]

/** Reserva de ejemplo para las pruebas: nunca se guarda ni se envía a clientes. */
const sample = (): BookingRow =>
  ({
    id: '00000000-0000-0000-0000-000000000000',
    created_at: new Date().toISOString(),
    status: 'paid',
    experience_id: 'parasail',
    date: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
    slot_id: 'morning',
    duration_id: 'h1',
    adults: 2,
    children: 1,
    total_cop: 390_000,
    amount_due_cop: 78_000,
    lang: 'es',
    holder_name: 'Prueba Parasail',
    holder_email: 'prueba@example.com',
    holder_phone: '+57 300 000 0000',
    lodging: 'Hotel de prueba, Cartagena',
    bold_link_id: 'LNK_PRUEBA',
    bold_payment_url: null,
    bold_payment_id: null,
    paid_at: null,
  }) as BookingRow


/** Estado de la configuración y de cada plantilla en Superchat (aprobación, variables, botones). */
export async function diagnose() {
  const panel = await panelIdsFor(KINDS)
  const templates = await Promise.all(
    KINDS.map(async (kind) => {
      const id = pickTemplate(kind, panel)
      if (!id) return { kind, configured: false as const }
      const info = await fetchTemplate(id)
      if ('error' in info) return { kind, configured: true as const, error: info.error }
      // El código envía las variables del cuerpo más una por cada botón de enlace dinámico; los recordatorios al cliente, solo las que
      // tenga la plantilla (0, 1 o 2: ver `variablesToSend`).
      const sent = variablesToSend(kind, info.variables.length)
      return {
        kind,
        configured: true as const,
        name: info.name,
        status: info.status,
        category: info.category,
        variablesInTemplate: info.variables.length,
        variablesSentByCode: sent,
        matches: info.variables.length === sent,
        buttons: info.buttons.map((b) => `${b.type}: ${b.title ?? ''}`),
      }
    }),
  )
  return {
    config: {
      apiKey: !!env.superchatApiKey(),
      channelId: !!env.superchatChannelId(),
      advisors: await salesAlertCount(),
      abandonedAfterMinutes: env.abandonedAfterMinutes(),
      expireAfterMinutes: env.expireAfterMinutes(),
    },
    templates,
  }
}

/**
 * Mensaje de PRUEBA con datos de ejemplo, solo a los números que reciben ese aviso (nunca a clientes).
 * Con `only` se prueba un número concreto (el botón «Probar» de la lista), esté o no pausado.
 */
export async function sendTest(kind: AlertKind, only?: string) {
  const to = only ? [only] : await alertNumbers(kind)
  const msgs = (kind === 'paidAdvisor' ? buildPaidMessages(sample(), to) : buildPendingMessages(sample(), to)).filter((m) => m.kind === kind)
  if (msgs.length === 0) return { error: 'no_advisor' as const }
  const results = await sendMessages(msgs)
  return { sent: msgs.map((m, i) => ({ kind: m.kind, to: `…${m.to.slice(-4)}`, ok: results[i]?.ok ?? false, status: results[i]?.status, response: results[i]?.detail, reason: results[i]?.reason })) }
}

