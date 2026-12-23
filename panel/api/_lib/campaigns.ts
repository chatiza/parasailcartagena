import { createHmac, timingSafeEqual } from 'node:crypto'
import { isOptOutText, normalizePhone, paceAllowance, type PaceState } from '../../src/lib/campaigns.js'
import { env } from './env.js'
import { watchReceipt } from './receipts.js'
import { radarTouch } from './chatRadar.js'
import { handleBookingButton } from './bookingButtons.js'
import { handleDayBeforeReply } from './onsiteSales.js'
import { handleTransferTap } from './quotePayChoice.js'
import { handleConfirmReservationTap } from './reservationPdf.js'
import { ApiError } from './http.js'
import { logIntegration } from './integration-log.js'
import { serviceFetch } from './admin/supabase.js'
import { messageAnalytics, routeConversation, sendTemplate, type SendResult } from './superchat.js'

/**
 * Comunicación → Campañas: el MOTOR (servidor, llave de servicio). Superchat no tiene envío masivo por API, así que cada campaña es una
 * cola en la base (`campaign_recipients`) y aquí se vacía de a poco:
 *  - `runCampaignTick` (tarea cada minuto): respeta el interruptor general, el horario y los días de envío, el tope diario y el mensual,
 *    reparte ese cupo entre las campañas según el RITMO de cada una (lo más rápido posible, repartida en un tiempo, por tandas o
 *    programada: `paceAllowance`), toma cada lote con `campaign_claim_for` (bloquea las filas: dos tareas a la vez nunca envían lo
 *    mismo) y envía UNO A UNO, repartidos en el
 *    minuto. Antes de cada mensaje revisa que la campaña siga «enviando» (pausar o cancelar vale al instante).
 *  - `syncCampaignStatuses` (cada 10 min y con el botón «Actualizar»): pregunta a Superchat qué pasó con lo enviado (entregado, leído,
 *    fallido, respondió, clic), de a 100 mensajes por consulta.
 *  - `handleCampaignWebhook`: el motivo de cada fallo (`message_failed`) y las bajas («BAJA», «no me escriban»… en `message_inbound`).
 *
 * Reglas de seguridad del envío:
 *  - Un envío que se corta sin respuesta («network_error») queda «unknown» y NO se reintenta solo: pudo haber salido.
 *  - Reintentos (máx. 4) solo para lo que es pasajero (429, 5xx), con espera creciente.
 *  - Lo que indica un problema de la cuenta (llave rechazada, pago, bloqueo, spam) PAUSA todas las campañas; un problema de la plantilla
 *    pausa esa campaña. Todo queda en Auditoría → Errores de integración.
 */

const MAX_ATTEMPTS = 4
/** Hasta cuándo puede enviar una corrida (la función dura máx. 60 s). */
const RUN_BUDGET_MS = 45_000
/** Errores de Meta/Superchat que paran TODO (la cuenta tiene un problema: seguir enviando lo empeora). */
export const PAUSE_ALL_ERRORS = new Set(['payment_issue', 'account_locked', 'spam_rate_limit_hit', 'newly_created_account_cant_send_template'])
/** Errores de la plantilla o sus variables: pausan esa campaña (todos los demás mensajes fallarían igual). */
export const PAUSE_CAMPAIGN_ERRORS = new Set(['template_not_exists', 'translation_not_found_for_language', 'parameters_not_matched', 'required_parameters_missing'])

/* ---------------- Acceso a la base con la llave de servicio ---------------- */

async function svc<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await serviceFetch(`/rest/v1/${path}`, init)
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error('[campaigns] base', res.status, path.split('?')[0], body.slice(0, 200))
    throw new ApiError(res.status === 404 ? 503 : 502, /PGRST20[25]|42P01/.test(body) ? 'migration_pending' : 'storage_error')
  }
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}
const rpc = <T>(fn: string, args: Record<string, unknown> = {}) => svc<T>(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
const patch = (path: string, body: Record<string, unknown>) => svc<null>(path, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify(body) })

export interface CampaignSettings {
  enabled: boolean
  daily_cap: number
  monthly_cap: number
  per_minute: number
  from_hour: number
  to_hour: number
  weekdays: number[]
  min_days_between: number
  /** Buzón de Superchat al que pasan las conversaciones de las campañas (`ib_…`); vacío = no se mueven. */
  inbox_id?: string
  inbox_name?: string
  /** Etiqueta de Superchat (`la_…`) que se agrega a esas conversaciones; vacío = sin etiqueta. */
  label_id?: string
}
export interface Usage {
  today: number
  month: number
  month_delivered: number
  day: string
}

