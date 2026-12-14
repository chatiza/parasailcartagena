import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertSameOrigin, assertWithinLimits, clientHash, LIMITS, readJsonBody } from './_lib/abuse.js'
import { ApiError } from './_lib/http.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const req = (headers: Record<string, string> = {}, body = '{}') =>
  new Request('https://parasailcartagena.com/api/checkout', { method: 'POST', headers, body })

const code = async (fn: () => unknown | Promise<unknown>) => {
  try {
    await fn()
    return 'ok'
  } catch (e) {
    return e instanceof ApiError ? e.code : 'other'
  }
}

describe('origen de la solicitud', () => {
  it('acepta el dominio de la web (con o sin www) y rechaza otros o ninguno', async () => {
    vi.stubEnv('SITE_URL', 'https://parasailcartagena.com')
    expect(await code(() => assertSameOrigin(req({ origin: 'https://parasailcartagena.com' })))).toBe('ok')
    expect(await code(() => assertSameOrigin(req({ origin: 'https://parasailcartagena.com' })))).toBe('ok')
    expect(await code(() => assertSameOrigin(req({ origin: 'https://otro-sitio.com' })))).toBe('forbidden_origin')
    expect(await code(() => assertSameOrigin(req({ origin: 'no es una url' })))).toBe('forbidden_origin')
    expect(await code(() => assertSameOrigin(req()))).toBe('forbidden_origin') // curl sin cabeceras
    expect(await code(() => assertSameOrigin(req({ 'sec-fetch-site': 'same-origin' })))).toBe('ok')
    expect(await code(() => assertSameOrigin(req({ 'sec-fetch-site': 'cross-site' })))).toBe('forbidden_origin')
  })
})

describe('tamaño y formato del cuerpo', () => {
  it('lee JSON válido y rechaza cuerpos enormes o inválidos', async () => {
    expect(await readJsonBody(req({}, '{"a":1}'))).toEqual({ a: 1 })
    expect(await code(() => readJsonBody(req({}, 'esto no es json')))).toBe('invalid_body')
    expect(await code(() => readJsonBody(req({}, JSON.stringify({ x: 'a'.repeat(9000) }))))).toBe('body_too_large')
    expect(await code(() => readJsonBody(req({ 'content-length': '99999' }, '{}')))).toBe('body_too_large')
  })
})

describe('huella del visitante', () => {
  it('es estable, anónima y distinta por IP', () => {
    vi.stubEnv('RATE_LIMIT_SALT', 'sal')
    const a = clientHash(req({ 'x-real-ip': '203.0.113.5' }))
    expect(clientHash(req({ 'x-real-ip': '203.0.113.5' }))).toBe(a)
    expect(clientHash(req({ 'x-real-ip': '203.0.113.6' }))).not.toBe(a)
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(a).not.toContain('203')
    expect(clientHash(req({ 'x-forwarded-for': '203.0.113.5, 10.0.0.1' }))).toBe(a)
  })
})

describe('límites de uso', () => {
  /** Simula Supabase: cada consulta devuelve `n` filas según la columna consultada. */
  const mockCounts = (counts: { client_hash?: number; holder_email?: number; holder_phone?: number }) =>
    vi.stubGlobal('fetch', async (url: string) => {
      const col = (['client_hash', 'holder_email', 'holder_phone'] as const).find((c) => url.includes(`${c}=eq.`))!
      return new Response(JSON.stringify(Array.from({ length: counts[col] ?? 0 }, (_, i) => ({ id: i }))), { status: 200 })
    })
  const env = () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k')
  }

  it('deja pasar a un visitante normal', async () => {
    env()
    mockCounts({ client_hash: 2, holder_email: 1, holder_phone: 0 })
    expect(await code(() => assertWithinLimits('h', 'a@b.co', '+57 3001234567'))).toBe('ok')
  })
  it('bloquea al llegar al tope por IP, por correo o por WhatsApp', async () => {
    env()
    mockCounts({ client_hash: LIMITS.ip.max })
    expect(await code(() => assertWithinLimits('h', 'a@b.co', '+57 3001234567'))).toBe('rate_limited')
    mockCounts({ holder_email: LIMITS.contact.max })
    expect(await code(() => assertWithinLimits('h', 'a@b.co', '+57 3001234567'))).toBe('rate_limited')
    mockCounts({ holder_phone: LIMITS.contact.max })
    expect(await code(() => assertWithinLimits('h', 'a@b.co', '+57 3001234567'))).toBe('rate_limited')
  })
  it('si la base de datos falla, NO bloquea a un cliente real', async () => {
    env()
    vi.stubGlobal('fetch', async () => new Response('error', { status: 500 }))
    expect(await code(() => assertWithinLimits('h', 'a@b.co', '+57 3001234567'))).toBe('ok')
  })
  it('normaliza el correo a minúsculas al contar', async () => {
    env()
    const urls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      return new Response('[]', { status: 200 })
    })
    await assertWithinLimits('h', 'Ana@Correo.COM', '+57 3001234567')
    expect(urls.some((u) => u.includes('holder_email=eq.ana%40correo.com'))).toBe(true)
  })
})
