import { ApiError, json } from '../http.js'
import { env } from '../env.js'
import { sendTest } from '../whatsapp-diagnose.js'
import { panelSalesTemplateIds, pickTemplate } from '../templates.js'
import type { AlertKind } from '../recipients.js'
import { isUuid } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRest } from './supabase.js'
import { sendNow } from './ads-report.js'
import { yesterdayInColombia } from '../ads-report.js'

/**
 * «Avisos WhatsApp» (solo administrador): quién recibe por WhatsApp cada aviso, cada módulo con su propia lista, ajustes y pantalla:
 *  - VENTAS (menú «Comunicación → WhatsApp»): venta pagada / pago pendiente. Cada número elige cuál de los dos recibe.
 *  - REPORTE DIARIO de anuncios.
 * Las lecturas y escrituras usan el JWT del administrador: la política RLS de cada tabla es la barrera real. Quien envía los avisos
 * (`alertNumbers`) lee estas mismas listas con la llave de servicio.
 */

type Flag = 'notify_paid' | 'notify_pending'

export interface RecipientsModule {
  /** Prefijo de la ruta de la API (`/api/admin/<route>`). */
  route: 'sales-recipients' | 'report-recipients'
  table: string
  settings: string
  /** Avisos entre los que cada número elige (columnas booleanas). Vacío = el módulo tiene un solo aviso. */
  flags: readonly Flag[]
  /** Números que hoy reciben el aviso por la variable de Vercel (antes de pasar la lista al panel). */
  legacy: () => string[]
  /** Nombre con el que se importa un número de la variable (el administrador lo cambia después). */
  legacyName: string
  /** Qué falta configurar en Superchat para que el aviso pueda salir. */
  ready: (token: string) => Promise<Record<string, boolean>>
  /** Aviso que se manda en la prueba. */
  testKind: AlertKind
  /** Prueba propia del módulo (en vez de la plantilla de `testKind`): el reporte diario manda el PDF real. */
  test?: (session: Session, phone: string) => Promise<Response>
}

const superchatReady = () => !!env.superchatApiKey() && !!env.superchatChannelId()

export const SALES: RecipientsModule = {
  route: 'sales-recipients',
  table: 'whatsapp_recipients',
  settings: 'whatsapp_report_settings',
  flags: ['notify_paid', 'notify_pending'],
  legacy: () => env.advisorWhatsapp(),
  legacyName: 'Asesor',
  ready: async (token) => {
    // El ID puede venir del panel (Comunicación → WhatsApp → Plantillas); se lee con el JWT del administrador. Sin la tabla, los de Vercel.
    const row = await userRest<Record<string, unknown>[]>(token, 'whatsapp_template_settings?select=*&limit=1').then((r) => r.data[0], () => undefined)
    const panel = panelSalesTemplateIds(row)
    return { superchat: superchatReady(), paidTemplate: !!pickTemplate('paidAdvisor', panel), pendingTemplate: !!pickTemplate('pendingAdvisor', panel) }
  },
  testKind: 'paidAdvisor',
}

/** Reporte diario de Anuncios (Comunicación → WhatsApp → «Reporte diario»): lista nueva, sin variable de Vercel de antes. La prueba manda el PDF de ayer. */
export const REPORT: RecipientsModule = {
  route: 'report-recipients',
  table: 'ads_report_recipients',
  settings: 'ads_report_settings',
  flags: [],
  legacy: () => [],
  legacyName: 'Administrador',
  ready: async () => ({ superchat: superchatReady() }),
  testKind: 'paidAdvisor',
  test: (session, phone) => sendNow(session, yesterdayInColombia(), [phone]),
}

/** Módulo al que pertenece la primera parte de la ruta (`null` si no es de este archivo). */
export const moduleOf = (route: string | undefined): RecipientsModule | null =>
  route === SALES.route ? SALES : route === REPORT.route ? REPORT : null

const bad = (code: string) => new ApiError(400, code)
const columns = (m: RecipientsModule) => ['id', 'name', 'phone', ...m.flags, 'active', 'created_at'].join(',')

export interface RecipientRow {
  id: string
  name: string
  phone: string
  notify_paid?: boolean
  notify_pending?: boolean
  active: boolean
  created_at: string
}

/**
 * Normaliza lo que escribe el administrador a formato internacional (+573001234567). Un celular colombiano de 10 dígitos que
 * empieza en 3 recibe el 57; con «+» o «00» delante se respeta el indicativo escrito (otro país). `null` si no parece un número.
 */
export function recipientPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let digits = raw.replace(/\D/g, '')
  if (/^\s*00/.test(raw)) digits = digits.replace(/^00/, '')
  if (digits.length === 10 && digits.startsWith('3')) digits = `57${digits}`
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null
}

type Patch = { name?: string; phone?: string; active?: boolean } & Partial<Record<Flag, boolean>>