export const readSettings = async (): Promise<CampaignSettings | null> => (await svc<CampaignSettings[]>('campaign_settings?select=*&limit=1'))[0] ?? null

/** Hora y día (1 = lunes … 7 = domingo) en Colombia (UTC−5, sin horario de verano). */
export function colombiaClock(now: Date): { hour: number; weekday: number } {
  const co = new Date(now.getTime() - 5 * 3_600_000)
  return { hour: co.getUTCHours(), weekday: ((co.getUTCDay() + 6) % 7) + 1 }
}

/** ¿Se puede enviar ahora? `null` = sí; si no, el motivo. */
export function sendWindowBlock(s: CampaignSettings, now: Date): string | null {
  if (!s.enabled) return 'disabled'
  const { hour, weekday } = colombiaClock(now)
  if (!s.weekdays.includes(weekday)) return 'day_off'
  if (hour < s.from_hour || hour >= s.to_hour) return 'outside_hours'
  return null
}

/** Cuántos mensajes puede enviar esta corrida: el ritmo por minuto, sin pasar los topes del día y del mes. */
export const runBudget = (s: CampaignSettings, u: Pick<Usage, 'today' | 'month'>): number =>
  Math.max(0, Math.min(s.per_minute, s.daily_cap - u.today, s.monthly_cap - u.month))

/* ---------------- Qué hacer con el resultado de un envío ---------------- */

export type SendOutcome =
  | { kind: 'sent' }
  | { kind: 'retry'; error: string; stopRun?: boolean }
  | { kind: 'fail'; error: string; pauseCampaign?: boolean }
  | { kind: 'unknown'; error: string }
  | { kind: 'pause_all'; error: string }
  | { kind: 'release'; error: string }

export function classifySend(r: SendResult): SendOutcome {
  if (r.ok) return { kind: 'sent' }
  const reason = r.reason ?? 'error'
  if (reason === 'superchat_not_configured' || reason === 'template_not_configured') return { kind: 'release', error: reason }
  if (reason === 'network_error') return { kind: 'unknown', error: 'network_error' }
  const http = /^http_(\d{3})$/.exec(reason)
  if (http) {
    const code = Number(http[1])
    if (code === 429) return { kind: 'retry', error: 'message_rate_limit', stopRun: true }
    if (code >= 500) return { kind: 'retry', error: 'server_error' }
    if (code === 401 || code === 403) return { kind: 'pause_all', error: `superchat_${code}` }
    if (/template/i.test(r.detail ?? '')) return { kind: 'fail', error: 'template_not_exists', pauseCampaign: true }
    return { kind: 'fail', error: 'rejected' }
  }
  // 200 con el mensaje ya fallido («sending_failed»): el motivo llega después por el aviso `message_failed`.
  return { kind: 'fail', error: /fail/i.test(reason) ? 'sending_failed' : reason.slice(0, 80) }
}

/* ---------------- La tarea de cada minuto ---------------- */

interface Claimed {
  id: string
  campaign_id: string
  phone: string
  variables: string[]
  attempts: number
  contact_id: string | null
  template_id: string
}

