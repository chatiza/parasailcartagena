import { env } from './env.js'

/**
 * Registra un problema (o aviso) de integración en `integration_log` para poder investigarlo desde el dashboard.
 * Mejor esfuerzo: nunca lanza ni retrasa el flujo que lo llama (si la tabla aún no existe, solo queda el console.error).
 */
export async function logIntegration(source: string, level: 'info' | 'warning' | 'error', message: string, opts: { bookingId?: string | null; detail?: unknown } = {}): Promise<void> {
  const url = env.supabaseUrl()
  const key = env.supabaseKey()
  if (!url || !key) return
  try {
    await fetch(`${url}/rest/v1/integration_log`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=minimal' },
      body: JSON.stringify({ source, level, message: message.slice(0, 500), booking_id: opts.bookingId ?? null, detail: opts.detail ?? null }),
      signal: AbortSignal.timeout(5_000),
    })
  } catch {
    /* sin acceso a la base no hay dónde registrar */
  }
}

/**
 * Da por resuelto lo que quedó abierto en `integration_log` para una reserva y un tipo de aviso (el mensaje empieza por `messagePrefix`).
 * Ejemplo: la conciliación confirmó el pago porque el webhook de Bold aún no llegaba y deja una alerta; si el webhook llega después, ya no
 * hay nada que revisar. Mejor esfuerzo, igual que `logIntegration`.
 */
export async function resolveIntegration(source: string, bookingId: string, messagePrefix: string): Promise<void> {
  const url = env.supabaseUrl()
  const key = env.supabaseKey()
  if (!url || !key) return
  const like = encodeURIComponent(`${messagePrefix.replace(/[*%_\\]/g, '')}*`)
  try {
    await fetch(`${url}/rest/v1/integration_log?source=eq.${encodeURIComponent(source)}&booking_id=eq.${encodeURIComponent(bookingId)}&resolved_at=is.null&message=like.${like}`, {
      method: 'PATCH',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=minimal' },
      body: JSON.stringify({ resolved_at: new Date().toISOString() }),
      signal: AbortSignal.timeout(5_000),
    })
  } catch {
    /* sin acceso a la base no hay qué resolver */
  }
}
