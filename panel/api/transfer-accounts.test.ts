import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './admin.js'

/**
 * Finanzas → Cuentas para recibir: el administrador agrega, cambia, prende o apaga y borra las cuentas a las que transfiere el cliente, con
 * su imagen (el QR, guardada en Storage y subida una vez a Superchat), y escribe el saludo y el cierre. Todo con su JWT (la RLS decide).
 */

const AID = '1f0e0d0c-0b0a-4908-8706-050403020100'
const USER_TOKEN = 'user.jwt.token'
type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
let calls: Call[]
let role: 'admin' | 'advisor'
let table: Record<string, unknown>[] | null
let superchatUp: boolean

const ACCOUNT = { id: AID, bank: 'Bancolombia', account_type: 'Ahorros', number: '55400011978', bre_key: '0093611201', holder: '', holder_id: '', note: '', image_path: '/fotos/cuenta-aaaaaaaaaaaa.jpg', superchat_file_id: 'fi_qr1', active: true, position: 0 }
const JPEG = new Uint8Array(400).fill(7)
JPEG.set([0xff, 0xd8, 0xff, 0xe0])

const route = (path: string): URL => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', path)
  return url
}
const headers = (contentType: string) => ({ cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': contentType })
const get = (path: string) => GET(new Request(route(path), { headers: headers('application/json') }))
const post = (path: string, body: unknown) => POST(new Request(route(path), { method: 'POST', headers: headers('application/json'), body: JSON.stringify(body) }))
const upload = (path: string, body: Uint8Array) => POST(new Request(route(path), { method: 'POST', headers: headers('image/jpeg'), body: body as BodyInit }))
const db = (method: string, part: string) => calls.find((c) => c.method === method && c.url.includes(`/rest/v1/${part}`))

beforeEach(() => {
  calls = []
  role = 'admin'
  table = [ACCOUNT]
  superchatUp = true
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
    const method = init.method ?? 'GET'
    const u = decodeURIComponent(url)
    calls.push({ url: u, method, headers: init.headers ?? {}, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rest/v1/rpc/app_me')) return ok({ id: 'u1', role, full_name: 'Jaider', provider_id: null, provider_name: null })
    if (u.includes('/rest/v1/transfer_accounts') || u.includes('/rest/v1/transfer_message_settings')) {
      if (!table) return ok({ code: 'PGRST205', message: 'Could not find the table' }, 404)
      if (u.includes('/transfer_message_settings')) return ok(method === 'PATCH' ? [{ singleton: true }] : [{ intro: 'Hola 👇', closing: 'Gracias' }])
      if (method === 'POST') return ok([{ ...ACCOUNT, id: 'nuevo-id' }], 201)
      if (method === 'GET') return ok(u.includes('id=eq.') ? table.filter((a) => u.includes(`id=eq.${String(a.id)}`)) : table)
      return new Response(null, { status: 204 })
    }
    if (u.includes('/rest/v1/whatsapp_template_settings')) return ok([{ transfer_template_id: 'tn_FHcb4CtIjHsrMGEsQjEjo' }])
    if (u.includes('/v1.0/templates/tn_FHcb4CtIjHsrMGEsQjEjo')) return ok({ id: 'tn_FHcb4CtIjHsrMGEsQjEjo', name: '01: Pago Parasail Cartagena', status: 'approved', content: { body: 'x', variables: [], type: 'generic_template' } })
    if (u.endsWith('/v1.0/files')) return superchatUp ? ok({ id: 'fi_subido' }) : ok({ errors: [] }, 500)
    if (u.includes('/storage/v1/object/')) return ok({})
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('una sola cuenta recibe a la vez', () => {
  it('al ponerla a recibir se apagan las demás, después de prender esta', async () => {
    expect((await post(`transfer-accounts/${AID}`, { active: true })).status).toBe(200)
    const patches = calls.filter((c) => c.method === 'PATCH' && c.url.includes('/transfer_accounts'))
    expect(patches).toHaveLength(2)
    expect(patches[0]!.url).toContain(`id=eq.${AID}`)
    expect(patches[1]!.url).toContain(`id=neq.${AID}&active=is.true`)
    expect(patches[1]!.body).toMatchObject({ active: false })
  })

  it('cambiar los datos no toca a las demás; una nueva no cambia quién recibe, salvo que no haya ninguna', async () => {
    await post(`transfer-accounts/${AID}`, { note: 'x' })
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1)
    await post('transfer-accounts', { bank: 'Nequi', number: '300' })
    expect(db('POST', 'transfer_accounts')!.body).toMatchObject({ active: false })
    calls = []
    table = [{ ...ACCOUNT, active: false }]
    await post('transfer-accounts', { bank: 'Nequi', number: '300' })
    expect(db('POST', 'transfer_accounts')!.body).toMatchObject({ active: true })
  })
})

describe('ver las cuentas', () => {
  it('las cuentas (sin el archivo de Superchat), los textos y la plantilla que sale sin ninguna activa', async () => {
    const res = await get('transfer-accounts')
    expect(res.status).toBe(200)
    const data = (await res.json()) as { migration_pending: boolean; accounts: Record<string, unknown>[]; settings: unknown; fallback: unknown }
    expect(data.migration_pending).toBe(false)
    expect(data.accounts).toEqual([{ ...Object.fromEntries(Object.entries(ACCOUNT).filter(([k]) => k !== 'superchat_file_id')), image_ready: true }])
    expect(data.settings).toEqual({ intro: 'Hola 👇', closing: 'Gracias' })
    expect(data.fallback).toEqual({ id: 'tn_FHcb4CtIjHsrMGEsQjEjo', name: '01: Pago Parasail Cartagena' })
    // Con el JWT del administrador: la RLS es la barrera.
    expect(db('GET', 'transfer_accounts')!.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
  })

  it('sin la migración: lo avisa, sin romper', async () => {
    table = null
    const data = (await (await get('transfer-accounts')).json()) as { migration_pending: boolean; accounts: unknown[] }
    expect(data).toMatchObject({ migration_pending: true, accounts: [] })
  })

  it('el asesor no entra', async () => {
    role = 'advisor'
    expect((await get('transfer-accounts')).status).toBe(403)
  })
})

describe('agregar y cambiar cuentas', () => {
  it('agrega una cuenta al final, con quien la guardó', async () => {
    const res = await post('transfer-accounts', { bank: ' Nequi ', account_type: '', number: '300 123 4567', holder: 'Parasail  Cartagena' })
    expect(await res.json()).toEqual({ ok: true, id: 'nuevo-id' })
    expect(db('POST', 'transfer_accounts')!.body).toEqual({ active: false, bank: 'Nequi', account_type: '', number: '300 123 4567', holder: 'Parasail Cartagena', position: 1, updated_by: 'u1' })
  })

  it('sin banco, sin número ni llave, o con un número que no es número: no se guarda', async () => {
    expect(await (await post('transfer-accounts', { bank: '', number: '123' })).json()).toEqual({ error: 'bank_required' })
    expect(await (await post('transfer-accounts', { bank: 'Nequi' })).json()).toEqual({ error: 'number_or_key_required' })
    expect(await (await post('transfer-accounts', { bank: 'Nequi', number: '300-ABC' })).json()).toEqual({ error: 'invalid_account_number' })
    expect(await (await post('transfer-accounts', { bank: 'Nequi', number: '1', note: 'x'.repeat(201) })).json()).toEqual({ error: 'text_too_long' })
    expect(db('POST', 'transfer_accounts')).toBeUndefined()
  })

  it('apagar una cuenta y moverla de lugar', async () => {
    expect((await post(`transfer-accounts/${AID}`, { active: false, position: 3 })).status).toBe(200)
    const patch = db('PATCH', `transfer_accounts?id=eq.${AID}`)!
    expect(patch.body).toEqual({ active: false, position: 3, updated_by: 'u1' })
    expect(patch.headers.authorization).toBe(`Bearer ${USER_TOKEN}`)
  })

  it('no deja una cuenta sin nada a dónde transferir', async () => {
    table = [{ ...ACCOUNT, image_path: null, superchat_file_id: null }]
    expect(await (await post(`transfer-accounts/${AID}`, { number: '', bre_key: '' })).json()).toEqual({ error: 'number_or_key_required' })
  })

  it('una cuenta que no existe', async () => {
    expect((await post('transfer-accounts/2f0e0d0c-0b0a-4908-8706-050403020100', { active: false })).status).toBe(404)
    expect((await post('transfer-accounts/no-es-un-id', { active: false })).status).toBe(404)
  })

  it('borrar una cuenta borra también su imagen', async () => {
    expect((await post(`transfer-accounts/${AID}/delete`, {})).status).toBe(200)
    expect(db('DELETE', `transfer_accounts?id=eq.${AID}`)).toBeDefined()
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/product-photos/cuenta-aaaaaaaaaaaa.jpg'))).toBe(true)
  })
})

describe('la imagen de la cuenta', () => {
  it('se guarda en Storage, se sube a Superchat y se borra la anterior', async () => {
    const res = await upload(`transfer-accounts/${AID}/image`, JPEG)
    const data = (await res.json()) as { image_path: string; image_ready: boolean }
    expect(data.image_path).toMatch(/^\/fotos\/cuenta-[0-9a-f]{12}\.jpg$/)
    expect(data.image_ready).toBe(true)
    expect(db('PATCH', `transfer_accounts?id=eq.${AID}`)!.body).toEqual({ image_path: data.image_path, superchat_file_id: 'fi_subido', updated_by: 'u1' })
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/product-photos/cuenta-aaaaaaaaaaaa.jpg'))).toBe(true)
  })

  it('si Superchat falla, la imagen queda guardada y se sube cuando un cliente la pida', async () => {
    superchatUp = false
    const data = (await (await upload(`transfer-accounts/${AID}/image`, JPEG)).json()) as { image_ready: boolean }
    expect(data.image_ready).toBe(false)
    expect((db('PATCH', `transfer_accounts?id=eq.${AID}`)!.body as Record<string, unknown>).superchat_file_id).toBeNull()
  })

  it('solo JPG', async () => {
    expect((await upload(`transfer-accounts/${AID}/image`, new Uint8Array(400).fill(1))).status).toBe(400)
  })

  it('quitar la imagen', async () => {
    expect((await post(`transfer-accounts/${AID}/image/delete`, {})).status).toBe(200)
    expect(db('PATCH', `transfer_accounts?id=eq.${AID}`)!.body).toEqual({ image_path: null, superchat_file_id: null, updated_by: 'u1' })
  })
})

describe('los mensajes', () => {
  it('guarda el saludo y el cierre; vacíos vuelven al texto de siempre', async () => {
    expect((await post('transfer-accounts/settings', { intro: '  Hola  \r\n\r\n\r\n👇 ', closing: '' })).status).toBe(200)
    expect(db('PATCH', 'transfer_message_settings')!.body).toEqual({ intro: 'Hola\n\n👇', closing: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.', updated_by: 'u1' })
  })
})