export interface TickSummary {
  skipped?: string
  claimed: number
  sent: number
  failed: number
  retried: number
  unknown: number
  released: number
  finished: number
  /** Conversaciones movidas al buzón de campañas. */
  routed: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function pauseCampaigns(ids: string[] | 'all', reason: string): Promise<void> {
  const filter = ids === 'all' ? 'status=eq.sending' : `id=in.(${ids.join(',')})&status=eq.sending`
  await patch(`campaigns?${filter}`, { status: 'paused', paused_reason: reason.slice(0, 300) })
}

async function release(ids: string[]): Promise<void> {
  if (!ids.length) return
  await patch(`campaign_recipients?id=in.(${ids.join(',')})&status=eq.sending`, { status: 'pending', claimed_at: null })
}

/**
 * Reparte el cupo de esta corrida entre las campañas «enviando», la más antigua primero, según el ritmo de cada una (`paceAllowance`),
 * y toma sus lotes. En las campañas por tandas lleva la cuenta de la tanda en curso (`batch_left`, `next_batch_at`).
 */
export async function claimByPace(budget: number, perMinute: number, now: Date): Promise<Claimed[]> {
  const campaigns = await svc<(PaceState & { id: string })[]>(
    'campaigns?status=eq.sending&select=id,pace_mode,pace_minutes,batch_size,batch_every,start_at,batch_left,next_batch_at,total&order=started_at.asc&limit=50',
  )
  const out: Claimed[] = []
  let left = budget
  for (const c of campaigns) {
    if (left <= 0) break
    const allow = paceAllowance(c, now.getTime(), perMinute)
    const want = Math.min(allow.n, left)
    if (want <= 0) continue
    const got = await rpc<Claimed[]>('campaign_claim_for', { p_campaign: c.id, p_limit: want })
    out.push(...got)
    left -= got.length
    // Por tandas: se descuenta lo tomado. Una tanda nueva empieza solo si de verdad salió algo (sin pendientes no se gasta la espera).
    if (c.pace_mode === 'batches' && got.length) {
      const base = allow.newBatch ? allow.newBatch.left : c.batch_left
      await patch(`campaigns?id=eq.${c.id}`, { batch_left: Math.max(0, base - got.length), ...(allow.newBatch ? { next_batch_at: allow.newBatch.nextAt } : {}) })
    }
  }
  return out
}

/**
 * Una corrida del envío. `opts.sleep` permite a las pruebas no esperar; `opts.now` fija la hora.
 * Nunca envía si el interruptor general está apagado o se está fuera del horario/días configurados.
 */
export async function runCampaignTick(opts: { now?: Date; sleep?: (ms: number) => Promise<void>; budgetMs?: number } = {}): Promise<TickSummary> {
  const now = opts.now ?? new Date()
  const wait = opts.sleep ?? sleep
  const started = Date.now()
  const budgetMs = opts.budgetMs ?? RUN_BUDGET_MS
  const summary: TickSummary = { claimed: 0, sent: 0, failed: 0, retried: 0, unknown: 0, released: 0, finished: 0, routed: 0 }
  let routeFailed = false

  const settings = await readSettings()
  if (!settings) return { ...summary, skipped: 'migration_pending' }
  const block = sendWindowBlock(settings, now)
  if (block) return { ...summary, skipped: block }
  if (!env.superchatApiKey() || !env.superchatChannelId()) return { ...summary, skipped: 'superchat_not_configured' }

  const usage = await rpc<Usage>('campaign_usage')
  const budget = runBudget(settings, usage)
  if (budget <= 0) {
    summary.finished = await rpc<number>('campaign_finish_done')
    return { ...summary, skipped: usage.today >= settings.daily_cap ? 'daily_cap' : 'monthly_cap' }
  }

  const batch = await claimByPace(budget, settings.per_minute, now)
  summary.claimed = batch.length
  // Repartidos en el minuto: nunca en ráfaga (WhatsApp y Superchat lo agradecen), y siempre dentro del tiempo de la función.
  const spacing = batch.length ? Math.min(60_000 / settings.per_minute, budgetMs / batch.length) : 0

  const campaignStatus = new Map<string, string>()
  let checkedAt = 0
  const refreshStatus = async () => {
    const ids = [...new Set(batch.map((b) => b.campaign_id))]
    const rows = await svc<{ id: string; status: string }[]>(`campaigns?id=in.(${ids.join(',')})&select=id,status`)
    for (const r of rows) campaignStatus.set(r.id, r.status)
    checkedAt = Date.now()
  }
  const strikes = new Map<string, number>()

  for (let i = 0; i < batch.length; i++) {
    const m = batch[i]!
    const rest = () => batch.slice(i).map((b) => b.id)
    if (Date.now() - started > budgetMs) {
      await release(rest())
      summary.released += batch.length - i
      break
    }
    if (Date.now() - checkedAt > 10_000) await refreshStatus()
    if (campaignStatus.get(m.campaign_id) !== 'sending') {
      await release([m.id])
      summary.released++
      continue
    }

    const t0 = Date.now()
    const r = await sendTemplate({ to: m.phone, templateId: m.template_id, variables: m.variables })
    const out = classifySend(r)
    const at = new Date().toISOString()
    const ids = { message_id: r.messageId ?? null, conversation_id: r.conversationId ?? null }

    if (out.kind === 'sent') {
      summary.sent++
      strikes.delete(m.campaign_id)
      await patch(`campaign_recipients?id=eq.${m.id}`, { status: 'sent', sent_at: at, attempts: m.attempts + 1, claimed_at: null, error_type: null, error_detail: null, ...ids })
      if (m.contact_id) await patch(`campaign_contacts?id=eq.${m.contact_id}`, { last_campaign_at: at }).catch(() => undefined)
      // Su conversación pasa al buzón de campañas («Parasail Cartagena Campañas») con su etiqueta: las respuestas quedan juntas. Si falla, el mensaje igual salió.
      if ((settings.inbox_id || settings.label_id) && r.conversationId) {
        const moved = await routeConversation({ conversationId: r.conversationId, inboxId: settings.inbox_id || undefined, addLabelIds: settings.label_id ? [settings.label_id] : [] })
        if (moved.ok) summary.routed++
        else if (!routeFailed) {
          routeFailed = true
          await logIntegration('campaigns', 'warning', `Campañas: no se pudo pasar una conversación al buzón ${settings.inbox_name || settings.inbox_id} (${moved.reason})`, { detail: { conversation: r.conversationId, status: moved.status, response: moved.detail } })
        }
      }
    } else if (out.kind === 'unknown') {
      summary.unknown++
      await patch(`campaign_recipients?id=eq.${m.id}`, {
        status: 'unknown', attempts: m.attempts + 1, claimed_at: null, error_type: out.error,
        error_detail: 'Superchat no respondió a tiempo: el mensaje pudo haber salido. Revísalo antes de reintentar.', ...ids,
      })
    } else if (out.kind === 'retry') {
      const attempts = m.attempts + 1
      if (attempts >= MAX_ATTEMPTS) {
        summary.failed++
        await patch(`campaign_recipients?id=eq.${m.id}`, { status: 'failed', failed_at: at, attempts, claimed_at: null, error_type: 'retries_exhausted', error_detail: (r.detail ?? out.error).slice(0, 300) })
      } else {
        summary.retried++
        const next = new Date(Date.now() + 2 ** attempts * 60_000).toISOString()
        await patch(`campaign_recipients?id=eq.${m.id}`, { status: 'pending', attempts, next_attempt_at: next, claimed_at: null, error_type: out.error, error_detail: (r.detail ?? '').slice(0, 300) || null })
      }
      if (out.stopRun) {
        const left = rest().slice(1)
        await release(left)
        summary.released += left.length
        break
      }
    } else if (out.kind === 'release') {
      const left = rest()
      await release(left)
      summary.released += left.length
      await logIntegration('campaigns', 'error', `Campañas: no se pudo enviar (${out.error}). Revisa la plantilla y la llave de Superchat.`, { detail: { campaign: m.campaign_id } })
      break
    } else if (out.kind === 'pause_all') {
      await patch(`campaign_recipients?id=eq.${m.id}`, { status: 'failed', failed_at: at, attempts: m.attempts + 1, claimed_at: null, error_type: out.error, error_detail: (r.detail ?? '').slice(0, 300) || null })
      summary.failed++
      const left = rest().slice(1)
      await release(left)
      summary.released += left.length
      await pauseCampaigns('all', 'Superchat rechazó la llave de la API: se pausaron todas las campañas. Revisa SUPERCHAT_API_KEY y reanuda.')
      await logIntegration('campaigns', 'error', `Campañas pausadas: Superchat respondió ${out.error}`, { detail: { status: r.status, response: r.detail } })
      break
    } else {
      summary.failed++
      await patch(`campaign_recipients?id=eq.${m.id}`, { status: 'failed', failed_at: at, attempts: m.attempts + 1, claimed_at: null, error_type: out.error, error_detail: (r.detail ?? '').slice(0, 300) || null, ...ids })
      const n = (strikes.get(m.campaign_id) ?? 0) + 1
      strikes.set(m.campaign_id, n)
      if (out.pauseCampaign || n >= 5) {
        await pauseCampaigns([m.campaign_id], out.pauseCampaign ? 'Superchat dice que la plantilla no existe o no está aprobada. Revísala y reanuda.' : '5 mensajes seguidos fallaron: revisa la plantilla y las variables antes de reanudar.')
        campaignStatus.set(m.campaign_id, 'paused')
        await logIntegration('campaigns', 'error', `Campaña pausada por fallos seguidos (${out.error})`, { detail: { campaign: m.campaign_id, status: r.status, response: r.detail } })
      }
    }

    if (i < batch.length - 1) await wait(Math.max(0, spacing - (Date.now() - t0)))
  }

  summary.finished = await rpc<number>('campaign_finish_done')
  return summary
}

/* ---------------- Estados (entregado, leído…) ---------------- */

/**
 * Pregunta a Superchat por los mensajes enviados en los últimos 7 días, empezando por los que hace más no se revisan (o solo los de una
 * campaña). Hasta `max` mensajes por corrida (de a 100 por consulta).
 */
export async function syncCampaignStatuses(opts: { campaignId?: string; max?: number } = {}): Promise<{ checked: number; updated: number; error?: string }> {
  if (!env.superchatApiKey()) return { checked: 0, updated: 0, error: 'superchat_not_configured' }
  const max = Math.min(opts.max ?? 500, 1000)
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const scope = opts.campaignId ? `&campaign_id=eq.${opts.campaignId}` : ''
  const rows = await svc<{ id: string; message_id: string }[]>(
    `campaign_recipients?select=id,message_id&message_id=not.is.null&status=in.(sent,delivered,read)&sent_at=gte.${since}${scope}&order=checked_at.asc.nullsfirst&limit=${max}`,
  )
  let checked = 0
  let updated = 0
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100)
    const res = await messageAnalytics(chunk.map((r) => r.message_id))
    if ('error' in res) return { checked, updated, error: res.error }
    const byMsg = new Map(res.map((a) => [a.message_id, a]))
    const payload = chunk.map((r) => {
      const a = byMsg.get(r.message_id)
      return { id: r.id, delivered_at: a?.delivered ?? null, read_at: a?.read ?? null, failed_at: a?.failed ?? null, replied_at: a?.replied ?? null, clicked_at: a?.clicked ?? null }
    })
    updated += await rpc<number>('campaign_apply_statuses', { p_rows: payload })
    checked += chunk.length
  }
  if (opts.campaignId) await patch(`campaigns?id=eq.${opts.campaignId}`, { last_synced_at: new Date().toISOString() }).catch(() => undefined)
  return { checked, updated }
}

