import { env } from '../env.js'
import { ApiError } from '../http.js'
import type { Me, Session } from '../admin/session.js'
import { serviceFetch, userRpc } from '../admin/supabase.js'

/**
 * Copiloto en Telegram consulta y actúa CON LA SESIÓN de la persona vinculada, igual que en el panel: el RLS, los permisos de cada función y
 * la Auditoría son los de siempre (un asesor ve en Telegram exactamente lo que ve en el panel, ni una fila más).
 *
 * Cómo: el servidor (llave de servicio) pide un enlace de acceso de un solo uso para el correo de esa persona — NO se envía ningún correo —
 * y lo canjea al instante por una sesión normal de Supabase. Al terminar de responder, esa sesión se cierra (solo esa: `scope=local`, la
 * del panel sigue abierta). Nada de esto se guarda: ni en la base ni en el navegador.
 */

export interface Identity { user_id: string; email: string; name: string; role: string; chat_id: number }

interface LinkResponse { hashed_token?: string; properties?: { hashed_token?: string } }
interface VerifyResponse { access_token?: string }

async function verify(url: string, anon: string, tokenHash: string, type: 'magiclink' | 'email'): Promise<string | null> {
  const res = await fetch(`${url}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: anon, 'content-type': 'application/json' },
    body: JSON.stringify({ type, token_hash: tokenHash }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return null
  return ((await res.json().catch(() => null)) as VerifyResponse | null)?.access_token ?? null
}

export async function sessionAs(who: Pick<Identity, 'user_id' | 'email'>): Promise<Session> {
  const url = env.supabaseUrl()
  const anon = env.supabaseAnonKey()
  if (!url || !anon) throw new ApiError(503, 'dashboard_not_configured')
  if (!who.email) throw new ApiError(503, 'telegram_session_failed')
  const link = await serviceFetch('/auth/v1/admin/generate_link', { method: 'POST', body: JSON.stringify({ type: 'magiclink', email: who.email }) })
  if (!link.ok) {
    console.error('[telegram] no se pudo abrir la sesión (enlace)', link.status)
    throw new ApiError(503, 'telegram_session_failed')
  }
  const body = (await link.json().catch(() => null)) as LinkResponse | null
  const hash = body?.hashed_token ?? body?.properties?.hashed_token
  if (!hash) throw new ApiError(503, 'telegram_session_failed')
  // «magiclink» es el tipo del enlace; las versiones nuevas de Supabase Auth también lo aceptan como «email».
  const token = (await verify(url, anon, hash, 'magiclink')) ?? (await verify(url, anon, hash, 'email'))
  if (!token) {
    console.error('[telegram] no se pudo abrir la sesión (canje)')
    throw new ApiError(503, 'telegram_session_failed')
  }
  const me = await userRpc<Me | null>(token, 'app_me').catch(() => null)
  // La sesión tiene que ser de esa persona y con un rol activo; si no, se cierra y no se usa.
  if (!me || me.id !== who.user_id) {
    await endSession(token)
    throw new ApiError(403, 'not_allowed')
  }
  return { token, me, setCookies: [] }
}

/** Cierra SOLO esta sesión (la del panel de la persona sigue abierta). Nunca lanza. */
export async function endSession(token: string): Promise<void> {
  const url = env.supabaseUrl()
  const anon = env.supabaseAnonKey()
  if (!url || !anon) return
  await fetch(`${url}/auth/v1/logout?scope=local`, {
    method: 'POST',
    headers: { apikey: anon, authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => undefined)
}

/** Abre la sesión, hace el trabajo y la cierra siempre. */
export async function withSession<T>(who: Pick<Identity, 'user_id' | 'email'>, fn: (s: Session) => Promise<T>): Promise<T> {
  const s = await sessionAs(who)
  try {
    return await fn(s)
  } finally {
    await endSession(s.token)
  }
}
