import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './admin.js'

/** Fotos de los productos: solo el administrador, solo JPG, guardadas en Storage y servidas desde nuestro dominio (/fotos/…). */

const PID = '0f0e0d0c-0b0a-4908-8706-050403020100'
const USER_TOKEN = 'user.jwt.token'
type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let role: 'admin' | 'advisor'
let current: string | null
let storageOk: boolean

const JPEG = new Uint8Array(400).fill(7)
JPEG.set([0xff, 0xd8, 0xff, 0xe0])

const post = (path: string, body: BodyInit, contentType = 'image/jpeg') => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', path)
  return POST(new Request(url, { method: 'POST', headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': contentType }, body }))
}

beforeEach(() => {
  calls = []
  role = 'admin'
  current = '/fotos/0f0e0d0c-aaaaaaaaaaaa.jpg'
  storageOk = true
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, headers: init.headers ?? {}, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify({ id: 'u1', role, full_name: 'X', provider_id: null, provider_name: null }), { status: 200 })
    if (url.includes('/rest/v1/sale_products?id=eq.')) return new Response(JSON.stringify([{ photo_url: current }]), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/admin_set_product_photo')) return new Response('null', { status: 200 })
    if (url.includes('/storage/v1/object/')) return new Response('{}', { status: method === 'POST' && !storageOk ? 500 : 200 })
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('subir la foto de un producto', () => {
  it('guarda el JPG en Storage con nombre nuevo, la base apunta a /fotos/… y se borra la anterior', async () => {
    const res = await post(`products/${PID}/photo`, JPEG)
    expect(res.status).toBe(200)
    const { photo_url } = (await res.json()) as { photo_url: string }
    expect(photo_url).toMatch(/^\/fotos\/0f0e0d0c-[0-9a-f]{12}\.jpg$/)
    const up = calls.find((c) => c.method === 'POST' && c.url.includes('/storage/v1/object/product-photos/'))!
    expect(up.headers['content-type']).toBe('image/jpeg')
    expect(up.headers.authorization).toBe('Bearer service')
    expect(calls.find((c) => c.url.endsWith('rpc/admin_set_product_photo'))?.body).toEqual({ p_id: PID, p_photo: photo_url })
    // La rpc va con el JWT del usuario (la base decide si es administrador), no con la llave de servicio.
    expect(calls.find((c) => c.url.endsWith('rpc/admin_set_product_photo'))?.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/product-photos/0f0e0d0c-aaaaaaaaaaaa.jpg'))).toBe(true)
  })

  it('las fotos de la web (/photos/…) nunca se borran al cambiarlas', async () => {
    current = '/photos/velero-700.jpg'
    expect((await post(`products/${PID}/photo`, JPEG)).status).toBe(200)
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('solo JPG de verdad (no basta con decir image/jpeg)', async () => {
    const res = await post(`products/${PID}/photo`, new Uint8Array(400).fill(1))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_photo' })
    expect(calls.some((c) => c.url.includes('/storage/'))).toBe(false)
  })

  it('máximo 2 MB', async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 10)
    big.set([0xff, 0xd8, 0xff])
    expect((await post(`products/${PID}/photo`, big)).status).toBe(413)
  })

  it('el asesor no sube fotos', async () => {
    role = 'advisor'
    expect((await post(`products/${PID}/photo`, JPEG)).status).toBe(403)
    expect(calls.some((c) => c.url.includes('/storage/'))).toBe(false)
  })

  it('si Storage falla no se toca la base', async () => {
    storageOk = false
    expect((await post(`products/${PID}/photo`, JPEG)).status).toBe(502)
    expect(calls.some((c) => c.url.endsWith('rpc/admin_set_product_photo'))).toBe(false)
  })

  it('quitar la foto: la base queda sin foto y se borra el archivo', async () => {
    const res = await post(`products/${PID}/photo/delete`, '{}', 'application/json')
    expect(await res.json()).toEqual({ ok: true, photo_url: null })
    expect(calls.find((c) => c.url.endsWith('rpc/admin_set_product_photo'))?.body).toEqual({ p_id: PID, p_photo: null })
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/product-photos/0f0e0d0c-aaaaaaaaaaaa.jpg'))).toBe(true)
  })
})

describe('foto propia de un producto al cotizar', () => {
  it('el asesor la sube: va a Storage como q-….jpg y devuelve la ruta de marca (sin tocar el catálogo)', async () => {
    role = 'advisor'
    const res = await post('quote-photos', JPEG)
    expect(res.status).toBe(200)
    const { photo_url } = (await res.json()) as { photo_url: string }
    expect(photo_url).toMatch(/^\/fotos\/q-[0-9a-f]{12}\.jpg$/)
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/storage/v1/object/product-photos/q-'))).toBe(true)
    expect(calls.some((c) => c.url.includes('admin_set_product_photo') || c.method === 'DELETE')).toBe(false)
  })

  it('solo JPG de verdad, y no para otros roles', async () => {
    expect((await post('quote-photos', new Uint8Array(400).fill(1))).status).toBe(400)
    role = 'provider' as never
    expect((await post('quote-photos', JPEG)).status).toBe(403)
  })
})
