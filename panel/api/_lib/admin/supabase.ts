import { env } from '../env.js'
import { ApiError } from '../http.js'

/**
 * Acceso a Supabase DESDE EL DASHBOARD. Las lecturas y escrituras de los usuarios usan SU JWT con la llave pública:
 * así las políticas RLS y los permisos de cada función son la barrera real (la llave de servicio no interviene).
 * La llave de servicio solo se usa para lo que ningún usuario puede hacer: crear cuentas de acceso y registrar errores de integración.
 */

export interface PgError {
  code?: string
  message?: string
  hint?: string
  details?: string
}

/** Traduce un error de PostgREST a un error de API con código estable (los mensajes de las reglas de negocio son códigos). */
export function mapPgError(status: number, body: PgError | null): ApiError {
  const msg = (body?.message ?? '').trim()
  if (status === 401 || /jwt/i.test(msg)) return new ApiError(401, 'unauthorized')
  if (body?.code === '42501' || /permission denied|row-level security/i.test(msg)) return new ApiError(403, 'forbidden')
  // Las reglas de negocio de la base lanzan códigos en minúscula: 'period_closed', 'amount_exceeds_balance', 'field_not_allowed: x'
  const m = /^([a-z][a-z0-9_]+)(?:: (.*))?$/.exec(msg)
  if (m) return new ApiError(m[1] === 'not_found' || m[1] === 'not_found_or_already_cancelled' ? 404 : m[1] === 'forbidden' ? 403 : 400, m[1]!)
  // La tabla o la función no existe: falta aplicar una migración (PostgREST: PGRST205 tabla, PGRST202 función; Postgres: 42P01).
  if (body?.code === 'PGRST205' || body?.code === 'PGRST202' || body?.code === '42P01') return new ApiError(503, 'migration_pending')
  if (body?.code === '23505') return new ApiError(409, 'duplicate')
  if (body?.code === '23503') return new ApiError(409, 'in_use')
  if (body?.code?.startsWith('23')) return new ApiError(400, 'invalid_data')
  if (body?.code === '22P02' || body?.code === '22007' || body?.code === '22008') return new ApiError(400, 'invalid_data')
  console.error('[admin] error de base de datos', status, body?.code, msg)
  return new ApiError(502, 'storage_error')
}

function base(): { url: string; anon: string } {
  const url = env.supabaseUrl()
  const anon = env.supabaseAnonKey()
  if (!url || !anon) throw new ApiError(503, 'dashboard_not_configured')
  return { url, anon }
}

export interface PgResult<T> {
  data: T
  /** Total de filas cuando se pidió `count` (cabecera Content-Range). */
  total: number | null
}

/** Consulta PostgREST con el JWT del usuario. */
export async function userRest<T>(token: string, path: string, init: RequestInit & { count?: boolean; range?: [number, number] } = {}): Promise<PgResult<T>> {
  const { url, anon } = base()
  const { count, range, ...rest } = init
  const headers: Record<string, string> = {
    apikey: anon,
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    ...(count ? { prefer: 'count=exact' } : {}),
    ...(range ? { range: `${range[0]}-${range[1]}`, 'range-unit': 'items' } : {}),
    ...((rest.headers as Record<string, string> | undefined) ?? {}),
  }
  const res = await fetch(`${url}/rest/v1/${path}`, { ...rest, headers, signal: AbortSignal.timeout(20_000) })
  if (!res.ok && res.status !== 206) {
    throw mapPgError(res.status, (await res.json().catch(() => null)) as PgError | null)
  }
  const cr = res.headers.get('content-range') // "0-24/137"
  const totalRaw = cr?.split('/')[1]
  const text = await res.text()
  return { data: (text ? JSON.parse(text) : null) as T, total: totalRaw && totalRaw !== '*' ? Number(totalRaw) : null }
}

export const userRpc = async <T>(token: string, fn: string, args: Record<string, unknown> = {}): Promise<T> =>
  (await userRest<T>(token, `rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })).data

/** Llamadas de servidor con la llave de servicio. Solo para lo que ningún usuario puede hacer. */
export async function serviceFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = env.supabaseUrl()
  const key = env.supabaseKey()
  if (!url || !key) throw new ApiError(503, 'storage_not_configured')
  return fetch(`${url}${path}`, {
    ...init,
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', ...((init.headers as Record<string, string> | undefined) ?? {}) },
    signal: AbortSignal.timeout(20_000),
  })
}

export interface AuthTokens {
  access_token: string
  refresh_token: string
  expires_in: number
  user: { id: string; email?: string }
}

/** Inicio de sesión con correo y contraseña (Supabase Auth). */
export async function passwordLogin(email: string, password: string): Promise<AuthTokens> {
  const { url, anon } = base()
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anon, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(10_000),
  })
  if (res.status === 400 || res.status === 401 || res.status === 422) throw new ApiError(401, 'invalid_credentials')
  if (res.status === 429) throw new ApiError(429, 'too_many_attempts')
  if (!res.ok) throw new ApiError(502, 'auth_unavailable')
  return (await res.json()) as AuthTokens
}

/**
 * Revoca la sesión en Supabase Auth: invalida el refresh token en el servidor, no solo en el navegador.
 * Devuelve `false` si no se pudo (red o token ya vencido); el llamador borra las cookies igualmente.
 */
export async function revokeSession(accessToken: string): Promise<boolean> {
  try {
    const { url, anon } = base()
    const res = await fetch(`${url}/auth/v1/logout`, {
      method: 'POST',
      headers: { apikey: anon, authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function refreshSession(refreshToken: string): Promise<AuthTokens | null> {
  const { url, anon } = base()
  const res = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: anon, 'content-type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
    signal: AbortSignal.timeout(10_000),
  })
  return res.ok ? ((await res.json()) as AuthTokens) : null
}
