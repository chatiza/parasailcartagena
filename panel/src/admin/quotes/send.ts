import { useSyncExternalStore } from 'react'
import { QUOTE_WA_STEPS } from '../../lib/quotes'
import { api } from '../api'
import type { LastSend } from './model'

/**
 * Envío de la cotización por WhatsApp (Superchat) en 4 mensajes, uno a la vez: presentación con el enlace, PDF, pregunta de reserva y
 * abono. El panel pide cada paso al servidor (POST /api/admin/quotes/:id/send { run, step }) y muestra el progreso; el servidor espera a
 * que WhatsApp confirme cada mensaje y la base recuerda cuáles salieron, así reintentar solo manda lo que falta.
 *
 * El envío vive fuera de la pantalla (no en el estado de React): «Guardar y enviar» guarda, abre la ficha y el envío sigue aunque el asesor
 * cambie de pantalla.
 */

export type StepState = 'pending' | 'active' | 'done' | 'failed'
export interface SendRun {
  run: string
  /** Estado de los pasos 1…4 (posiciones 0…3). */
  steps: StepState[]
  status: 'running' | 'failed' | 'done'
  /** Por qué se detuvo: el código del servidor y el texto para el asesor. */
  reason?: string
  message?: string
  /** WhatsApp confirmó la entrega de todos (false: Superchat los procesó, pero WhatsApp aún no confirma alguno). */
  confirmed: boolean
}

/** Nombre de cada paso en la lista de progreso, lo que se lee mientras sale y cómo se dice si no salió. */
export const STEP_LABEL = ['Propuesta', 'PDF', 'Valor', 'Forma de pago'] as const
export const STEP_SENDING = ['Enviando propuesta…', 'Enviando PDF…', 'Enviando valor…', 'Enviando forma de pago…'] as const
export const STEP_FAILED = ['No salió la propuesta', 'No salió el PDF', 'No salió el valor', 'No salió la forma de pago'] as const

/** Por qué no salió un paso (lo que responde el servidor con ok: false). */
const FAIL: Record<string, string> = {
  window_closed: 'El cliente no ha escrito en las últimas 24 h. Pídele que te escriba y reintenta.',
  not_delivered: 'WhatsApp no lo entregó. Si el cliente no ha escrito en 24 h, pídele que te escriba y reintenta.',
  rejected: 'Superchat no lo aceptó. Revisa el número.',
  phone_no_chat: 'Ese número no tiene chat con Parasail Cartagena en WhatsApp. Si el cliente te escribe con su usuario o desde otro número, conecta su chat aquí abajo y reintenta. Si nunca te ha escrito, mándale la cotización con plantilla.',
  no_whatsapp_chat: 'No encontramos su chat en Superchat. Conecta su chat aquí abajo y reintenta.',
  rate_limited: 'Superchat está ocupado. Reintenta en un minuto.',
  upload_failed: 'No se pudo subir el PDF. Reintenta.',
  network_error: 'Sin conexión con Superchat. Reintenta.',
  send_in_progress: 'Ya se está enviando. Espera unos segundos.',
  quote_just_sent: 'Se acaba de enviar. Espera un minuto para reenviarla.',
  send_replaced: 'Hay un envío más nuevo de esta cotización.',
  send_out_of_order: 'Falta un mensaje anterior. Reintenta.',
  send_not_found: 'Ese envío ya no se puede retomar. Envíala de nuevo.',
}
export const failMessage = (reason: string | null | undefined): string => FAIL[reason ?? ''] ?? 'No se pudo enviar. Reintenta.'

/** Pausa entre un mensaje y el siguiente, para que la conversación se sienta natural (las pruebas la ponen en 0). */
export const SEND_GAP = { ms: 3_000 }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const runs = new Map<string, SendRun>()
const listeners = new Set<() => void>()
const put = (id: string, r: SendRun) => {
  runs.set(id, r)
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** El envío de esta cotización en esta pestaña (en curso, detenido o recién terminado), o null. */
export const useSendRun = (id: string): SendRun | null => useSyncExternalStore(subscribe, () => runs.get(id) ?? null)

/** Olvida el envío terminado (la ficha vuelve a mostrar el resumen «Enviada»). */
export const forgetSend = (id: string): void => {
  if (runs.get(id)?.status === 'running') return
  runs.delete(id)
  for (const l of listeners) l()
}

const newRun = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ (Math.random() * 16 >> (+c / 4))).toString(16))

