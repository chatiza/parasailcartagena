import { normalizePhone } from '../../src/lib/campaigns.js'
import { ApiError } from './http.js'
import { logIntegration } from './integration-log.js'
import { alertNumbers } from './recipients.js'
import { mapPgError, serviceFetch } from './admin/supabase.js'
import { sendMessages, type WaMessage } from './whatsapp-notify.js'
import { panelIdsFor, pickTemplate } from './templates.js'

/**
 * Postventa (Paso 6 del CRM): la encuesta después de la experiencia.
 *  - La tarea de cada 5 minutos (`/api/expire-bookings`) arma las encuestas del día (`claim_review_requests`: quién terminó sus experiencias,
 *    sin otra por venir, sin mensajes nuestros en 36 h…) y le envía a cada cliente la plantilla `reviewRequest` con su enlace /opina/<código>.
 *  - La página pública (`/api/review`) muestra la encuesta, guarda la calificación y, si es baja, avisa al equipo por WhatsApp (una vez).
 */

/** Lo que devuelve la base al armar las encuestas. */
export interface ReviewRequest { id: string; code: string; phone: string; name: string; plans: string; visit_date: string }

/** Referidos (Paso 8): el código del cliente para recomendar, si el programa está encendido y su calificación fue buena. */
export interface ReviewReferral { code: string; percent: number; reward_cop: number }

/** Lo que ve el cliente en /opina/<código>. */
export interface ReviewView {
  code: string; first_name: string; plans: string; visit_date: string; rating: number | null; comment: string | null
  answered: boolean; can_change: boolean; google_url: string | null; alert_below: number; referral?: ReviewReferral | null
}

/** Lo que devuelve la base al calificar. */
export interface ReviewSubmit {
  rating: number; low: boolean; alert: boolean; google_url: string | null; name: string; phone: string; plans: string; visit_date: string
  comment: string | null; advisor_whatsapp: string | null; referral?: ReviewReferral | null
}

/** El código del enlace: 8 caracteres sin 0/O ni 1/I (sirve en minúsculas). */
export const REVIEW_CODE = /^[2-9A-HJ-NP-Z]{8}$/i

/** Llama una función de la base con la llave de servicio (la encuesta no tiene usuario). Los errores de la base llegan con su código. */
export async function svcRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await serviceFetch(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  const text = await res.text()
  if (!res.ok) {
    let body: { message?: string; code?: string } | null = null
    try {
      body = JSON.parse(text) as { message?: string; code?: string }
    } catch {
      /* sin JSON */
    }
    throw mapPgError(res.status, body)
  }
  return (text ? JSON.parse(text) : null) as T
}

const firstName = (full: string): string => full.trim().split(/\s+/)[0] || 'Hola'

/** La encuesta al cliente: nombre, sus experiencias y el código del enlace (botón «Calificar»). */
export function buildReviewRequest(r: ReviewRequest): WaMessage | null {
  const to = normalizePhone(r.phone)
  if (!to) return null
  return { kind: 'reviewRequest', to, variables: [firstName(r.name), r.plans || 'tu experiencia', r.code.toLowerCase()] }
}

/**
 * Aviso de calificación baja con la plantilla de «pago pendiente» al equipo (cliente · detalle · botón para abrir su chat):
 *   Cliente: Sol Mar · +573005000006
 *   Detalle: ⭐ 2/5 en Parasail · «Salió tarde» · Escríbele hoy
 */
export function buildLowReviewAlert(s: Pick<ReviewSubmit, 'rating' | 'name' | 'phone' | 'plans' | 'comment'>, to: string[]): WaMessage[] {
  const digits = s.phone.replace(/\D/g, '')
  const comment = s.comment ? ` · «${s.comment.length > 140 ? `${s.comment.slice(0, 139)}…` : s.comment}»` : ''
  const detail = `⭐ ${s.rating}/5 en ${s.plans || 'su experiencia'}${comment} · Escríbele hoy`
  return to.map((n) => ({ kind: 'pendingAdvisor' as const, to: n, variables: [`${s.name || 'Cliente'} · ${s.phone}`, detail, digits || '0'] }))
}

/** A quién avisar de una calificación baja: a quien le vendió (si tiene WhatsApp) y a la lista de avisos de ventas. */
export async function notifyLowReview(s: ReviewSubmit): Promise<void> {
  const list = await alertNumbers('pendingAdvisor')
  const to = [...new Set([...(s.advisor_whatsapp ? [s.advisor_whatsapp] : []), ...list])]
  if (!to.length) {
    await logIntegration('whatsapp', 'error', `Postventa: calificación ${s.rating}/5 sin a quién avisar (no hay números de avisos de ventas)`, { detail: { plans: s.plans } })
    return
  }
  await sendMessages(buildLowReviewAlert(s, to))
}

/**
 * Las encuestas de hoy (tarea de cada 5 minutos). Sin plantilla configurada no se arma ninguna (así no quedan encuestas «enviadas» que
 * nunca salieron). La base decide si está encendida, la hora y a quién. Devuelve cuántas se armaron y las promesas de envío.
 */
export async function runReviewRequests(): Promise<{ claimed: number; skipped?: 'no_template'; sends: Promise<unknown>[] }> {
  const panel = await panelIdsFor(['reviewRequest'])
  if (!pickTemplate('reviewRequest', panel)) return { claimed: 0, skipped: 'no_template', sends: [] }
  let rows: ReviewRequest[]
  try {
    rows = (await svcRpc<ReviewRequest[] | null>('claim_review_requests', { p_limit: 50 })) ?? []
  } catch (e) {
    // Sin la migración (o la base no responde): no hay encuestas en esta vuelta.
    if (e instanceof ApiError && e.code === 'migration_pending') return { claimed: 0, sends: [] }
    throw e
  }
  const sends = rows.map(async (r) => {
    const m = buildReviewRequest(r)
    if (!m) return svcRpc('review_mark_sent', { p_id: r.id, p_ok: false, p_error: 'invalid_phone' })
    const [res] = await sendMessages([m])
    return svcRpc('review_mark_sent', { p_id: r.id, p_ok: !!res?.ok, p_error: res?.ok ? null : (res?.reason ?? 'error') })
  })
  return { claimed: rows.length, sends: sends.map((p) => p.catch((e: unknown) => console.error('[postventa] encuesta', e))) }
}

export const reviewByCode = (code: string, track: boolean): Promise<ReviewView | null> =>
  REVIEW_CODE.test(code) ? svcRpc<ReviewView | null>('review_by_code', { p_code: code, p_track: track }) : Promise.resolve(null)

export function submitReview(code: string, rating: unknown, comment: unknown): Promise<ReviewSubmit> {
  if (!REVIEW_CODE.test(code)) throw new ApiError(404, 'not_found')
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) throw new ApiError(400, 'invalid_rating')
  if (comment !== undefined && comment !== null && (typeof comment !== 'string' || comment.length > 1000)) throw new ApiError(400, 'invalid_comment')
  return svcRpc<ReviewSubmit>('review_submit', { p_code: code, p_rating: rating, p_comment: typeof comment === 'string' ? comment : null })
}

export const googleClick = (code: string): Promise<string | null> =>
  REVIEW_CODE.test(code) ? svcRpc<string | null>('review_google_click', { p_code: code }) : Promise.resolve(null)