/* ---------------- Avisos de Superchat (webhook) ---------------- */

interface HookConfig {
  subscription_id: string
  token: string
  secret: string | null
}
export const readHook = async (): Promise<HookConfig | null> => (await svc<HookConfig[]>('campaign_webhook?select=subscription_id,token,secret&limit=1'))[0] ?? null

const sameText = (a: string, b: string): boolean => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Firma de Superchat: `x-superchat-signature: v0=<hex>[,<hex>…]` = HMAC-SHA256 del cuerpo crudo con el secreto de la suscripción. */
export function validSignature(raw: string, header: string | null, secret: string): boolean {
  if (!header) return false
  const want = createHmac('sha256', secret).update(raw).digest('hex')
  return header
    .replace(/^v0=/, '')
    .split(',')
    .map((s) => s.trim().replace(/^v0=/, ''))
    .some((sig) => /^[0-9a-f]{64}$/i.test(sig) && sameText(sig.toLowerCase(), want))
}

/** Comprueba la clave de la URL y, si Superchat dio un secreto, la firma. Lanza 401/503. */
export async function authorizeHook(request: Request, raw: string): Promise<void> {
  const cfg = await readHook()
  if (!cfg) throw new ApiError(503, 'webhook_not_configured')
  const got = new URL(request.url).searchParams.get('hook') ?? ''
  if (!sameText(got, cfg.token)) throw new ApiError(401, 'unauthorized')
  if (cfg.secret && !validSignature(raw, request.headers.get('x-superchat-signature'), cfg.secret)) throw new ApiError(401, 'bad_signature')
}