/** Pasos que ya salieron en un envío guardado (los que tienen ok_at). */
export const doneSteps = (s: Pick<LastSend, 'steps'>): number[] => QUOTE_WA_STEPS.filter((n) => !!s.steps?.[String(n)]?.ok_at)

/** Un envío que se puede retomar: su id y los pasos que ya salieron. */
export interface Resume { run: string; done: number[] }
export const resumeOf = (s: Pick<LastSend, 'id' | 'steps'>): Resume => ({ run: s.id, done: doneSteps(s) })
export const resumeLive = (r: SendRun): Resume => ({ run: r.run, done: QUOTE_WA_STEPS.filter((n) => r.steps[n - 1] === 'done') })

/**
 * Empieza un envío nuevo (los 4 mensajes) o retoma uno que quedó a medias (`resume`: solo los pasos que faltan, sin repetir ninguno).
 * Si ya hay uno en curso de esta cotización en esta pestaña, no hace nada (un doble clic no manda dos veces).
 */
export function startSend(id: string, resume?: Resume): void {
  if (runs.get(id)?.status === 'running') return
  const run = resume?.run ?? newRun()
  const done = resume?.done ?? []
  const steps: StepState[] = QUOTE_WA_STEPS.map((n) => (done.includes(n) ? 'done' : 'pending'))
  const first = QUOTE_WA_STEPS.find((n) => !done.includes(n)) ?? 1
  put(id, { run, steps, status: 'running', confirmed: true })
  void drive(id, run, first, steps)
}

async function drive(id: string, run: string, first: number, initial: StepState[]): Promise<void> {
  const steps = [...initial]
  let confirmed = true
  for (let n = first; n <= 4; n++) {
    if (n > first) await sleep(SEND_GAP.ms)
    steps[n - 1] = 'active'
    put(id, { run, steps: [...steps], status: 'running', confirmed })
    let message: string | null = null
    let reason: string | undefined
    try {
      const r = await api.post<{ ok: boolean; confirmed?: boolean; reason?: string }>(`quotes/${id}/send`, { run, step: n })
      if (r.ok) confirmed &&= r.confirmed !== false
      else {
        reason = r.reason
        message = failMessage(r.reason)
      }
    } catch (e) {
      message = e instanceof Error ? e.message : failMessage(null)
    }
    if (message) {
      steps[n - 1] = 'failed'
      put(id, { run, steps: [...steps], status: 'failed', reason, message, confirmed })
      return
    }
    steps[n - 1] = 'done'
  }
  put(id, { run, steps: [...steps], status: 'done', confirmed })
}

/**
 * «Enviar solo el PDF»: para un cliente con quien ya se está conversando (p. ej. ya compró y ahora se le cotiza otra cosa). Sale solo el PDF
 * como archivo adjunto, sin la presentación, la pregunta ni el abono: el asesor le escribe a mano lo que quiera. Vive fuera de la pantalla
 * como el envío completo: «Guardar y enviar solo el PDF» guarda, abre la ficha y el envío sigue.
 */
export interface PdfRun { status: 'running' | 'done' | 'failed'; message?: string; reason?: string; confirmed: boolean }
const pdfRuns = new Map<string, PdfRun>()
const putPdf = (id: string, r: PdfRun | null) => {
  if (r) pdfRuns.set(id, r)
  else pdfRuns.delete(id)
  for (const l of listeners) l()
}
export const usePdfRun = (id: string): PdfRun | null => useSyncExternalStore(subscribe, () => pdfRuns.get(id) ?? null)
export const forgetPdfSend = (id: string): void => {
  if (pdfRuns.get(id)?.status !== 'running') putPdf(id, null)
}

export async function startPdfSend(id: string): Promise<void> {
  if (pdfRuns.get(id)?.status === 'running' || runs.get(id)?.status === 'running') return
  putPdf(id, { status: 'running', confirmed: true })
  try {
    const r = await api.post<{ ok: boolean; confirmed?: boolean; reason?: string }>(`quotes/${id}/send-pdf`, {})
    putPdf(id, r.ok ? { status: 'done', confirmed: r.confirmed !== false } : { status: 'failed', reason: r.reason, message: failMessage(r.reason), confirmed: true })
  } catch (e) {
    putPdf(id, { status: 'failed', message: e instanceof Error ? e.message : failMessage(null), confirmed: true })
  }
}

/** Solo para las pruebas: olvida todos los envíos de la pestaña. */
export const resetSendsForTests = (): void => {
  runs.clear()
  pdfRuns.clear()
  for (const l of listeners) l()
}
