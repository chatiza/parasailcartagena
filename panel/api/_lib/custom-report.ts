import { createHmac, timingSafeEqual } from 'node:crypto'
import { customView, type Block, type CustomData, type Money, type Product } from '../../src/lib/customReport.js'
import { serviceFetch } from './admin/supabase.js'
import { yesterdayInColombia } from './ads-report.js'
import { renderCustomPdf } from './custom-report-pdf.js'
import { env } from './env.js'
import { ApiError } from './http.js'
import { sendTemplate, uploadFile } from './superchat.js'
import { hourInColombia, todayInColombia } from './validate.js'
import { shortDate } from './whatsapp-notify.js'

/**
 * Reportes a la medida por WhatsApp (Comunicación → WhatsApp): cada reporte es una receta (productos, bloques, valores, horario,
 * plantilla) con sus propios contactos. Aquí están el envío (PDF → Superchat → plantilla a cada contacto), la tarea programada y el
 * enlace en vivo de cada contacto.
 *
 * Flujo: base (`custom_report_data`, que lee la receta de la tabla y nunca devuelve datos personales ni orígenes) → vista (`customView`,
 * pura) → PDF (`renderCustomPdf`) → se sube a Superchat (`/files`) → plantilla con tres variables: contacto, nombre del reporte y fecha.
 */

export interface CustomReportRow {
  id: string
  name: string
  products: Product[]
  blocks: Block[]
  money: Money
  enabled: boolean
  send_hour: number
  weekdays: number[]
  template_id: string
  live_link: boolean
  last_sent_on: string | null
  last_result: unknown
  created_at: string
  updated_at: string
}
export interface CustomRecipient {
  id: string
  report_id: string
  name: string
  phone: string
  active: boolean
  link_version: number
  created_at: string
}

export const REPORT_COLS = 'id,name,products,blocks,money,enabled,send_hour,weekdays,template_id,live_link,last_sent_on,last_result,created_at,updated_at'
export const RECIPIENT_COLS = 'id,report_id,name,phone,active,link_version,created_at'

/* ------------------------------------------------------------------ Enlace en vivo ------------------------------------------------------------------ */

/**
 * El enlace de un contacto es su id + una firma (HMAC) del servidor: no se guarda en la base, así que una copia de la base no sirve
 * para abrir reportes. Deja de servir al pausar o quitar el contacto, al apagar el enlace del reporte o al «renovarlo» (sube
 * `link_version` y la firma cambia). El secreto es REPORT_LINK_SECRET; si no está, se deriva de uno que ya existe solo en el servidor.
 */
const linkSecret = (): string | null => process.env.REPORT_LINK_SECRET || env.cronSecret() || env.supabaseKey() || null
const signLink = (secret: string, id: string, version: number): string => createHmac('sha256', secret).update(`parasail-report-link|${id}|${version}`).digest('base64url')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function liveToken(r: Pick<CustomRecipient, 'id' | 'link_version'>): string | null {
  const secret = linkSecret()
  return secret ? `${r.id}.${signLink(secret, r.id, r.link_version)}` : null
}

/** La dirección de la página privada del contacto; `null` si falta el dominio (SITE_URL) o un secreto para firmar. */
export function liveUrl(r: Pick<CustomRecipient, 'id' | 'link_version'>): string | null {
  const site = env.siteUrl()
  const token = liveToken(r)
  return site && token ? `${site}/r/${token}` : null
}

/** El id de contacto que dice traer un enlace (todavía sin comprobar la firma). */
export function tokenRecipientId(token: string): string | null {
  const [id, sig, ...rest] = token.split('.')
  return id && sig && !rest.length && UUID.test(id) && /^[A-Za-z0-9_-]{43}$/.test(sig) ? id : null
}

