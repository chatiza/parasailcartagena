import { ERRORS } from './labels'

export class ApiFail extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(ERRORS[code] ?? 'Algo salió mal. Intenta de nuevo.')
  }
}

type Params = Record<string, string | number | boolean | undefined | null>

const qs = (p?: Params): string => {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(p ?? {})) if (v !== undefined && v !== null && v !== '') u.set(k, String(v))
  const s = u.toString()
  return s ? `?${s}` : ''
}

async function request<T>(method: 'GET' | 'POST', path: string, opts: { params?: Params; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(`/api/admin/${path}${qs(opts.params)}`, {
    method,
    credentials: 'same-origin',
    signal: opts.signal,
    headers: method === 'POST' ? { 'content-type': 'application/json', 'x-requested-with': 'parasail-admin' } : undefined,
    body: method === 'POST' ? JSON.stringify(opts.body ?? {}) : undefined,
  })
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (!res.ok) {
    const code = data?.error ?? 'server_error'
    // La sesión venció: avisa a la app para volver al inicio de sesión (salvo en el propio login).
    if (res.status === 401 && path !== 'auth/login') window.dispatchEvent(new Event('admin:unauthorized'))
    throw new ApiFail(res.status, code)
  }
  return data as T
}

export const api = {
  get: <T,>(path: string, params?: Params, signal?: AbortSignal) => request<T>('GET', path, { params, signal }),
  post: <T,>(path: string, body?: unknown) => request<T>('POST', path, { body }),
  /** Ejecuta una función de la base permitida (la base valida el rol). */
  rpc: <T = unknown,>(name: string, args: Record<string, unknown>) => request<{ ok: true; result: T }>('POST', `rpc/${name}`, { body: args }),
  /** Sube un archivo binario (p. ej. la foto JPG de un producto). */
  upload: async <T,>(path: string, blob: Blob): Promise<T> => {
    const res = await fetch(`/api/admin/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': blob.type || 'application/octet-stream', 'x-requested-with': 'parasail-admin' }, body: blob })
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null
    if (!res.ok) {
      if (res.status === 401) window.dispatchEvent(new Event('admin:unauthorized'))
      throw new ApiFail(res.status, data?.error ?? 'server_error')
    }
    return data as T
  },
  /** URL de descarga CSV (el navegador envía la cookie de sesión). */
  exportUrl: (params: Params) => `/api/admin/export${qs(params)}`,
}

export interface Page<T> {
  rows: T[]
  total: number
  page: number
  size: number
}
export interface Me {
  id: string
  role: 'admin' | 'advisor' | 'provider' | 'availability' | 'driver'
  full_name: string
  provider_id: string | null
  provider_name: string | null
}
