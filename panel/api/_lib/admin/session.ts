import { timingSafeEqual } from 'node:crypto'
import { env } from '../env.js'
import { ApiError } from '../http.js'
import { revokeSession, refreshSession, userRpc, type AuthTokens } from './supabase.js'

export type Role = 'admin' | 'advisor' | 'provider' | 'reception' | 'availability' | 'driver'

export interface Me {
  id: string
  role: Role
  full_name: string
  provider_id: string | null
  provider_name: string | null
}

export interface Session {
  token: string
  me: Me
  /** Cookies nuevas que la respuesta debe enviar (renovación de la sesión). */
  setCookies: string[]
}

const AT = 'mc_at'
const RT = 'mc_rt'

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) {
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
      } catch {
        /* una cookie mal codificada se ignora: no debe tumbar la solicitud */
      }
    }
  }
  return out
}

const attrs = (maxAge: number) => `Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`

/** Cookies HttpOnly: el JavaScript de la página nunca ve los tokens. */
export function sessionCookies(t: AuthTokens): string[] {
  return [`${AT}=${encodeURIComponent(t.access_token)}; ${attrs(Math.max(60, t.expires_in))}`, `${RT}=${encodeURIComponent(t.refresh_token)}; ${attrs(60 * 60 * 24 * 14)}`]
}
export const clearCookies = (): string[] => [`${AT}=; ${attrs(0)}`, `${RT}=; ${attrs(0)}`]

/**
 * Defensa contra CSRF para las operaciones que cambian datos: cookie SameSite=Strict + cabecera propia (un formulario de otro sitio no
 * puede enviarla) + Origin coincidente con el sitio. Sin Origin solo se acepta un navegador que declare `Sec-Fetch-Site: same-origin`.
 */
export function assertCsrf(request: Request): void {
  if (request.headers.get('x-requested-with') !== 'parasail-admin') throw new ApiError(403, 'csrf')
  const site = env.siteUrl()
  const origin = request.headers.get('origin')
  if (origin) {
    // Un navegador siempre envía Origin en un POST: si no coincide con el sitio configurado, se rechaza.
    if (!site) throw new ApiError(403, 'csrf')
    let same: boolean
    try {
      const strip = (u: string) => new URL(u).host.replace(/^www\./, '')
      same = strip(origin) === strip(site)
    } catch {
      same = false
    }
    if (!same) throw new ApiError(403, 'csrf')
    return
  }
  // Sin Origin (clientes que no son navegadores): no se puede comparar, así que se exige la declaración de mismo sitio.
  if (request.headers.get('sec-fetch-site') !== 'same-origin') throw new ApiError(403, 'csrf')
}

async function loadMe(token: string): Promise<Me | 'expired' | 'no_role'> {
  try {
    return (await userRpc<Me | null>(token, 'app_me')) ?? 'no_role'
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return 'expired'
    throw e
  }
}

/** Sesión del usuario a partir de las cookies; renueva el token si venció. Lanza 401 si no hay sesión y 403 si la cuenta no tiene rol activo. */
export async function requireSession(request: Request): Promise<Session> {
  const cookies = parseCookies(request.headers.get('cookie'))
  const setCookies: string[] = []
  let token = cookies[AT]
  let me: Me | 'expired' | 'no_role' = token ? await loadMe(token) : 'expired'
  if (me === 'expired' && cookies[RT]) {
    const renewed = await refreshSession(cookies[RT])
    if (renewed) {
      token = renewed.access_token
      setCookies.push(...sessionCookies(renewed))
      me = await loadMe(token)
    }
  }
  if (me === 'expired' || !token) throw new ApiError(401, 'unauthorized')
  if (me === 'no_role') throw new ApiError(403, 'no_role')
  return { token, me, setCookies }
}

export function requireRole(session: Session, ...roles: Role[]): void {
  if (!roles.includes(session.me.role)) throw new ApiError(403, 'forbidden')
}

/**
 * Revoca la sesión en Supabase (no basta con borrar las cookies: el refresh token seguiría siendo válido hasta 14 días).
 * Nunca lanza: si falla la red, el llamador borra las cookies igualmente.
 */
export async function revokeCurrentSession(request: Request): Promise<void> {
  try {
    const cookies = parseCookies(request.headers.get('cookie'))
    if (cookies[AT] && (await revokeSession(cookies[AT]))) return
    if (cookies[RT]) {
      const renewed = await refreshSession(cookies[RT])
      if (renewed) await revokeSession(renewed.access_token)
    }
  } catch {
    /* best effort: cerrar sesión en el cliente siempre debe funcionar */
  }
}

/** Comparación en tiempo constante para secretos. */
export const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