/** ¿La firma del enlace es la de este contacto en su versión actual? Comparación en tiempo constante. */
export function tokenMatches(token: string, r: Pick<CustomRecipient, 'id' | 'link_version'>): boolean {
  const expected = liveToken(r)
  if (!expected) return false
  const a = Buffer.from(token)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/* ------------------------------------------------------------------ Datos (servidor) ------------------------------------------------------------------ */

/** Datos de un reporte con la llave de servicio (la tarea programada y el enlace en vivo no tienen usuario). */
export async function systemCustomData(reportId: string, day: string): Promise<CustomData> {
  const res = await serviceFetch('/rest/v1/rpc/custom_report_data', { method: 'POST', body: JSON.stringify({ p_report: reportId, p_day: day }) })
  if (res.status === 404) throw new ApiError(503, 'migration_pending')
  if (!res.ok) throw new ApiError(502, 'storage_error')
  return (await res.json()) as CustomData
}

/* ------------------------------------------------------------------ Envío ------------------------------------------------------------------ */

export interface CustomOutcome {
  day: string
  at: string
  sent: { to: string; name: string; ok: boolean; reason?: string; status?: number; detail?: string }[]
}

const tail = (phone: string): string => `…${phone.slice(-4)}`
/** Nombre fijo y corto: el nombre del reporte y la fecha ya van en el mensaje que acompaña al PDF. */
export const FILE_NAME = 'Reporte.pdf'

/**
 * Arma el PDF y lo envía a cada contacto con la plantilla del reporte. Nunca lanza por un contacto: cada uno dice si salió.
 * Con el enlace en vivo encendido cada contacto recibe SU PDF (el botón lleva a su página privada); sin él, todos reciben el mismo.
 */
export async function sendCustomReport(input: { report: Pick<CustomReportRow, 'name' | 'template_id' | 'live_link'>; data: CustomData; to: CustomRecipient[] }): Promise<CustomOutcome> {
  const { report, data, to } = input
  if (!report.template_id) throw new ApiError(400, 'template_required')
  const view = customView(data)
  const filename = FILE_NAME
  const at = new Date().toISOString()
  const upload = async (url: string | null) => uploadFile({ bytes: await renderCustomPdf(view, url), filename, mimeType: 'application/pdf' })
  const shared = report.live_link ? null : await upload(null)
  const sent: CustomOutcome['sent'] = []
  for (const r of to) {
    const file = shared ?? (await upload(liveUrl(r)))
    if (!file.ok) {
      sent.push({ to: tail(r.phone), name: r.name, ok: false, reason: 'file_upload_failed', ...(file.status ? { status: file.status } : {}) })
      continue
    }
    const res = await sendTemplate({ to: r.phone, templateId: report.template_id, variables: [r.name, report.name, shortDate(data.day)], fileId: file.id })
    sent.push({ to: tail(r.phone), name: r.name, ok: res.ok, ...(res.reason ? { reason: res.reason } : {}), ...(res.status ? { status: res.status } : {}), ...(!res.ok && res.detail ? { detail: res.detail.slice(0, 200) } : {}) })
  }
  return { day: data.day, at, sent }
}

/** Guarda el resultado del último envío de un reporte (lo muestra el panel). */
export async function saveCustomResult(reportId: string, outcome: CustomOutcome | { day: string; at: string; error: string }): Promise<void> {
  await serviceFetch(`/rest/v1/custom_reports?id=eq.${reportId}`, { method: 'PATCH', body: JSON.stringify({ last_result: outcome }), headers: { prefer: 'return=minimal' } }).catch(() => undefined)
}

/* ------------------------------------------------------------------ Tarea programada ------------------------------------------------------------------ */

/** 1 = lunes … 7 = domingo. */
export const isoWeekday = (iso: string): number => new Date(`${iso}T12:00:00Z`).getUTCDay() || 7

/** ¿Le toca salir ahora? Encendido, con plantilla, en un día suyo, desde su hora y sin haber salido hoy. */
export function isDue(r: Pick<CustomReportRow, 'enabled' | 'template_id' | 'weekdays' | 'send_hour' | 'last_sent_on'>, today: string, hour: number): boolean {
  return r.enabled && !!r.template_id && r.weekdays.includes(isoWeekday(today)) && hour >= r.send_hour && !(r.last_sent_on && r.last_sent_on >= today)
}

/** Toma el turno de hoy de un reporte (una sola vez por día aunque la tarea corra en paralelo). */
async function claim(reportId: string, today: string): Promise<boolean> {
  const res = await serviceFetch(`/rest/v1/custom_reports?id=eq.${reportId}&enabled=eq.true&or=(last_sent_on.is.null,last_sent_on.lt.${today})`, {
    method: 'PATCH',
    body: JSON.stringify({ last_sent_on: today }),
    headers: { prefer: 'return=representation' },
  })
  if (!res.ok) throw new ApiError(502, 'storage_error')
  return ((await res.json()) as unknown[]).length > 0
}

export interface DueResult {
  id: string
  name: string
  result: 'sent' | 'no_recipients' | 'already_sent' | 'failed'
  ok?: number
  failed?: number
}

/** Tiempo que la tarea les dedica en una corrida: lo que no alcance sale en la siguiente (no se marca hasta que le toca). */
const BUDGET_MS = 35_000

/**
 * Envía los reportes a la medida que les toca salir (cada uno UNA vez al día, con lo de AYER). Un reporte que falla no frena a los
 * demás; si la base aún no tiene las tablas (falta aplicar la migración) no hace nada. Se marca antes de enviar, para no mandar dos veces.
 * Corre antes del reporte de Anuncios en la misma tarea, así que tiene un tope de tiempo para no atrasarlo.
 */
export async function runDueCustomReports(now = Date.now()): Promise<DueResult[]> {
  const res = await serviceFetch(`/rest/v1/custom_reports?select=${REPORT_COLS}&enabled=eq.true&order=created_at.asc`)
  if (!res.ok) {
    if (res.status !== 404) console.error('[custom-report] no se pudo leer la lista de reportes', res.status)
    return []
  }
  const today = todayInColombia(now)
  const hour = hourInColombia(now)
  const day = yesterdayInColombia(now)
  const out: DueResult[] = []
  const started = performance.now()
  for (const report of ((await res.json()) as CustomReportRow[]).filter((r) => isDue(r, today, hour))) {
    if (performance.now() - started > BUDGET_MS) break
    try {
      const rr = await serviceFetch(`/rest/v1/custom_report_recipients?select=${RECIPIENT_COLS}&report_id=eq.${report.id}&active=eq.true&order=created_at.asc`)
      if (!rr.ok) throw new ApiError(502, 'storage_error')
      const to = (await rr.json()) as CustomRecipient[]
      if (!to.length) {
        out.push({ id: report.id, name: report.name, result: 'no_recipients' })
        continue
      }
      if (!(await claim(report.id, today))) {
        out.push({ id: report.id, name: report.name, result: 'already_sent' })
        continue
      }
      const outcome = await sendCustomReport({ report, data: await systemCustomData(report.id, day), to })
      await saveCustomResult(report.id, outcome)
      out.push({ id: report.id, name: report.name, result: 'sent', ok: outcome.sent.filter((x) => x.ok).length, failed: outcome.sent.filter((x) => !x.ok).length })
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'error'
      console.error('[custom-report] falló el envío de', report.id, code)
      await saveCustomResult(report.id, { day, at: new Date().toISOString(), error: code })
      out.push({ id: report.id, name: report.name, result: 'failed' })
    }
  }
  return out
}