type HookBody = {
  event?: string
  errors?: { title?: string; type?: string }[]
  message?: {
    id?: string; conversation_id?: string; conversation?: { id?: string }; created_at?: string
    content?: { type?: string; body?: string; file_id?: string }; from?: { identifier?: string; channel_id?: string }; to?: { identifier?: string; channel_id?: string }
  }
}

/** Procesa un aviso ya autorizado. Siempre responde algo (Superchat reintenta lo que no sea 2xx). */
export async function handleCampaignWebhook(body: HookBody): Promise<{ action: string }> {
  const event = body.event ?? ''
  if (event === 'message_failed') {
    const msgId = body.message?.id
    if (!msgId || !/^[A-Za-z0-9_-]{1,80}$/.test(msgId)) return { action: 'ignored' }
    const rows = await svc<{ id: string; campaign_id: string; status: string }[]>(`campaign_recipients?message_id=eq.${msgId}&select=id,campaign_id,status&limit=1`)
    const row = rows[0]
    if (!row) return { action: 'ignored' }
    const err = body.errors?.[0]
    const type = (err?.type ?? 'sending_failed').replace(/[^a-z0-9_]/gi, '').slice(0, 80) || 'sending_failed'
    await patch(`campaign_recipients?id=eq.${row.id}`, { status: 'failed', failed_at: new Date().toISOString(), error_type: type, error_detail: (err?.title ?? '').slice(0, 300) || null })
    if (PAUSE_ALL_ERRORS.has(type)) {
      await pauseCampaigns('all', `WhatsApp avisó un problema de la cuenta (${type}): se pausaron todas las campañas.`)
      await logIntegration('campaigns', 'error', `Campañas pausadas: WhatsApp respondió ${type}`, { detail: { message: msgId, title: err?.title } })
      return { action: 'paused_all' }
    }
    if (PAUSE_CAMPAIGN_ERRORS.has(type)) {
      await pauseCampaigns([row.campaign_id], `La plantilla falló (${type}). Revísala en Superchat y reanuda.`)
      await logIntegration('campaigns', 'error', `Campaña pausada: la plantilla falló (${type})`, { detail: { campaign: row.campaign_id, title: err?.title } })
      return { action: 'paused_campaign' }
    }
    return { action: 'failed' }
  }
  if (event === 'message_outbound') {
    // Solo para el radar de chats de Cometa (el equipo respondió: ya no está «sin responder»).
    const channel = body.message?.from?.channel_id
    const mine = env.superchatChannelId()
    if (!(channel && mine && channel !== mine)) await radarTouch(event, body.message)
    return { action: 'ignored' }
  }
  if (event === 'message_inbound') {
    const channel = body.message?.to?.channel_id
    const mine = env.superchatChannelId()
    if (channel && mine && channel !== mine) return { action: 'ignored' }
    // Radar de chats de Cometa: el cliente escribió (queda «sin responder» hasta que el equipo conteste).
    await radarTouch(event, body.message)
    // Mandó una imagen o un PDF: la IA mira si es el comprobante de un pago y avisa (panel, WhatsApp y correo). En segundo plano.
    watchReceipt(body.message)
    // Respuesta al recordatorio del día anterior («Sí, ahí estaré» / «Necesito cambiar la fecha»): queda en la reserva.
    if (await handleDayBeforeReply(body.message)) return { action: 'day_before_reply' }
    // Botón «Transferencia» de la plantilla de forma de pago de una cotización: los datos de la cuenta y el aviso al asesor.
    if (await handleTransferTap(body.message, { background: true })) return { action: 'transfer_requested' }
    // Botón «Confirmar reserva» del mensaje de pago recibido: el PDF actualizado de su reserva (ventas de cotización).
    if (await handleConfirmReservationTap(body.message)) return { action: 'reservation_pdf' }
    // «Confirmo mi asistencia», «Confirmar reserva» sin PDF (venta de la web) y «Hablar con un asesor»: el cliente siempre recibe respuesta.
    if (await handleBookingButton(body.message)) return { action: 'booking_button' }
    if (!isOptOutText(body.message?.content?.body)) return { action: 'ignored' }
    const phone = normalizePhone(body.message?.from?.identifier)
    if (!phone) return { action: 'ignored' }
    await svc('campaign_optouts?on_conflict=phone', {
      method: 'POST',
      headers: { prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ phone, source: 'reply', note: `Respondió: «${(body.message?.content?.body ?? '').slice(0, 60)}»` }),
    })
    await patch(`campaign_contacts?phone=eq.${encodeURIComponent(phone)}`, { consent: 'no', consent_source: 'Pidió la baja por WhatsApp', consent_at: new Date().toISOString() })
    return { action: 'opted_out' }
  }
  return { action: 'ignored' }
}