/** Valida el cuerpo. En un alta (`full`) nombre y número son obligatorios y los avisos y `active` quedan en «sí». */
function parse(m: RecipientsModule, body: Record<string, unknown>, full: boolean): Patch {
  const out: Patch = {}
  if (full || body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
    if (name.length < 2 || name.length > 80) throw bad('recipient_name_required')
    out.name = name
  }
  if (full || body.phone !== undefined) {
    const phone = recipientPhone(body.phone)
    if (!phone) throw bad('invalid_phone')
    out.phone = phone
  }
  for (const k of [...m.flags, 'active'] as const) {
    if (body[k] === undefined) {
      if (full) out[k] = true
      continue
    }
    if (typeof body[k] !== 'boolean') throw bad('invalid_data')
    out[k] = body[k]
  }
  // Un número sin ningún aviso no serviría para nada: para dejar de escribirle se pausa o se quita.
  if (m.flags.length > 0 && m.flags.every((k) => out[k] === false)) throw bad('recipient_alert_required')
  return out
}

const last4 = (p: string) => p.slice(-4)

/**
 * Antes del primer cambio, la lista vive en la variable de Vercel (ADVISOR_WHATSAPP / VISITS_ALERT_WHATSAPP). Para que agregar o
 * quitar un número aquí nunca deje sin aviso a quienes ya lo reciben, primero se pasan esos números al panel y se marca la lista como
 * «administrada aquí». Primero se copian los números y al final se marca: si algo falla a medias, los avisos siguen saliendo como antes.
 */
async function takeOver(m: RecipientsModule, session: Session): Promise<void> {
  const t = session.token
  const { data: settings } = await userRest<{ managed: boolean }[]>(t, `${m.settings}?select=managed&limit=1`)
  if (settings[0]?.managed) return
  const legacy = m.legacy()
  if (legacy.length) {
    await userRest(t, `${m.table}?on_conflict=phone`, {
      method: 'POST',
      body: JSON.stringify(legacy.map((phone) => ({ name: `${m.legacyName} …${last4(phone)}`, phone, created_by: session.me.id }))),
      headers: { prefer: 'resolution=ignore-duplicates,return=minimal' },
    })
  }
  const done = await userRest<unknown[]>(t, `${m.settings}?singleton=eq.true`, {
    method: 'PATCH',
    body: JSON.stringify({ managed: true, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  if (!done.data.length) throw new ApiError(502, 'storage_error')
}

/** Lista del panel + el estado de la configuración de envío (para avisar si los mensajes no podrían salir). */
export async function listRecipients(m: RecipientsModule, session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const t = session.token
  const [rows, settings] = await Promise.all([
    userRest<RecipientRow[]>(t, `${m.table}?select=${columns(m)}&order=created_at.asc`),
    userRest<{ managed: boolean }[]>(t, `${m.settings}?select=managed&limit=1`),
  ])
  const managed = settings.data[0]?.managed === true
  return json({
    managed,
    rows: rows.data,
    // Mientras no se haya tocado el panel, los avisos van a estos números (variable de Vercel).
    legacy: managed ? [] : m.legacy().map((phone) => ({ phone })),
    ready: await m.ready(session.token),
  })
}

/** Pasa al panel los números de la variable de Vercel sin cambiar nada más (para poder pausarlos, editarlos o quitarlos). Si ya estaba, no hace nada. */
export async function importRecipients(m: RecipientsModule, session: Session): Promise<Response> {
  requireRole(session, 'admin')
  await takeOver(m, session)
  return json({ ok: true })
}

export async function createRecipient(m: RecipientsModule, session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const row = parse(m, body, true)
  await takeOver(m, session)
  try {
    const { data } = await userRest<{ id: string }[]>(session.token, m.table, {
      method: 'POST',
      body: JSON.stringify({ ...row, created_by: session.me.id }),
      headers: { prefer: 'return=representation' },
    })
    return json({ ok: true, id: data[0]?.id ?? null })
  } catch (e) {
    if (e instanceof ApiError && e.code === 'duplicate') throw new ApiError(409, 'recipient_exists')
    throw e
  }
}

export async function updateRecipient(m: RecipientsModule, session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad('invalid_data')
  const patch = parse(m, body, false)
  if (Object.keys(patch).length === 0) throw bad('invalid_data')
  await takeOver(m, session)
  try {
    const { data } = await userRest<unknown[]>(session.token, `${m.table}?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(patch), headers: { prefer: 'return=representation' } })
    if (!data.length) throw new ApiError(404, 'not_found')
  } catch (e) {
    if (e instanceof ApiError && e.code === 'duplicate') throw new ApiError(409, 'recipient_exists')
    throw e
  }
  return json({ ok: true })
}

export async function deleteRecipient(m: RecipientsModule, session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad('invalid_data')
  await takeOver(m, session)
  const { data } = await userRest<unknown[]>(session.token, `${m.table}?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=representation' } })
  if (!data.length) throw new ApiError(404, 'not_found')
  return json({ ok: true })
}

/** Mensaje de PRUEBA (con datos de ejemplo) a un solo número de la lista, esté pausado o no. Nunca llega a clientes. */
export async function testRecipient(m: RecipientsModule, session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw bad('invalid_data')
  const { data } = await userRest<{ phone: string }[]>(session.token, `${m.table}?id=eq.${id}&select=phone`)
  const phone = data[0]?.phone
  if (!phone) throw new ApiError(404, 'not_found')
  if (m.test) return m.test(session, phone)
  const r = await sendTest(m.testKind, phone)
  if ('error' in r) throw bad('no_advisor')
  return json(r)
}
